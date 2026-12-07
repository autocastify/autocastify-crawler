/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-12
 */
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { CrawlerBrowser, MacroExecutionResult } from '@autocast/browser';
import { applyArgsToUrl } from '@autocast/crawler-kit/url-template';
import { capture } from '../capture/capture.js';
import type { AccessPlan } from '../engine/access-plan.js';
import { ANALYZER_VERSION } from '../engine/extraction-plan.js';
import type { ExtractionStrategyKind, FieldPlan } from '../engine/extraction-plan.js';
import { toFingerprint } from '../engine/fingerprint.js';
import type { FailClosedReason, PageStateJudgement } from '../engine/outcome.js';
import type { PageSnapshot } from '../engine/snapshot.js';
import type { FieldType } from '../corpus/field-type.js';
import type { GoldenAnswer } from '../corpus/golden.js';
import { StructuralExtractor } from '../strategies/structural-extractor.js';
import { resolvesTo, toSelectorPath } from '../strategies/selector-path.js';
import { normalizeText, parseInstant } from '../metrics/normalize.js';

/** 표본값을 이 개수까지만 싣는다. 화면이 무엇이 잡혔는지 알아볼 만큼이면 된다. */
const SAMPLE_LIMIT = 3;

/** 표본값 한 칸의 길이 상한. 본문 블록이 통째로 실려 응답이 부풀지 않게 한다. */
const SAMPLE_LENGTH = 200;

/** 행 미리보기에 싣는 행 수. */
const ROW_PREVIEW_LIMIT = 5;

/** 온디맨드 분석 한 번의 입력. */
export interface AnalyzeUrlInput {
  /** 분석할 주소. `${name}` 템플릿을 그대로 넘겨도 된다. */
  readonly url: string;
  /** URL 템플릿 인자. 치환은 크롤러와 **같은 구현**(`@autocast/crawler-kit`)이 한다. */
  readonly args?: Record<string, unknown>;
  /**
   * 접근 계획.
   *
   * 🔴 **현행 AI 분석에는 이것이 없었다** — `goto` 하나뿐이라 매크로가 필요한 페이지는
   * 분석 자체가 불가능했다. 안 넘기면 기본 계획으로 뜬다.
   */
  readonly accessPlan?: Partial<AccessPlan>;
  /** 이 값 미만이면 fail-closed로 보낸다. 엔진 기본값을 따른다. */
  readonly confidenceThreshold?: number;
  /** 이미 띄운 브라우저. 여러 건을 이어서 분석할 때 넘긴다. */
  readonly browser?: CrawlerBrowser;
}

/** 채택하지 않은 후보 하나. 화면이 교체 대상으로 보여 준다. */
export interface AnalyzedCandidate {
  readonly strategy: ExtractionStrategyKind;
  readonly confidence: number;
  readonly rationale: string;
  /** 전략이 selector를 쓰는 경우의 그 값. 다른 전략이면 없다. */
  readonly selector?: string;
}

/** 분석이 찾은 필드 하나. */
export interface AnalyzedField {
  /** 이 페이지 안에서의 항목 키. `title`·`publishedAt`·`body`·`rows`다. */
  readonly key: string;
  /** 처리 방식을 가르는 분류. 사이트 어휘 이름이 아니다. */
  readonly fieldType: FieldType;
  readonly strategy: ExtractionStrategyKind;
  readonly confidence: number;
  /** 🔴 왜 그렇게 판단했는지. 이것이 비면 사람이 대안을 고를 수 없다. */
  readonly rationale: string;
  readonly selector?: string;
  /**
   * 설정 저작용 selector 후보. **추출은 이것을 쓰지 않는다.**
   *
   * 🔴 **왜 따로 있는가.** 제목·발행시각은 `og`·JSON-LD 메타데이터에서 나와 `selector`가
   * 없다(실측 41건에서 `title` 0/35 · `publishedAt` 0/14). 추출 품질로는 그것이 옳지만 —
   * 메타데이터는 마크업 변경에 안 흔들린다 — 크롤러 설정의 `extractionSpecs`는 **selector
   * 기반**이라 사람이 설정 칸에 넣을 값을 받지 못한다. 그 구멍만 메운다.
   *
   * 🔴 **계획(`ExtractionPlan`)에는 넣지 않는다.** 넣으면 `toPlanDigest`가 달라져
   * `ANALYZER_VERSION`을 올려야 하고 **저장된 계획 전부가 무효화돼 재분석으로 흐른다** —
   * 실행이 쓰지도 않는 값 때문에 그 대가를 치를 이유가 없다. 추출 경로는 바이트 그대로다.
   *
   * ⚠️ **메타데이터보다 약한 값이다.** 같은 값을 가리키는 DOM 자리를 찾아 준 것이며 사이트가
   * 마크업을 고치면 깨진다. 화면이 그 사실을 함께 말한다.
   */
  readonly configSelector?: string;
  /** 🔴 실행 때 AI를 부르는 예외 필드인가. 기대값은 `false`다. */
  readonly runtimeAi: boolean;
  readonly alternatives: readonly AnalyzedCandidate[];
  /**
   * 실제로 집힌 값.
   *
   * 🔴 **selector만 보여 주면 그것이 무엇을 집었는지 알 수 없다** — 값이 그럴듯한데 다른
   * 것을 집고 있는 것이 이 도메인의 최대 실패 모드다(`extract.controller.ts`의 미리보기와
   * 같은 이유).
   */
  readonly sampleValues: readonly string[];
}

/**
 * 값은 잡혔는데 계획에 담기지 못한 필드.
 *
 * 🔴 **이것이 "분석이 안 됐다"의 실제 진단이다.** 분석기는 필드 하나라도 selector를 만들지
 * 못하면 계획을 아예 만들지 않는다(불완전한 계획은 없느니만 못하다) — 그때 화면이 빈
 * 결과만 보여 주면 *무엇이 잡혔고 무엇이 안 잡혔는지*가 통째로 사라진다.
 */
export interface UnplannedField {
  readonly key: string;
  readonly confidence: number;
  readonly sampleValues: readonly string[];
}

/** 목록형에서 행이 어떻게 갈렸는지. */
export interface AnalyzedRowPreview {
  /** 행 안의 칸 키. 사이트 이름을 알 수 없어 역할·순서로만 부른다. */
  readonly columns: readonly string[];
  readonly rows: readonly Readonly<Record<string, string | null>>[];
  /** 전체 행 수. `rows`는 앞 몇 개만 싣는다. */
  readonly totalRows: number;
}

/**
 * 온디맨드 분석 결과.
 *
 * 🔴 **계획을 저장하지 않는다.** 계획·코퍼스·큐에 아무것도 쓰지 않는 미리보기이며,
 * 관문(전수 회귀)은 정답이 있는 코퍼스 표본에만 성립한다. 저장이 필요하면 이 결과를 받은
 * 호출자가 코퍼스 등록·재분석 요청으로 넘긴다.
 */
export interface AnalyzeUrlResult {
  /** 템플릿 치환까지 끝난 요청 주소 */
  readonly requestedUrl: string;
  readonly finalUrl: string;
  readonly redirectChain: readonly string[];
  readonly statusCode: number;
  /** 이 페이지의 지문. 계획은 URL이 아니라 여기에 붙는다. */
  readonly fingerprint: string;
  /**
   * 목표 페이지인가에 대한 판정과 근거.
   *
   * 🔴 **현행 AI 분석에 없던 것이 정확히 이것이다** — 대기열·차단 페이지도 성공으로
   * 반환했다(`capture.ts`에 기록된 결함).
   */
  readonly pageState: PageStateJudgement;
  readonly failClosed: boolean;
  readonly failClosedReason?: FailClosedReason;
  readonly fields: readonly AnalyzedField[];
  /**
   * 값은 잡혔으나 계획에 담기지 못한 필드.
   *
   * 🔴 **조용히 버리지 않는다.** 비어 있지 않다면 `planComplete`가 `false`인 이유가 여기 있다.
   */
  readonly unplanned: readonly UnplannedField[];
  readonly rowPreview?: AnalyzedRowPreview;
  /** 본문이 아니라고 보고 걷어낸 영역. 무엇을 왜 버렸는지가 남아야 품질을 추적할 수 있다. */
  readonly noiseRegions: readonly string[];
  /** 🔴 이 분석이 AI를 부른 횟수. 구조 휴리스틱만 돌므로 **0이다.** */
  readonly runtimeAiCalls: number;
  /** 계획을 만들 수 있었는가. 필드를 다 담지 못하면 만들지 않는다. */
  readonly planComplete: boolean;
  readonly analyzerVersion: number;
  /** 접근 계층 스텝이 실제로 어떻게 끝났는지. 조용히 건너뛴 스텝을 감춘다면 반쪽 결과가 설명되지 않는다. */
  readonly accessSteps?: readonly MacroExecutionResult[];
  readonly analyzedAt: string;
}

/** 값 하나를 표본 칸으로 줄인다. */
function toSample(value: string): string {
  const trimmed = value.trim().replace(/\s+/gu, ' ');
  return trimmed.length > SAMPLE_LENGTH ? `${trimmed.slice(0, SAMPLE_LENGTH)}…` : trimmed;
}

/**
 * 전략 지시에서 selector를 읽는다.
 *
 * `instruction`은 전략마다 모양이 달라 `unknown`이다 — selector를 쓰지 않는 전략에서
 * 억지로 꺼내지 않고 없는 것으로 둔다.
 */
function readSelector(instruction: unknown): string | undefined {
  if (typeof instruction !== 'object' || instruction === null) return undefined;
  const selector = (instruction as { selector?: unknown }).selector;
  return typeof selector === 'string' ? selector : undefined;
}

/** 필드 키에 대응하는 실제 값에서 표본을 만든다. */
function toSampleValues(key: string, values: GoldenAnswer): readonly string[] {
  if (key === 'title') return values.title === undefined ? [] : [toSample(values.title)];
  if (key === 'publishedAt') return values.publishedAt === undefined ? [] : [toSample(values.publishedAt)];
  if (key === 'body') return (values.body ?? []).slice(0, SAMPLE_LIMIT).map((block) => toSample(block.text));
  if (key === 'rows') {
    // 행은 표본 칸 하나로 뭉개지 않고 `rowPreview`가 표로 낸다 — 여기서는 첫 행만 맛보기로 둔다.
    const first = values.rows?.[0];
    if (first === undefined) return [];
    return [
      toSample(
        Object.entries(first.fields)
          .map(([cellKey, cell]) => `${cellKey}=${cell ?? ''}`)
          .join(' · '),
      ),
    ];
  }
  return [];
}

/**
 * 메타데이터에서 나온 값과 **같은 것을 가리키는 DOM 자리**를 찾아 selector를 만든다.
 *
 * 🔴 **selector는 엔진의 `toSelectorPath`가 만든다.** 화면이나 다른 층이 따로 만들면 엔진과
 * 두 벌이 되어 찍은 것이 분석 때 안 잡힌다(추출 API가 스냅샷 HTML을 통째로 안 주는 것과 같은
 * 이유). 만든 뒤 `resolvesTo`로 **다시 찾아지는지 확인**하고, 안 되면 주지 않는다 — 되찾을 수
 * 없는 selector는 설정에 넣으면 조용히 빈 값을 낸다.
 *
 * 🔴 **노이즈를 걷어내지 않은 DOM에서 찾는다.** 추출기는 `stripNoise`로 `header`를 지우는데
 * 기사 제목을 `<header>` 안에 두는 서식이 흔하고, **크롤러는 노이즈를 걷어내지 않으므로**
 * 설정에 넣을 selector는 원본 DOM 기준이어야 한다.
 */
function findConfigSelector($: CheerioAPI, key: string, values: GoldenAnswer): string | undefined {
  if (key === 'title') {
    if (values.title === undefined) return undefined;
    const wanted = titleVariants(normalizeText(values.title));
    if (wanted.length === 0) return undefined;

    /**
     * 제목을 담은 **가장 작은** 요소를 고른다. 위에서부터 찾으면 `body`·`article`처럼 제목을
     * 포함한 큰 컨테이너가 먼저 걸려 본문까지 함께 집는 selector가 나온다 — 문서 순서를
     * 뒤집으면 깊은 요소가 먼저 온다.
     */
    const elements = $('h1, h2, h3, [class*="title"], [class*="subject"], a, span, p, div')
      .toArray()
      .filter((element): element is Element => element.type === 'tag')
      .reverse();

    // 긴 후보부터 본다 — 사이트명을 뗀 조각이 여러 개면 가장 구체적인 것이 제목이다.
    for (const variant of wanted) {
      const matched = elements.filter((element) => normalizeText($(element).text()) === variant);
      const selector = firstUniqueSelector($, matched);
      if (selector !== undefined) return selector;
    }
    return undefined;
  }

  if (key === 'publishedAt') {
    if (values.publishedAt === undefined) return undefined;
    const declared = values.publishedAt;
    const instant = parseInstant(declared);
    const clock = toWallClock(declared);

    /**
     * 🔴 **표기가 아니라 값으로 맞춘다.** 화면에는 `2026.09.04 10:08`로 찍히고 메타데이터는
     * `2026-09-04T10:08:46+09:00`이라 글자로는 절대 안 맞는다.
     *
     * 두 경로를 쓴다. `time[datetime]`은 양쪽에 오프셋이 있어 **시각 값**으로 비교하고, 글자로
     * 찍힌 날짜는 🔴 **선언된 벽시계 숫자**로 비교한다 — 글자에는 타임존이 없어 `Date.parse`로
     * 풀면 **실행 환경의 시간대에 따라 결과가 달라진다.** 숫자를 직접 맞추면 환경과 무관하다.
     */
    const candidates = $('time[datetime], time, [class*="date"], [class*="time"], [class*="regdate"]')
      .toArray()
      .filter((element): element is Element => element.type === 'tag')
      .filter((element) => {
        const attribute = $(element).attr('datetime');
        if (attribute !== undefined && instant !== null && parseInstant(attribute) === instant) return true;
        return clock !== undefined && toWallClock(normalizeText($(element).text())) === clock;
      });

    return firstUniqueSelector($, candidates);
  }

  return undefined;
}

/**
 * 글자에서 `YYYY-MM-DD HH:MM` 벽시계를 뽑아 한 모양으로 만든다. 못 찾으면 `undefined`.
 *
 * 🔴 **타임존을 해석하지 않는다.** 페이지에 찍힌 날짜에는 오프셋이 없어서, 파싱해 시각으로
 * 바꾸면 **서버 시간대에 따라 같은 페이지가 다르게 판정된다.** 선언된 숫자끼리 맞추면 그
 * 위험이 없다 — 분 단위까지만 보는 이유는 화면이 초를 안 찍기 때문이다.
 *
 * ⚠️ **느슨하게 읽어도 안전한 이유**는 이 값을 **같을 때만** 채택하기 때문이다. 잘못 읽으면
 * 메타데이터와 안 맞아 후보가 안 생기고, 틀린 selector가 나가지 않는다.
 */
function toWallClock(value: string): string | undefined {
  const matched =
    // 2026-09-04T10:08 · 2026.09.04 10:08 · 2026/09/04 10:08 (사이에 `입력` 같은 말이 끼어도 된다)
    /(\d{4})[.\-/년]\s*(\d{1,2})[.\-/월]\s*(\d{1,2})\D{0,12}?(\d{1,2}):(\d{2})/u.exec(value);
  if (matched === null) return undefined;

  const [, year, month, day, hour, minute] = matched;
  return [year, month?.padStart(2, '0'), day?.padStart(2, '0'), hour?.padStart(2, '0'), minute].join('-');
}

/** 이보다 짧은 조각은 제목으로 보지 않는다. 짧은 낱말이 아무 곳에나 걸리는 것을 막는다. */
const MIN_TITLE_VARIANT = 4;

/**
 * 메타 제목에서 **사이트명·시리즈명을 떼어낸 조각**을 길이 순으로 낸다.
 *
 * 🔴 **이 함수가 없으면 절반이 안 붙는다.** 실측 35건 중 18건이 `트렌딩 주식 - Investing.com`·
 * `서울특별시 - 위키백과, 우리 모두의 백과사전`처럼 메타 제목에 사이트명이 붙어 있어 화면의
 * `h1`(`트렌딩 주식`·`서울특별시`)과 글자가 안 맞았다.
 *
 * ⚠️ **부분 일치나 포함 관계로 느슨하게 풀지 않는다.** 덮는 비율로 판정해 봤더니
 * `서울특별시`는 메타의 21%뿐이라 임계를 어디에 둬도 한쪽이 깨진다 — 구분자로 **쪼갠 뒤
 * 정확히 일치**하는 것만 받는다. 틀린 selector를 주는 것이 안 주는 것보다 나쁘다.
 */
function titleVariants(title: string): readonly string[] {
  const variants = new Set<string>();
  const add = (value: string): void => {
    const trimmed = value.trim();
    if (trimmed.length >= MIN_TITLE_VARIANT) variants.add(trimmed);
  };

  add(title);
  // 흔히 쓰는 사이트명 구분자. 조각마다 넣어 두고 긴 것부터 맞춰 본다.
  for (const piece of title.split(/\s[-|:–—›»]\s|\s[|:]\s/u)) add(piece);
  // 앞에 붙은 시리즈·코너명. 예: `[김우재의 플라이룸](85) 2㎜의 기후과학`
  add(title.replace(/^\s*[[(][^\])]{1,40}[\])]\s*/u, ''));

  return [...variants].sort((a, b) => b.length - a.length);
}

/**
 * 후보 중 **그 요소 하나만** 되찾아지는 첫 selector. 하나도 없으면 주지 않는다.
 *
 * 🔴 **유일성까지 봐야 한다.** `resolvesTo`는 대상이 결과에 *포함*되는지만 보는데, 그것만으로
 * 통과시켰더니 기사 목록이 있는 페이지에서 제목 selector가 **목록의 다른 기사**를 집었다
 * (실측 `holdout-imbc`: `ul.thumb_type > li.item > a > span.tit`이 36개 중 1개를 틀리게 만들었다).
 * 설정에 복사해 넣을 값이라 첫 일치가 곧 그 값이어야 한다.
 */
function firstUniqueSelector($: CheerioAPI, candidates: readonly Element[]): string | undefined {
  for (const element of candidates) {
    const selector = toSelectorPath($, element);
    if (resolvesTo($, selector, element) && $(selector).length === 1) return selector;
  }
  return undefined;
}

/** 계획 필드 하나를 화면이 읽을 모양으로 옮긴다. */
function toAnalyzedField(field: FieldPlan, values: GoldenAnswer, $: CheerioAPI): AnalyzedField {
  const selector = readSelector(field.chosen.instruction);
  // selector가 이미 있는 필드(본문·행)는 설정에 그대로 넣을 수 있어 후보를 따로 찾지 않는다.
  const configSelector = selector === undefined ? findConfigSelector($, field.key, values) : undefined;
  return {
    key: field.key,
    fieldType: field.fieldType,
    strategy: field.chosen.strategy,
    confidence: field.chosen.confidence,
    rationale: field.chosen.rationale,
    ...(selector === undefined ? {} : { selector }),
    ...(configSelector === undefined ? {} : { configSelector }),
    runtimeAi: field.runtimeAi,
    alternatives: field.alternatives.map((candidate) => {
      const candidateSelector = readSelector(candidate.instruction);
      return {
        strategy: candidate.strategy,
        confidence: candidate.confidence,
        rationale: candidate.rationale,
        ...(candidateSelector === undefined ? {} : { selector: candidateSelector }),
      };
    }),
    sampleValues: toSampleValues(field.key, values),
  };
}

/** 행 결과를 표 미리보기로 옮긴다. 행마다 칸이 다를 수 있어 키를 합집합으로 모은다. */
function toRowPreview(values: GoldenAnswer): AnalyzedRowPreview | undefined {
  const rows = values.rows;
  if (rows === undefined) return undefined;

  // 🔴 **첫 행만 보고 머리글을 만들면 첫 행에 없던 칸이 표에서 통째로 사라진다.**
  // 크롤러 어댑터가 같은 실수를 주석으로 못박아 둔 자리다.
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row.fields)))];

  return {
    columns,
    rows: rows.slice(0, ROW_PREVIEW_LIMIT).map((row) => {
      const cells: Record<string, string | null> = {};
      for (const column of columns) {
        const cell = row.fields[column];
        cells[column] = cell === undefined || cell === null ? null : toSample(cell);
      }
      return cells;
    }),
    totalRows: rows.length,
  };
}

/**
 * 주소 하나를 렌더해 구조 분석 결과를 낸다. **저장하지 않고 토큰이 들지 않는다.**
 *
 * 설정 저작 화면이 "이 주소에서 무엇이 뽑히는가"를 보기 위한 경로이며, 크롤러의 온디맨드
 * AI 분석(`@autocast/web-crawler`의 `analyzePageContent`)을 대체한다.
 *
 * 🔴 **관문을 타지 않는다.** 관문은 정답과 전 코퍼스로 전수 회귀를 돌리는 것이라 임의
 * 주소에는 성립하지 않는다 — 통과 판정 없이 저장소에 쓰는 경로를 만들지 않기 위해 여기서는
 * **아무것도 쓰지 않는다.**
 *
 * 🔴 **fail-closed는 실패가 아니라 판정이다.** 값이 안 나오면 `failClosed`와 근거를 내고,
 * 다음 걸음(코퍼스 등록·재분석 요청)은 호출자가 정한다 — 엔진은 정책을 소유하지 않는다.
 */
export async function analyzeUrl(input: AnalyzeUrlInput): Promise<AnalyzeUrlResult> {
  const url = applyArgsToUrl(input.url, input.args);

  let snapshot: PageSnapshot;
  try {
    snapshot = await capture({
      entryId: toOnDemandEntryId(url),
      url,
      ...(input.accessPlan === undefined ? {} : { accessPlan: input.accessPlan }),
      ...(input.browser === undefined ? {} : { browser: input.browser }),
    });
  } catch (error) {
    /**
     * 🔴 **도달 실패는 오류가 아니라 판정이다.**
     *
     * 그냥 던지면 HTTP 표면에서 `500 Internal server error` 한 줄로 나가 **왜 안 됐는지가
     * 통째로 사라진다**(실측: 연합뉴스가 기본 30초 안에 안 떠 화면이 "요청 처리에 실패했습니다"
     * 만 보여줬다). 페이지를 못 띄운 것은 "목표 페이지가 아니다"의 한 종류이므로 같은 계약으로
     * 낸다 — fail-closed도 200이라는 이 경로의 규칙과 한 방향이다.
     *
     * ⚠️ **기본 타임아웃(30초)을 여기서 늘리지 않는다.** `DEFAULT_ACCESS_PLAN`은 코퍼스 캡처와
     * 크롤 실행이 함께 쓰는 값이라 이 화면 하나 때문에 바꾸면 측정 조건이 통째로 달라진다.
     * 대신 무엇을 하면 되는지를 근거에 적는다.
     */
    return {
      requestedUrl: url,
      finalUrl: url,
      redirectChain: [],
      // 응답을 받지 못했으므로 상태를 지어내지 않는다.
      statusCode: 0,
      fingerprint: '',
      pageState: {
        verdict: 'OFF_TARGET',
        reason: `페이지를 띄우지 못했다 — ${toMessage(error)}. 접근 계획의 timeoutMs를 늘리거나 매크로·stealth가 필요한지 본다`,
      },
      failClosed: true,
      failClosedReason: 'OFF_TARGET',
      fields: [],
      unplanned: [],
      noiseRegions: [],
      runtimeAiCalls: 0,
      planComplete: false,
      analyzerVersion: ANALYZER_VERSION,
      analyzedAt: new Date().toISOString(),
    };
  }

  return await analyzeSnapshot(snapshot, input.confidenceThreshold);
}

/** 오류에서 사람이 읽을 한 줄만 꺼낸다. 스택은 판정 근거에 싣지 않는다. */
function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 온디맨드 분석 표본의 id.
 *
 * 🔴 **주소에서 결정적으로 만든다.** 시각으로 만들면 같은 주소를 두 번 분석했을 때 서로 다른
 * id가 붙어, 나중에 코퍼스 표본으로 승격할 때 같은 페이지가 둘로 들어간다. `ondemand-` 접두는
 * 사람이 쓴 코퍼스 id와 섞이지 않게 출처를 남긴다.
 */
export function toOnDemandEntryId(url: string): string {
  return `ondemand-${createHash('sha256').update(url).digest('hex').slice(0, 12)}`;
}

/**
 * 스냅샷 하나를 구조 분석해 화면이 읽을 결과로 낸다.
 *
 * 🔴 **측정과 회귀는 이 경로로 한다.** 엔진 원칙이 *"측정은 라이브 페이지가 아니라 저장된
 * 스냅샷으로 한다"* 이므로 브라우저를 타는 {@link analyzeUrl}과 갈라 둔다 — 라이브로 재면
 * 엔진이 좋아진 건지 사이트가 바뀐 건지 갈리지 않는다.
 */
export async function analyzeSnapshot(
  snapshot: PageSnapshot,
  confidenceThreshold?: number,
): Promise<AnalyzeUrlResult> {
  const outcome = await new StructuralExtractor(confidenceThreshold).extract(snapshot);

  /**
   * 🔴 **추출기와 별개의 DOM을 든다.** 추출기는 자기 `$`에서 `stripNoise`로 `header`·`nav`를
   * 지우는데, 설정에 넣을 selector는 **크롤러가 보는 원본 기준**이어야 한다 — 지운 DOM에서
   * 만들면 기사 제목이 `<header>` 안에 있는 서식에서 후보를 통째로 못 찾는다.
   */
  const $ = load(snapshot.html);
  const rowPreview = toRowPreview(outcome.values);
  const planned = new Set((outcome.plan?.fields ?? []).map((field) => field.key));

  // 신뢰도가 잡힌 키는 값이 나온 키다 — 그중 계획에 없는 것이 selector를 만들지 못한 것이다.
  const unplanned: UnplannedField[] = Object.entries(outcome.fieldConfidences)
    .filter(([key]) => !planned.has(key))
    .map(([key, confidence]) => ({ key, confidence, sampleValues: toSampleValues(key, outcome.values) }));

  return {
    requestedUrl: snapshot.requestedUrl,
    finalUrl: snapshot.finalUrl,
    redirectChain: snapshot.redirectChain,
    statusCode: snapshot.statusCode,
    fingerprint: toFingerprint(snapshot),
    pageState: outcome.pageState,
    failClosed: outcome.failClosed,
    ...(outcome.failClosedReason === undefined ? {} : { failClosedReason: outcome.failClosedReason }),
    fields: (outcome.plan?.fields ?? []).map((field) => toAnalyzedField(field, outcome.values, $)),
    unplanned,
    ...(rowPreview === undefined ? {} : { rowPreview }),
    noiseRegions: outcome.noiseRegions,
    runtimeAiCalls: outcome.runtimeAiCalls,
    // 계획이 없으면 필드를 다 담지 못한 것이다 — 불완전한 계획은 만들지 않는다(분석기 규칙).
    planComplete: outcome.plan !== undefined,
    analyzerVersion: ANALYZER_VERSION,
    ...(snapshot.accessSteps === undefined ? {} : { accessSteps: snapshot.accessSteps }),
    analyzedAt: new Date().toISOString(),
  };
}
