/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';

/**
 * 자동 생성 클래스로 보이는 것. 캡처마다 바뀌므로 selector에 넣으면 안 된다.
 *
 * 두 가지를 본다.
 * - 16진수 덩어리가 박힌 것 (`css-1a2b3c4d`)
 * - 🔴 **대소문자가 섞인 긴 토큰** (`hCxR_uNoqfEahHu_`) — CSS 모듈·번들러가 만드는 모양이다.
 *   앞의 규칙만으로는 이 예시가 걸리지 않았다(문서에는 걸린다고 적혀 있었다, 2026-09-05 확인).
 *   손으로 쓰는 클래스는 보통 전부 소문자라 이 규칙이 정상 클래스를 잡는 경우는 드물고,
 *   잡히더라도 태그+위치로 물러설 뿐 계획이 깨지지는 않는다.
 */
const HEX_BLOB_CLASS = /^[a-z0-9_-]*[0-9a-f]{6,}[a-z0-9_-]*$/iu;
const MIXED_CASE_CLASS = /^(?=.*[a-z])(?=.*[A-Z])[\w-]{10,}$/u;

function isGenerated(name: string): boolean {
  return HEX_BLOB_CLASS.test(name) || MIXED_CASE_CLASS.test(name);
}

/**
 * CSS selector에 그대로 쓸 수 있는 이름.
 *
 * 🔴 **Tailwind의 대괄호 클래스는 selector를 통째로 깨뜨린다.**
 * `text-[length:var(--x)]/[1.8]` 같은 이름을 `.` 뒤에 붙이면 `[`가 속성 선택자로 읽혀
 * *Attribute selector didn't terminate* 로 파싱이 실패한다 — 그러면 `resolvesTo`가 false가 되어
 * **계획 자체가 만들어지지 않고**, 매 실행이 분석 경로로 흐른다(2026-09-05 `holdout-sidae` 실측).
 * 이스케이프하지 않고 **버린다** — 그런 클래스는 표현용이라 식별에 쓸 값이 아니다.
 */
const CSS_IDENTIFIER = /^-?[_a-z][\w-]*$/iu;

/** selector가 무한정 길어지지 않게 자른다. */
const MAX_DEPTH = 6;

/** selector에 써도 안전한 클래스만 남긴다. 행 그룹 selector도 같은 기준을 쓴다. */
export function stableClasses($: CheerioAPI, element: Element): string[] {
  return String($(element).attr('class') ?? '')
    .split(/\s+/u)
    .filter((name) => CSS_IDENTIFIER.test(name) && !isGenerated(name))
    .slice(0, 2);
}

/**
 * 요소를 다시 찾을 수 있는 CSS selector를 만든다.
 *
 * 🔴 **난독화된 클래스는 넣지 않는다.** 네이버 검색의 `hCxR_uNoqfEahHu_` 같은 해시 클래스는
 * 캡처마다 바뀌어서, 그것으로 만든 계획은 다음 실행에 곧바로 깨진다 — 계획을 저장하는 의미가
 * 사라진다. id → 안정적인 클래스 → 태그+위치 순으로 물러선다.
 */
export function toSelectorPath($: CheerioAPI, element: Element): string {
  const parts: string[] = [];
  let current: Element | null = element;
  let depth = 0;

  while (current !== null && depth < MAX_DEPTH) {
    const id = $(current).attr('id');
    if (id !== undefined && CSS_IDENTIFIER.test(id) && !isGenerated(id)) {
      // id는 문서에 하나뿐이므로 여기서 끊는다.
      parts.unshift(`#${id}`);
      break;
    }

    const classes = stableClasses($, current);
    if (classes.length > 0) {
      parts.unshift(`${current.tagName}.${classes.join('.')}`);
    } else {
      // 형제 중 몇 번째인지로 특정한다 — 이름이 없을 때의 마지막 수단이다.
      const parent: Element | null = (current.parent as Element | null) ?? null;
      const index =
        parent === null
          ? 1
          : $(parent)
              .children(current.tagName)
              .toArray()
              .indexOf(current) + 1;
      parts.unshift(`${current.tagName}:nth-of-type(${index})`);
    }

    current = (current.parent as Element | null) ?? null;
    if (current !== null && current.tagName === undefined) {
      break;
    }
    depth += 1;
  }

  return parts.join(' > ');
}

/**
 * selector가 정말로 그 요소를 다시 찾아내는지 확인한다.
 *
 * 🔴 **검증 없이 계획에 넣으면 안 된다.** 실행 때 아무것도 못 찾는 계획은 조용히 빈 결과를
 * 내고, 그것이 이 도메인의 최대 실패 모드다.
 */
export function resolvesTo($: CheerioAPI, selector: string, element: Element): boolean {
  try {
    return $(selector).toArray().includes(element);
  } catch {
    // cheerio가 못 읽는 selector면 쓸 수 없다.
    return false;
  }
}
