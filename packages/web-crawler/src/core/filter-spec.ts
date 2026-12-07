/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import type { FilterSpec } from '../types/filter.type.js';

/**
 * 필터가 보는 노드 하나.
 *
 * 🔴 **cheerio 객체가 아니라 문자열이다.** 같은 판정을 설정 방식(`CheerioFilter`)과 엔진
 * 방식이 함께 써야 하는데, 두 곳이 각자 구현하면 **같은 설정이 방식에 따라 다른 행을
 * 남긴다** — 비교 실측에서 그 차이가 엔진 성능 차이로 잘못 읽힌다.
 */
export interface FilterTarget {
  /** 요소 자신을 포함한 HTML. `CONTAINS`·`REGEX`가 이것을 본다. */
  readonly outerHtml: string;
  /** 요소 안쪽 HTML. `EQUALS`·`STARTS_WITH`·`IS_EMPTY`가 이것을 본다. */
  readonly innerHtml: string;
}

/**
 * 필터 하나를 판정한다.
 *
 * ⚠️ **어느 것이 outer를 보고 어느 것이 inner를 보는지는 기존 동작 그대로다.** 통일하는
 * 편이 깔끔하지만 운영 설정 2건이 지금 동작에 맞춰 작성돼 있어, 옮기는 김에 바꾸면 **이관과
 * 동작 변경이 한 커밋에 섞여** 무엇 때문에 결과가 달라졌는지 갈리지 않는다.
 */
function matches(target: FilterTarget, filter: FilterSpec): boolean {
  switch (filter.type) {
    case 'CONTAINS':
      return target.outerHtml.includes(filter.text);
    case 'NOT_CONTAINS':
      return !target.outerHtml.includes(filter.text);
    case 'EQUALS':
      return target.innerHtml === filter.text;
    case 'NOT_EQUALS':
      return target.innerHtml !== filter.text;
    case 'STARTS_WITH':
      return target.innerHtml.startsWith(filter.text);
    case 'NOT_STARTS_WITH':
      return !target.innerHtml.startsWith(filter.text);
    case 'ENDS_WITH':
      return target.innerHtml.endsWith(filter.text);
    case 'NOT_ENDS_WITH':
      return !target.innerHtml.endsWith(filter.text);
    case 'REGEX':
      return matchRegex(filter.pattern, target.outerHtml) === true;
    case 'NOT_REGEX': {
      const matched = matchRegex(filter.pattern, target.outerHtml);
      // 🔴 **잘못된 정규식은 부정형에서도 "안 맞음"이다.** `!undefined`로 뒤집으면 패턴 오타
      // 하나가 **모든 노드를 통과시켜** 필터가 없는 것처럼 동작한다 — 기존 동작 그대로 둔다.
      return matched === undefined ? false : !matched;
    }
    case 'IS_EMPTY':
      return target.innerHtml.trim() === '';
    case 'IS_NOT_EMPTY':
      return target.innerHtml.trim() !== '';
    default: {
      const unsupported: never = filter;
      throw new Error(`Unsupported filter type: ${String((unsupported as { type?: unknown }).type)}`);
    }
  }
}

/**
 * 정규식 판정. 패턴이 잘못됐으면 `undefined`다.
 *
 * 🔴 **"안 맞았다"와 "판정할 수 없다"를 갈라야 한다.** 뭉치면 부정형(`NOT_REGEX`)에서
 * 뒤집혀 **오타 하나가 필터를 무력화한다.**
 */
function matchRegex(pattern: string, html: string): boolean | undefined {
  try {
    return new RegExp(pattern).test(html);
  } catch (error) {
    console.error(`Invalid regex pattern: ${pattern}`, error);
    return undefined;
  }
}

/**
 * 이 노드를 수집 대상으로 남길지 판정한다. 필터가 없으면 전부 남긴다.
 *
 * ⚠️ **조건들은 OR다**(하나라도 맞으면 남긴다). 처음에는 AND였다가 바뀐 동작이라 그대로 둔다.
 */
export function matchesFilterSpecs(target: FilterTarget, filters?: readonly FilterSpec[]): boolean {
  if (filters === undefined || filters.length === 0) {
    return true;
  }

  return filters.some((filter) => matches(target, filter));
}
