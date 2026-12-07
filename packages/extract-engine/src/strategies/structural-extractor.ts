/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
// ⚠️ **하위 경로(`@autocast/browser/constant`)로 가져오지 않는다.** 크롤러 테스트가 이 파일을
// 소스로 컴파일하는데 그 자리에서는 `exports` 하위 경로가 해석되지 않아 8개 스위트가 통째로
// 깨졌다(2026-09-06). 하위 경로 규칙은 **콘솔 번들에 들어가는 코드**를 위한 것이고 엔진 코어는
// 대상이 아니다 — 엔진은 `capture.ts`에서 이미 배럴을 쓴다.
import { HIDDEN_ATTRIBUTE } from '@autocast/browser';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { GoldenRow, TextBlock } from '../corpus/golden.js';
import { toFingerprint, toStructureTokens } from '../engine/fingerprint.js';
import type { ExtractionOutcome, Extractor } from '../engine/outcome.js';
import type { PageSnapshot } from '../engine/snapshot.js';
import { toBlocks } from './blocks.js';
import { denoiseBlocks } from './block-noise.js';
import { judgePageState } from './page-state.js';
import { extractRows, findRowGroup, rowsFromElements, toRowGroupSelector } from './rows.js';
import { resolvesTo, toSelectorPath } from './selector-path.js';
import type { ExtractionPlan, FieldCandidate, FieldPlan } from '../engine/extraction-plan.js';
import type { StructureHint } from '../engine/structure-hint.js';
import { buildPlan } from '../engine/extraction-plan.js';

/** 본문 후보가 되는 컨테이너 태그. */
const CONTAINER = 'article, div, section, main';

/** 본문이라 보기에 최소한의 분량. 이보다 짧은 컨테이너는 후보에서 뺀다. */
const MIN_BODY_TEXT = 300;

/** 링크가 이 비율을 넘으면 본문이 아니라 목록·추천 위젯이다. */
const MAX_LINK_DENSITY = 0.35;

/**
 * 텍스트가 아닌 것. 본문 판정 전에 무조건 걷어낸다.
 *
 * 🔴 **`[data-extract-hidden]`은 캡처가 남긴 표시다.** 화면에서는 지웠는데 문서에는 남아 있는
 * 문구(`새 창 열림`·`스킵네비게이션`)이며, **정적 HTML만으로는 판별할 수 없어** 브라우저가
 * 계산된 스타일로 표시해 준다([`@autocast/browser`의 `HIDDEN_ATTRIBUTE`]). 표시가 없는 옛
 * 스냅샷에서는 아무것도 지워지지 않는다 — 있는 것만 걷어낸다.
 */
export const NEVER_TEXT = `script, style, noscript, iframe, [${HIDDEN_ATTRIBUTE}]`;

/**
 * 보통은 본문이 아니지만 **본문을 삼킬 수도 있는** 영역.
 *
 * 🔴 하나씩 적용하며 손실률을 검사한다. `<form>`은 흔히 로그인·검색 폼이지만, 레거시 서식을
 * 쓰는 사이트는 **본문 전체를 `<form>`으로 감싼다** — 노컷뉴스는 88%, 오마이뉴스는 50%가
 * 여기서 날아가 페이지가 통째로 비었다(2026-09-05 실측). 속성 부분일치
 * (`[class*="comment"]`)도 상위 래퍼에 걸리면 같은 사고를 낸다.
 */
export const MAYBE_NOISE: readonly string[] = [
  'nav',
  'header',
  'footer',
  'aside',
  'form',
  '.ad',
  '.ads',
  '[class*="advert"]',
  '[class*="related"]',
  '[class*="recommend"]',
  '[id*="comment"]',
  '[class*="comment"]',
  // 인쇄·본문 대상이 아니라고 문서가 스스로 표시한 것. MediaWiki를 비롯해 널리 쓰는 관례다.
  '[class*="noprint"]',
];

/** 한 selector가 남은 텍스트의 이 비율 이상을 지우면 본문을 삼킨 것으로 보고 건너뛴다. */
const MAX_STRIP_LOSS = 0.4;

/**
 * 노이즈 영역을 걷어내되, **본문을 삼키는 selector는 건너뛴다.**
 *
 * 🔴 이 방어가 없으면 조용히 빈 페이지가 되어 "컨테이너를 못 찾았다"는 엉뚱한 결론이 난다 —
 * 실제로 그렇게 두 표본이 커버리지에서 빠져 있었다. 건너뛴 selector는 근거로 남긴다.
 */
/**
 * 각주 마커. 문서형 페이지가 본문 한가운데 끼워 넣는다.
 *
 * 🔴 **본문 문장에 눌어붙어 같은 문장을 다른 문장으로 만든다** — `증보문헌비고[10]의`처럼.
 * 위키백과에서 이것 때문에 101블록 중 37블록이 정답과 어긋났다(2026-09-05 실측).
 * 태그로는 못 가른다(`<sup>`은 수식·서수에도 쓴다) — **대괄호로 감싼 짧은 표식**을 노린다.
 * 번호(`[10]`)뿐 아니라 편집 표식(`[출처 필요]`, `[citation needed]`)도 같은 성격이다.
 */
const FOOTNOTE_MARKER = /^\[[^\]]{1,20}\]$/u;

export function stripNoise($: CheerioAPI): string[] {
  $(NEVER_TEXT).remove();

  for (const element of $('sup').toArray()) {
    if (FOOTNOTE_MARKER.test($(element).text().replace(/\s+/gu, ' ').trim())) {
      $(element).remove();
    }
  }

  const bodyLength = $('body').text().replace(/\s+/gu, ' ').trim().length;
  const skipped: string[] = [];
  const safe: string[] = [];

  // 🔴 **지우기 전에 먼저 재고, 안전한 것만 한 번에 지운다.** 지웠다가 되붙이는 방식은 되붙인
  // 요소가 `body` 끝으로 가면서 **DOM 순서를 바꾼다** — 그러면 분석 때 만든 `nth-of-type`
  // selector가 실행 때 다른 요소를 가리켜 저장된 계획이 조용히 어긋난다(2026-09-05 실측:
  // 계획 재사용 회차에서 정확도가 92.9%→80%로 떨어졌다).
  for (const selector of MAYBE_NOISE) {
    const targets = $(selector);
    if (targets.length === 0) {
      continue;
    }

    const share =
      targets
        .toArray()
        .reduce((sum, element) => sum + $(element).text().replace(/\s+/gu, ' ').trim().length, 0) /
      Math.max(1, bodyLength);

    if (share > MAX_STRIP_LOSS) {
      skipped.push(selector);
    } else {
      safe.push(selector);
    }
  }

  if (safe.length > 0) {
    $(safe.join(', ')).remove();
  }

  return skipped;
}

/**
 * 지목한 컨테이너 하나를 한 행으로 만든다.
 *
 * 셀 자르기·값 계산은 목록과 **같은 코드**를 쓴다 — 갈리면 같은 페이지가 지목 여부에 따라
 * 다른 값을 낸다.
 */
function toSingleRow($: CheerioAPI, element: Element): { rows: readonly GoldenRow[]; uniformity: number; signature: string } | null {
  const rows = rowsFromElements($, [element]);
  const fields = rows[0]?.fields ?? {};
  // 값이 하나도 없으면 행이라 부를 수 없다 — 빈 행을 성공으로 내보내지 않는다.
  if (Object.values(fields).every((value) => value === null)) {
    return null;
  }

  // 형제가 없으니 균일도를 잴 대상이 없다. 사람이 지목한 것이므로 1로 둔다.
  return { rows, uniformity: 1, signature: `${element.tagName}(단일 기록)` };
}

/** 신뢰도를 0~1로 자른다. */
const clamp = (value: number): number => Math.min(1, Math.max(0, value));

interface BodyCandidate {
  readonly element: Element;
  readonly textLength: number;
  readonly linkDensity: number;
  readonly score: number;
  /** 1등과 2등 후보의 점수 격차(0~1). 팽팽하면 0에 가깝고 압도적이면 1에 가깝다. */
  readonly margin: number;
  /**
   * 밀려난 후보들. 점수가 높은 순이다.
   *
   * 🔴 **고른 것만 남기면 사람이 고칠 수 없다.** 계획에 필요한 넷(전략·신뢰도·근거·**대안
   * 후보**) 중 마지막이 이것이며, 없으면 콘솔의 계획 화면이 "보기"만 되고 "고르기"가 안 된다 —
   * 사람이 하는 일을 "채우기"가 아니라 "고르기"로 두기로 한 결정이 데이터에서 무너진다.
   */
  readonly runnersUp: readonly BodyCandidate[];
}

/** 계획에 담을 대안 후보 수. 세 개를 넘으면 화면에서 훑는 비용이 고르는 이득을 넘는다. */
const MAX_ALTERNATIVES = 3;

/**
 * 텍스트 밀도로 본문 컨테이너를 고른다.
 *
 * 🔴 **사이트별 selector를 쓰지 않는다.** 정답 저작 도구는 사이트마다 selector를 손으로
 * 적지만, 엔진이 같은 방법을 쓰면 처음 보는 사이트에서 아무것도 못 한다 — 그것이 폐기하려는
 * 정적 방식이다. 여기서는 **글자가 많고 링크가 적은 컨테이너**를 찾는다.
 *
 * 가장 깊은(=가장 작은) 후보를 고르는 이유: 상위 컨테이너일수록 본문을 포함하지만 메뉴·추천도
 * 함께 삼킨다. 조건을 만족하는 것 중 가장 작은 것이 본문에 가장 가깝다.
 */
function pickBody($: CheerioAPI, hintSelector?: string): BodyCandidate | null {
  const candidates: BodyCandidate[] = [];

  for (const element of $(CONTAINER).toArray()) {
    const node = $(element);
    const text = node.text().replace(/\s+/gu, ' ').trim();
    if (text.length < MIN_BODY_TEXT) {
      continue;
    }

    const linkText = node
      .find('a')
      .toArray()
      .reduce((sum, anchor) => sum + $(anchor).text().replace(/\s+/gu, ' ').trim().length, 0);
    const linkDensity = linkText / text.length;
    if (linkDensity > MAX_LINK_DENSITY) {
      continue;
    }

    // 같은 조건이면 작은 컨테이너가 낫다 — 길이에 로그를 씌워 "더 큰 것"이 무조건 이기지 않게 한다.
    const score = Math.log(text.length) * (1 - linkDensity);
    candidates.push({ element, textLength: text.length, linkDensity, score, margin: 0, runnersUp: [] });
  }

  if (candidates.length === 0) {
    return null;
  }

  // 🔴 **길이·링크비율만으로는 문서형 페이지를 못 고른다.** 위키백과에서 5천자짜리 통계 절이
  // 4만6천자 본문을 점수로 눌러 본문 F1이 0.000이 됐다(2026-09-05 실측). 산문 비율을 곱하는
  // 방식은 **MDN을 0.993 → 0.296으로 무너뜨려 되돌렸다** — 단일 신호로는 갈리지 않는다.
  //
  // 대신 **후보 사이의 포함 관계**를 본다. 문서형 페이지의 본문 루트는 다른 후보(절·표·목록)를
  // 대부분 품고, 그 안의 한 절은 몇 개만 품는다. 기사형은 래퍼 체인뿐이라 아무도 품지 않아
  // **이 규칙이 아예 발동하지 않는다** — 그래서 기존 판단이 그대로 남는다.
  const pool = pickRootPool(candidates);

  // 점수가 비슷하면(5% 이내) 더 작은 쪽을 고른다. 상위 컨테이너는 본문에 메뉴를 얹는다.
  pool.sort((a, b) => b.score - a.score);
  const best = pool[0]!;
  const tight = pool
    .filter((candidate) => candidate.score >= best.score * 0.95)
    .sort((a, b) => a.textLength - b.textLength)[0]!;

  // 🔴 1등과 2등이 비슷하면 "어느 쪽인지 모른다"는 뜻이다. 이 격차가 신뢰도의 핵심 재료다 —
  // 지금까지 신뢰도는 1등의 절대 점수만 봐서 후보가 팽팽해도 0.95를 매겼다.
  const rival = pool.find((candidate) => candidate.element !== tight.element);
  const margin = rival === undefined ? 1 : Math.max(0, (tight.score - rival.score) / tight.score);

  // 🔴 **밀려난 후보를 버리지 않는다.** 여기서 버리면 계획에 대안이 영영 안 남고, 엔진이 틀렸을
  // 때 사람이 화면에서 고를 것이 없어 "계획 전체를 손으로 지정"으로 되돌아간다.
  const runnersUp = pool.filter((candidate) => candidate.element !== tight.element).slice(0, MAX_ALTERNATIVES);

  // 🔴 **사람이 찍었으면 그것을 쓴다 — 다만 엔진의 순위는 대안으로 남긴다.** 사람도 틀린다
  // (실측에서 사람이 고른 컨테이너를 관문이 채점에서 막았다). 대안을 지우면 되돌릴 길이 없다.
  if (hintSelector !== undefined) {
    const hinted = candidates.find((candidate) => resolvesTo($, hintSelector, candidate.element));

    // 🔴 **못 찾으면 조용히 엔진 판단으로 되돌아가지 않는다.** 되돌아가면 사람은 자기 힌트가
    // 적용된 줄 알고 "채택"을 보게 되고, 그 착각 위에서 다음 판단이 쌓인다 — 이 도메인의 최대
    // 실패 모드인 조용한 성공이 힌트 경로에서 재현되는 것이다. 실제로 그렇게 동작했다.
    if (hinted === undefined) {
      return null;
    }

    // `tight`는 이미 pool 안에 있다 — 앞에 다시 붙이면 같은 후보가 두 번 실린다.
    const rest = pool.filter((candidate) => candidate.element !== hinted.element).slice(0, MAX_ALTERNATIVES);
    // 후보 격차(margin)는 "1등과 2등이 팽팽한가"를 재는 값이다. 사람이 그 모호성을 직접
    // 해소했으므로 격차 항을 1로 둔다 — 신뢰도를 1.0으로 박지는 않는다. 사람도 틀리며,
    // 맞았는지는 관문의 채점이 판정한다.
    return { ...hinted, margin: 1, runnersUp: rest };
  }

  return { ...tight, margin, runnersUp };
}

/**
 * 다른 후보를 대부분 품은 컨테이너만 남긴다. 그런 것이 없으면 전부 그대로 둔다.
 *
 * 🔴 **"몇 개라도 품으면 루트"로 두면 안 된다.** 위키의 통계 절도 7개를 품는다 — 절반 이상을
 * 요구해야 본문 루트만 남는다(실측: 본문 루트 46개 / 통계 절 7개, 전체 후보 53개).
 *
 * 부모 사슬을 한 번씩만 훑는다. 후보 쌍마다 `find`를 돌리면 1.4MB 문서에서 2,800번을 훑는다.
 */
function pickRootPool(candidates: readonly BodyCandidate[]): BodyCandidate[] {
  const byElement = new Map<Element, BodyCandidate>(candidates.map((candidate) => [candidate.element, candidate]));
  const kids = new Map<BodyCandidate, number>(candidates.map((candidate) => [candidate, 0]));

  for (const candidate of candidates) {
    let parent = (candidate.element.parent as Element | null) ?? null;
    while (parent !== null) {
      const ancestor = byElement.get(parent);
      // 래퍼 체인(글자 수가 거의 같은 것)은 품은 것으로 세지 않는다 — 그건 같은 영역이다.
      if (ancestor !== undefined && candidate.textLength < ancestor.textLength * 0.6) {
        kids.set(ancestor, (kids.get(ancestor) ?? 0) + 1);
      }
      parent = (parent.parent as Element | null) ?? null;
    }
  }

  const roots = candidates.filter((candidate) => (kids.get(candidate) ?? 0) * 2 >= candidates.length);
  return roots.length > 0 ? roots : [...candidates];
}

function pickMeta($: CheerioAPI, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value =
      $(`meta[property="${name}"]`).attr('content') ?? $(`meta[name="${name}"]`).attr('content');
    if (value !== undefined && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}

function pickJsonLd($: CheerioAPI, keys: readonly string[]): string | undefined {
  for (const element of $('script[type="application/ld+json"]').toArray()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse($(element).text());
    } catch {
      continue;
    }

    for (const node of Array.isArray(parsed) ? parsed : [parsed]) {
      for (const key of keys) {
        const value = (node as Record<string, unknown> | null)?.[key];
        if (typeof value === 'string' && value.trim().length > 0) {
          return value.trim();
        }
      }
    }
  }
  return undefined;
}

/** 필드 하나의 추출 결과와 그 판단 근거. */
interface FieldResult<T> {
  readonly value: T | undefined;
  readonly confidence: number;
  readonly rationale: string;
}

/**
 * 제목을 뽑는다.
 *
 * 🔴 **메타데이터를 쓰므로 이 필드는 쉬운 축이다.** 정답도 같은 곳에서 뽑았으니 정확도가
 * 100%에 가깝게 나오는 것이 정상이며, **그것을 엔진 성능으로 읽으면 안 된다.** 이 엔진의
 * 실질적인 난이도는 본문에 있다.
 */
/** 계획 실행 경로가 쓰는 제목 추출. 분석과 같은 방법이라야 결과가 갈리지 않는다. */
export function pickTitle($: CheerioAPI): string | undefined {
  return extractTitle($).value;
}

/** 계획 실행 경로가 쓰는 날짜 추출. */
export function pickDate($: CheerioAPI): string | undefined {
  return extractDate($).value;
}

/**
 * 사이트 골격(로고·메뉴·바닥글) 안에 있는가.
 *
 * 🔴 **제목은 노이즈 제거 *전에* 읽는다**(`stripNoise`가 `<script>`를 지워 JSON-LD가
 * 사라지기 때문). 그래서 `MAYBE_NOISE`가 이미 걷어내는 영역이 제목 후보에는 그대로 남아
 * 있고, 로고를 `h1`으로 두는 서식에서 **사이트 이름이 페이지 제목이 된다** — 동행복권
 * 추첨결과가 `동행복권`이었다(2026-09-06 실측).
 *
 * ⚠️ **`<header>`를 무조건 배제하면 안 된다.** `<article><header><h1>제목</h1></header>`는
 * 시맨틱 마크업의 정석이라 그것까지 버리면 진짜 제목을 잃는다 — 본문 바깥의 `<header>`만
 * 사이트 골격으로 본다.
 */
function isSiteChrome(node: ReturnType<CheerioAPI>): boolean {
  if (node.closest('nav, footer, aside').length > 0) {
    return true;
  }

  const header = node.closest('header');
  return header.length > 0 && header.closest('article, main, [role="main"]').length === 0;
}

function extractTitle($: CheerioAPI): FieldResult<string> {
  const meta = pickMeta($, ['og:title', 'twitter:title']) ?? pickJsonLd($, ['headline', 'name']);
  if (meta !== undefined) {
    return { value: meta, confidence: 0.95, rationale: '페이지가 선언한 메타데이터(og·JSON-LD)' };
  }

  /**
   * 🔴 **화면에 안 보이는 `h1`은 제목이 아니다.** 접근성용 건너뛰기 표제(`스킵네비게이션`)를
   * 문서 맨 앞에 `h1`으로 두는 서식이 흔하다 — 동행복권 추첨결과가 그래서 제목이
   * `스킵네비게이션`이었다(2026-09-06 실측). **제목은 노이즈 제거 전에 읽으므로**
   * (`stripNoise`가 JSON-LD를 지운다) 여기서 따로 걸러야 한다.
   */
  const visible = $('h1')
    .toArray()
    .map((element) => $(element))
    .find(
      (node) =>
        node.closest(`[${HIDDEN_ATTRIBUTE}]`).length === 0 && !isSiteChrome(node) && node.text().trim().length > 0,
    );
  const heading = (visible?.text() ?? '').replace(/\s+/gu, ' ').trim();
  if (heading.length > 0) {
    return { value: heading, confidence: 0.7, rationale: 'h1 — 메타데이터 없음' };
  }

  const title = $('title').first().text().replace(/\s+/gu, ' ').trim();
  return title.length > 0
    ? { value: title, confidence: 0.5, rationale: 'title 태그 — 사이트명이 섞일 수 있다' }
    : { value: undefined, confidence: 0, rationale: '제목 후보 없음' };
}

/** 날짜를 뽑는다. 제목과 같은 이유로 쉬운 축이다. */
function extractDate($: CheerioAPI): FieldResult<string> {
  const meta =
    pickMeta($, ['article:published_time', 'og:regDate']) ?? pickJsonLd($, ['datePublished']);
  return meta !== undefined
    ? { value: meta, confidence: 0.95, rationale: '페이지가 선언한 발행 시각' }
    : { value: undefined, confidence: 0, rationale: '발행 시각 선언 없음' };
}

/** 본문을 뽑는다. 여기가 이 엔진의 승부처다. */
function extractBody(
  $: CheerioAPI,
  hintSelector?: string,
): FieldResult<readonly TextBlock[]> & {
  readonly element?: Element;
  readonly runnersUp?: readonly BodyCandidate[];
  readonly hinted?: boolean;
} {
  const candidate = pickBody($, hintSelector);
  if (candidate === null) {
    return hintSelector === undefined
      ? { value: undefined, confidence: 0, rationale: '텍스트 밀도 조건을 만족하는 컨테이너 없음' }
      : {
          value: undefined,
          confidence: 0,
          rationale: `지목한 본문 영역을 찾지 못했다: ${hintSelector} — 노이즈 제거 후 DOM에 없거나 본문 후보 조건에 못 미친다`,
        };
  }

  const { kept, removed } = denoiseBlocks(toBlocks($, candidate.element));
  if (kept.length === 0) {
    return { value: undefined, confidence: 0, rationale: '컨테이너는 찾았으나 남은 문단이 없음' };
  }

  // 🔴 신뢰도는 "이 추출이 맞을 확률"이어야 한다. 텍스트 밀도만 보던 이전 방식은 실제 정확도와
  // 상관이 없어 0.95를 매긴 건의 F1이 0.59였다(2026-09-05 실측). 이제 **틀렸을 때 실제로
  // 흔들리는 신호**를 쓴다.
  const density = 1 - candidate.linkDensity;
  const volume = Math.min(1, candidate.textLength / 2000);

  // 🔴 **노이즈를 많이 지운 것을 감점 요소로 쓰면 안 된다.** 헐겁게 고른 신호일 거라 보고
  // 깎았더니 신뢰도가 정확도와 **역상관**이 됐다 — 한국경제는 `ADVERTISEMENT` 4개를 걷어내
  // F1이 0.59→1.00이 됐는데 바로 그 때문에 신뢰도가 깎여 버려졌고, 정작 F1 0.67짜리가
  // 통과했다(2026-09-05 실측). 노이즈 제거는 **제대로 정리했다는 신호**이지 결함이 아니다.
  //
  // 남는 주 신호는 후보 격차다 — 1등과 2등이 팽팽하면 어느 컨테이너인지 모른다는 뜻이다.
  const confidence = clamp((0.55 + density * 0.2 + volume * 0.25) * (0.8 + candidate.margin * 0.2));

  return {
    value: kept,
    confidence,
    rationale: `텍스트밀도 ${density.toFixed(2)} · 후보격차 ${candidate.margin.toFixed(2)} · 노이즈 ${removed.length}건 제거 · ${kept.length}블록`,
    element: candidate.element,
    runnersUp: candidate.runnersUp,
    hinted: hintSelector !== undefined && resolvesTo($, hintSelector, candidate.element),
  };
}

/**
 * 밀려난 본문 후보를 계획에 담을 대안으로 옮긴다.
 *
 * 🔴 **선택된 것과 같은 형식이어야 한다.** 대안을 고르면 그대로 `chosen`이 되어 관문을 타므로,
 * 형식이 다르면 사람이 고른 순간 스키마에서 거절된다.
 *
 * 🔴 **다시 찾아지지 않는 selector는 대안으로도 넣지 않는다.** 고르는 순간 실행에서 빈 결과가
 * 되어 관문이 거절하는데, 사람은 왜 거절됐는지 알 수 없다.
 */
function toAlternatives($: CheerioAPI, runnersUp: readonly BodyCandidate[]): FieldCandidate[] {
  const alternatives: FieldCandidate[] = [];

  for (const candidate of runnersUp) {
    const selector = toSelectorPath($, candidate.element);
    if (!resolvesTo($, selector, candidate.element)) {
      continue;
    }

    const density = 1 - candidate.linkDensity;
    alternatives.push({
      strategy: 'SELECTOR',
      // 밀려난 후보다 — 선택된 것보다 낮게 두어 화면에서 순서가 뒤집히지 않게 한다.
      confidence: clamp(0.55 + density * 0.2 + Math.min(1, candidate.textLength / 2000) * 0.25) * 0.9,
      rationale: `밀려난 후보 · 텍스트밀도 ${density.toFixed(2)} · ${candidate.textLength}자`,
      instruction: { selector },
    });
  }

  return alternatives;
}

/**
 * AI 없이 구조 신호만으로 뽑는 기준선 전략.
 *
 * 🔴 **AI 기여도를 재려면 AI 없는 기준선이 먼저 있어야 한다.** 이 전략의 수치가 이후 모든
 * AI 전략의 비교 대상이며, 실행에 토큰이 들지 않는다.
 */
export class StructuralExtractor implements Extractor {
  readonly name = 'structural';

  /**
   * @param confidenceThreshold 이 값 미만이면 자동 통과시키지 않고 fail-closed로 보낸다.
   * @param hint 사람이 찍어 준 구조 힌트. 🔴 **계획이 아니라 제약이다** — 지목된 필드만
   *   고정되고 나머지(제목·날짜·노이즈 제거·신뢰도)는 그대로 엔진이 채운다.
   */
  constructor(
    private readonly confidenceThreshold = 0.6,
    private readonly hint?: StructureHint,
  ) {}

  async extract(snapshot: PageSnapshot): Promise<ExtractionOutcome> {
    const $ = load(snapshot.html);

    // 🔴 **메타데이터는 노이즈를 걷어내기 전에 읽는다.** `stripNoise`가 `<script>`를 지우는데
    // JSON-LD가 거기 들어 있다 — og 태그 없이 JSON-LD로만 선언하는 사이트는 제목·발행시각을
    // 통째로 잃는다(2026-09-05 위키백과 실측: `datePublished`가 사라져 날짜가 안 나왔다).
    // 스크립트를 남겨 두는 방식은 쓰지 않는다 — 본문 후보의 텍스트 길이에 스크립트 내용이
    // 섞여 컨테이너 선택이 망가진다.
    const title = extractTitle($);
    const date = extractDate($);

    const skippedSelectors = stripNoise($);

    const pageState = judgePageState($, snapshot);
    if (pageState.verdict === 'OFF_TARGET') {
      return {
        planId: null,
        planDigest: null,
        pageState,
        failClosed: true,
        failClosedReason: 'OFF_TARGET',
        values: {},
        fieldConfidences: {},
        noiseRegions: [],
        runtimeAiCalls: 0,
      };
    }

    const body = extractBody($, this.hint?.body);

    // 🔴 반복 행 판정은 현행 AI 콘텐츠 분석이 못 하던 바로 그 일이다 — 그쪽은 "이것이 행"이라는
    // 정보가 없어 30행 × 8필드가 1행으로 뭉개졌다. 목록이 아니면 `null`이라 기사형에는 영향이 없다.
    //
    // 힌트가 있으면 그 안에서만 찾는다. 못 찾으면(사람이 잘못 찍었거나 노이즈 제거로 사라졌다면)
    // 🔴 **조용히 전체 탐색으로 되돌아가지 않는다** — 사람은 자기 힌트가 적용된 줄 알게 되고,
    // 그 착각 위에서 다음 판단이 쌓인다. 행이 없는 것으로 두어 관문이 막게 한다.
    const rowRoot = this.hint?.rows === undefined ? undefined : $(this.hint.rows).toArray()[0];
    const rowsHinted = this.hint?.rows !== undefined;
    const rowsResult =
      rowsHinted && rowRoot === undefined
        ? null
        : (extractRows($, rowRoot as Element | undefined) ??
          /**
           * 🔴 **지목한 곳에 반복이 없으면 지목한 것이 곧 그 행이다.**
           *
           * 반복 판정은 "형제 5개 이상"을 요구하는데, **한 건짜리 기록**은 그 조건을 영원히
           * 만족하지 못한다 — 로또 당첨번호가 그렇다(컨테이너 하나에 공 7개가 셀로 들어 있다).
           * 그것을 반복으로 보면 **공 하나가 한 행**이 되어 기록이 통째로 뒤집힌다.
           *
           * 🔴 **힌트가 있을 때만 한다.** 자동 탐색에서 이러면 아무 컨테이너나 한 행이 되어
           * 목록 판정이 무너진다 — 무엇이 한 건인지는 사람만 안다.
           *
           * ⚠️ **힌트 칸을 늘리지 않았다.** `rows`가 "행이 여기 있다"를 뜻하는 것은 그대로이고,
           * 그 안에 여러 건이 없으면 한 건이라는 자연스러운 읽기다 — 칸을 늘리는 순간
           * "열 칸 수동 설정"으로 되돌아간다는 규칙을 지킨다.
           */
          (rowRoot === undefined ? null : toSingleRow($, rowRoot as Element)));

    const fieldConfidences: Record<string, number> = {};
    if (title.value !== undefined) fieldConfidences['title'] = title.confidence;
    if (date.value !== undefined) fieldConfidences['publishedAt'] = date.confidence;
    if (body.value !== undefined) fieldConfidences['body'] = body.confidence;
    if (rowsResult !== null) {
      // 형제들이 고를수록 목록으로 확신할 수 있다.
      fieldConfidences['rows'] = clamp(0.5 + rowsResult.uniformity * 0.45);
    }

    // 🔴 **엔진의 1차 산출물은 데이터가 아니라 계획이다.** 판단을 selector로 굳혀 두어야
    // 다음 실행에서 재사용하고, 사람이 콘솔에서 고치고, 무엇이 바뀌어 결과가 달라졌는지
    // 이을 수 있다.
    const fields: FieldPlan[] = [];
    const metaField = (fieldType: FieldPlan['fieldType'], key: string, result: FieldResult<string>): void => {
      fields.push({
        fieldType,
        key,
        chosen: { strategy: 'STRUCTURAL_HEURISTIC', confidence: result.confidence, rationale: result.rationale, instruction: { source: 'metadata' } },
        alternatives: [],
        runtimeAi: false,
      });
    };

    if (title.value !== undefined) metaField('TITLE', 'title', title);
    if (date.value !== undefined) metaField('DATE', 'publishedAt', date);

    const selectorField = (
      fieldType: FieldPlan['fieldType'],
      key: string,
      element: Element,
      confidence: number,
      rationale: string,
      alternatives: readonly FieldCandidate[] = [],
      hinted = false,
    ): void => {
      const selector = toSelectorPath($, element);
      // 🔴 다시 찾아지지 않는 selector는 계획에 넣지 않는다. 실행 때 조용히 빈 결과를 낸다.
      if (resolvesTo($, selector, element)) {
        fields.push({
          fieldType,
          key,
          chosen: {
            // 🔴 사람이 지목한 필드는 전략으로 드러낸다. 안 드러내면 **사람이 메운 것을 엔진
            // 성능으로 착각**하게 되고, 그 착각 위에서 판단하면 이 기능의 존재 이유가 무너진다.
            strategy: hinted ? 'HUMAN_HINT' : 'SELECTOR',
            confidence,
            rationale: hinted ? `사람이 지목한 영역 · ${rationale}` : rationale,
            instruction: { selector },
          },
          alternatives,
          runtimeAi: false,
        });
      }
    };

    if (body.element !== undefined) {
      selectorField(
        'BODY',
        'body',
        body.element,
        body.confidence,
        body.rationale,
        toAlternatives($, body.runnersUp ?? []),
        body.hinted === true,
      );
    }
    if (rowsResult !== null) {
      const group = findRowGroup($, rowRoot as Element | undefined);

      /**
       * 🔴 **단일 기록은 지목한 컨테이너를 그대로 계획에 넣는다.** 행 그룹 selector는 형제
       * 전체를 가리키려고 부모 경로 + 태그로 만드는데, 한 건짜리에서는 그 형제가 곧 셀이라
       * **공 하나가 한 행이 되는 계획**이 된다.
       */
      if (group === null && rowRoot !== undefined) {
        const selector = toSelectorPath($, rowRoot as Element);
        if (resolvesTo($, selector, rowRoot as Element)) {
          fields.push({
            fieldType: 'ROW',
            key: 'rows',
            chosen: {
              strategy: 'HUMAN_HINT',
              confidence: fieldConfidences['rows'] ?? 0,
              rationale: `사람이 지목한 단일 기록 · ${Object.keys(rowsResult.rows[0]?.fields ?? {}).length}칸`,
              instruction: { selector },
            },
            alternatives: [],
            runtimeAi: false,
          });
        }
      }

      if (group !== null) {
        // 🔴 행 하나가 아니라 **형제 전체**를 가리키는 selector를 넣는다.
        const groupSelector = toRowGroupSelector($, group, toSelectorPath($, group.parent));
        if (groupSelector !== null) {
          const rowRationale = `반복 시그니처 ${group.signature} · 균일도 ${group.uniformity.toFixed(2)} · ${group.rows.length}행`;
          fields.push({
            fieldType: 'ROW',
            key: 'rows',
            chosen: {
              strategy: rowsHinted ? 'HUMAN_HINT' : 'SELECTOR',
              confidence: fieldConfidences['rows'] ?? 0,
              rationale: rowsHinted ? `사람이 지목한 영역 · ${rowRationale}` : rowRationale,
              instruction: { selector: groupSelector },
            },
            alternatives: [],
            runtimeAi: false,
          });
        }
      }
    }

    // 🔴 **불완전한 계획은 없느니만 못하다.** 분석이 뽑은 필드를 계획이 다 담지 못했다면
    // (selector를 만들지 못해 빠진 경우) 그 계획을 실행하면 그 필드를 **아예 시도조차 하지
    // 않고 통과시킨다** — 조용한 실패다. 실측에서 본문 selector 생성이 실패한 표본이 계획
    // 실행에서 F1 1.000 → 0.000이 됐다(2026-09-05).
    const planned = new Set(fields.map((field) => field.key));
    // 🔴 **본문이 있는 페이지의 반복 구조는 부수적이다.** 기사에 딸린 관련기사 목록 때문에
    // selector를 못 만들면 제목·날짜·본문 계획까지 통째로 버려져 **매 실행이 분석으로 흐른다**
    // (2026-09-05 실측: 재사용률 85.7% → 76.2%). 목록 페이지(본문 없음)에서는 행이 곧 본문이라
    // 이 예외를 적용하지 않는다.
    const required = Object.keys(fieldConfidences).filter(
      (key) => !(key === 'rows' && body.value !== undefined),
    );
    const complete = required.every((key) => planned.has(key));

    const plan: ExtractionPlan | undefined = complete
      ? buildPlan({
          fingerprint: toFingerprint(snapshot),
          fields,
          createdBy: this.name,
          now: new Date(),
          structureTokens: toStructureTokens(snapshot.html),
        })
      : undefined;

    // 🔴 목록 신뢰도를 임계 판정에 함께 넣으면, 기사 페이지에 우연히 반복 구조(관련기사 목록
    // 등)가 있을 때 기사 추출 전체가 fail-closed 된다. 목록은 있으면 담되 통과 여부는
    // 본문·제목·날짜로 판단한다.
    //
    // 🔴 **다만 본문이 없고 행만 있으면 그 페이지는 목록이고, 행이 곧 본문이다.** 그때까지
    // 제목으로 판단하면 `og:title`이 없는 목록은 `<title>` 폴백 신뢰도(0.5)에 걸려 **무조건**
    // fail-closed 된다 — Hacker News가 그랬다(2026-09-05, 저장된 계획이 이 결함을 가리고
    // 있어 분석기 판 무효화를 넣고서야 드러났다).
    /**
     * 🔴 **사람이 행을 지목했으면 그 페이지의 목표는 행이다.**
     *
     * 본문이 함께 잡히면 제목·날짜가 통과 판정에 끼어드는데, 로또 추첨결과처럼 `og:title`이
     * 없는 페이지는 `<title>` 폴백(0.5)에 걸려 **당첨번호를 정확히 뽑고도 fail-closed 된다.**
     * 힌트는 "여기가 내가 원하는 데이터다"라는 선언이므로 그 선언을 판정의 중심으로 삼는다.
     *
     * ⚠️ **힌트가 있을 때만이다.** 자동 경로에서 이러면 기사에 딸린 관련기사 목록 때문에
     * 기사 추출 전체의 판정이 목록으로 넘어간다.
     */
    const isList = (body.value === undefined || rowsHinted) && rowsResult !== null;
    const gating = isList
      ? [fieldConfidences['rows'] ?? 0]
      : Object.entries(fieldConfidences)
          .filter(([field]) => field !== 'rows')
          .map(([, value]) => value);
    const belowThreshold = gating.length === 0 || Math.min(...gating) < this.confidenceThreshold;

    return {
      planId: plan?.id ?? toFingerprint(snapshot),
      planDigest: plan?.digest ?? null,
      ...(plan === undefined ? {} : { plan }),
      pageState,
      failClosed: belowThreshold,
      failClosedReason: belowThreshold ? 'LOW_CONFIDENCE' : undefined,
      values: {
        ...(title.value !== undefined ? { title: title.value } : {}),
        ...(date.value !== undefined ? { publishedAt: date.value } : {}),
        ...(body.value !== undefined ? { body: body.value } : {}),
        ...(rowsResult !== null ? { rows: rowsResult.rows } : {}),
      },
      fieldConfidences,
      noiseRegions: MAYBE_NOISE.filter((selector) => !skippedSelectors.includes(selector)),
      runtimeAiCalls: 0,
    };
  }
}
