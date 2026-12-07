/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { createHash } from 'node:crypto';
import type { PageSnapshot } from './snapshot.js';

/** 경로에서 회차·기사 번호처럼 건마다 달라지는 조각. 자리표시자로 접어야 같은 구조로 묶인다. */
const VARIABLE_SEGMENT = /^(?:\d+|[0-9a-f]{8,}|[0-9a-f-]{16,})$/i;

/** 컨테이너 역할을 하는 태그. 레이아웃 구조를 대표한다. */
const CONTAINER_TAGS = new Set(['div', 'section', 'article', 'main', 'aside', 'ul', 'ol', 'table', 'nav']);

const TAG_WITH_ATTRS = /<([a-z][a-z0-9-]*)\b([^>]*)>/gi;
const CLASS_ATTR = /\bclass\s*=\s*["']([^"']*)["']/i;
const ID_ATTR = /\bid\s*=\s*["']([^"']*)["']/i;

/** 구조 시그니처에 넣을 최대 토큰 수. 페이지가 커도 지문이 무한정 길어지지 않게 자른다. */
const SIGNATURE_LIMIT = 60;

/** 한 페이지에서 이만큼은 반복돼야 레이아웃 골격으로 본다. 한 번만 나오는 class는 개별 위젯이다. */
const SKELETON_MIN_OCCURRENCES = 2;

const VOWELS = /[aeiou]/g;

/**
 * URL 경로를 구조 템플릿으로 접는다.
 *
 * `/politics/2026/0901/12345` → `/politics/#/#/#`. 기사마다 다른 번호를 접지 않으면 **기사
 * 하나하나가 다른 지문이 되어 계획을 영원히 재사용하지 못한다.**
 */
export function toPathTemplate(pathname: string): string {
  const segments = pathname.split('/').filter((segment) => segment.length > 0);
  const folded = segments.map((segment) => (VARIABLE_SEGMENT.test(segment) ? '#' : segment.toLowerCase()));

  return `/${folded.join('/')}`;
}

/**
 * 실행할 때마다 새로 만들어지는 이름인가.
 *
 * 🔴 **이것이 계획 재사용을 막던 주범이다.** 인베스팅은 코퍼스와 라이브의 컨테이너 토큰
 * **599개 중 598개가 같았는데** Highcharts가 매 렌더 새로 찍는 컨테이너 id 하나
 * (`highcharts-dj2icla-0` ↔ `highcharts-coyibu3-0`)가 시그니처에 들어가 지문이 통째로
 * 달라졌다 — 같은 페이지인데 계획을 영원히 못 찾는다(2026-09-06 실측).
 *
 * 잡는 것: React `useId`(`:r9v:`), CSS 모듈 해시 접미(`baseinput_size-lg__oceb7`),
 * 무작위 영숫자 조각(`c-ui-02c3-4609`·`highcharts-dj2icla-0`), 모음이 거의 없는 원자 클래스
 * (`bvkvpn`).
 */
function isGeneratedName(name: string): boolean {
  // React useId는 콜론을 쓴다. 사람이 쓰는 이름에는 나오지 않는다.
  if (name.includes(':')) {
    return true;
  }

  // CSS 모듈은 `이름__해시` 꼴로 뒤에 무작위를 붙인다.
  if (/__[a-z0-9]{5,}$/u.test(name)) {
    return true;
  }

  for (const segment of name.split(/[-_]/u)) {
    if (segment.length === 0) {
      continue;
    }
    // 연번·해시 조각. `col-2`처럼 짧은 것은 의미가 있어 3자부터 본다.
    if (segment.length >= 3 && /^\d+$/u.test(segment)) {
      return true;
    }
    // 글자와 숫자가 섞인 4자 이상은 사람이 쓴 이름이 아니라 생성된 것이다.
    if (segment.length >= 4 && /[a-z]/u.test(segment) && /\d/u.test(segment)) {
      return true;
    }
    if (segment.length >= 5 && /^[a-z]+$/u.test(segment)) {
      // 모음이 거의 없거나 자음이 네 개 넘게 붙으면 사람이 읽는 낱말이 아니다.
      if ((segment.match(VOWELS)?.length ?? 0) * 5 < segment.length) {
        return true;
      }
      if (/[^aeiou]{4,}/u.test(segment)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * 광고·배너 슬롯인가.
 *
 * 🔴 **이름은 멀쩡한데 있다 없다 한다.** 코인마켓의 `homepage-bottom-banner-desktop`이
 * 코퍼스 스냅샷에는 있고 재캡처에는 없었다 — 생성된 이름이 아니라 모양으로는 거를 수 없다.
 * 광고 컨테이너는 어떤 경우에도 계획을 붙일 골격이 아니므로 이름으로 뺀다.
 */
const AD_SLOT =
  /(?:^|[-_])(?:ad|ads|adv|advert|advertisement|banner|sponsor|sponsored|promo|gpt|dfp|taboola|outbrain|criteo|adsense|googlead)(?:$|[-_])/u;

function isStableName(name: string): boolean {
  return !isGeneratedName(name) && !AD_SLOT.test(name);
}

/**
 * DOM에서 **레이아웃 골격 토큰**을 뽑는다.
 *
 * 🔴 **"반복되는 것이 골격이다."** 한 번만 나오는 class는 개별 위젯이라 있다 없다 하고,
 * id는 본래 페이지에 하나뿐이라 생성된 값·광고 슬롯이 그대로 들어온다 — 그래서 class는
 * {@link SKELETON_MIN_OCCURRENCES}회 이상 나온 것만, id는 이름이 안정적인 것만 담는다.
 *
 * 본문 텍스트는 기사마다 다르지만 골격은 같은 템플릿을 쓰는 페이지끼리 같다.
 */
export function toStructureTokens(html: string): readonly string[] {
  const classCounts = new Map<string, number>();
  const ids = new Set<string>();

  for (const match of html.matchAll(TAG_WITH_ATTRS)) {
    const tag = (match[1] ?? '').toLowerCase();
    if (!CONTAINER_TAGS.has(tag)) {
      continue;
    }

    const attrs = match[2] ?? '';

    const id = ID_ATTR.exec(attrs)?.[1]?.trim().toLowerCase();
    if (id !== undefined && id.length > 0 && isStableName(id)) {
      ids.add(`${tag}#${id}`);
    }

    const classNames = CLASS_ATTR.exec(attrs)?.[1] ?? '';
    for (const raw of classNames.split(/\s+/u)) {
      const className = raw.toLowerCase();
      if (className.length === 0 || !isStableName(className)) {
        continue;
      }
      const token = `${tag}.${className}`;
      classCounts.set(token, (classCounts.get(token) ?? 0) + 1);
    }
  }

  const skeleton = [...classCounts]
    .filter(([, count]) => count >= SKELETON_MIN_OCCURRENCES)
    .map(([token]) => token);

  return [...new Set([...skeleton, ...ids])].sort();
}

/**
 * 골격 토큰을 시그니처 문자열로 접는다.
 *
 * ⚠️ **이 값은 계획을 찾는 빠른 경로(정확 일치)일 뿐이다.** 토큰 하나만 달라도 값이 통째로
 * 바뀌므로 이것만으로는 재사용을 보장하지 못한다 — 어긋났을 때를 {@link structureSimilarity}
 * 기반 근사 조회가 받는다.
 */
export function toStructureSignature(html: string): string {
  return toStructureTokens(html).slice(0, SIGNATURE_LIMIT).join('|');
}

/**
 * 계획의 골격이 이 페이지에 **얼마나 남아 있는가**(포함도). 1이면 통째로 들어 있다.
 *
 * 🔴 **대칭 유사도(Jaccard)를 쓰면 안 된다.** 물어야 할 것은 "두 페이지가 같은가"가 아니라
 * **"저장한 계획의 골격이 지금 이 페이지에 아직 있는가"** 다 — 페이지가 더 커진 것은 계획이
 * 못 도는 이유가 아니다.
 *
 * 실측이 정확히 그 차이에서 갈렸다(2026-09-06, 코인마켓): 크롤러는 **오토스크롤이 끝난 뒤의
 * DOM**이라 코퍼스 스냅샷보다 토큰이 32개 많다. 계획 토큰 131개 중 129개가 그대로 있는데도
 * Jaccard는 **0.791**로 임계 아래였고, 포함도로 보면 **0.985**다.
 */
export function structureCoverage(planTokens: readonly string[], pageTokens: readonly string[]): number {
  if (planTokens.length === 0) {
    return 0;
  }

  const page = new Set(pageTokens);
  let shared = 0;
  for (const token of new Set(planTokens)) {
    if (page.has(token)) {
      shared += 1;
    }
  }

  return shared / new Set(planTokens).size;
}

/**
 * 스냅샷에서 페이지 지문을 만든다.
 *
 * 🔴 **계획은 URL이 아니라 이 지문에 붙는다.** 지문이 어긋나면 그 자리에서 재분석하고,
 * 맞으면 저장된 계획을 재사용한다 — 재사용이 정상 경로이며 재사용률이 낮으면 그 자체가
 * 결함이다.
 *
 * 최종 URL을 쓰는 이유: 리다이렉트로 대기열에 떨어졌다면 그것은 **다른 구조의 페이지**이고
 * 원래 페이지의 계획이 붙어서는 안 된다.
 */
export function toFingerprint(snapshot: PageSnapshot): string {
  const url = new URL(snapshot.finalUrl);
  const structure = toStructureSignature(snapshot.html);
  const digest = createHash('sha256').update(structure).digest('hex').slice(0, 12);

  return `${url.hostname}${toPathTemplate(url.pathname)}@${digest}`;
}

/**
 * 감시용 키. 지문에서 **구조 해시를 뺀 것**이다.
 *
 * 🔴 **관측을 지문에 붙이면 열화를 절대 못 잡는다.** 사이트가 개편되면 구조 해시가 바뀌어
 * 지문이 달라지고, 그러면 "평소 이랬다"는 기록이 붙지 않아 **본문이 22블록에서 1블록으로
 * 무너져도 조용히 통과한다**(2026-09-05 실측). 그것이 정확히 자기 검증이 잡아야 할 사고다.
 *
 * 두 키의 역할이 다르다.
 *
 * - **계획 키(지문)** — 구조가 바뀌면 계획을 다시 만들어야 하므로 구조 해시를 **포함한다**
 * - **관측 키** — 구조가 바뀌어도 같은 대상이어야 "바뀌었다"를 알 수 있으므로 **제외한다**
 */
export function toObservationKey(snapshot: PageSnapshot): string {
  const url = new URL(snapshot.finalUrl);
  return `${url.hostname}${toPathTemplate(url.pathname)}`;
}
