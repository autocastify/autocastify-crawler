/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import type { FilterSpec } from '../../types/filter.type.js';
import { matchesFilterSpecs } from '../filter-spec.js';

// TODO: 선택자 필터? 엘리먼트 필터? (명확한 네이밍 필요) 추출에서 만 사용되는 게 아니라 선택자를 찾고 이것에 대한 필터? 나 컨디션을 처리할 수 있다.
/**
 * CheerioFilter 구현을 제공한다.
 *
 * 🔴 **판정 자체는 {@link matchesFilterSpecs}가 소유한다.** 엔진 방식도 같은 설정의
 * `filterSpecs`를 적용해야 하는데 두 곳이 각자 구현하면 **같은 설정이 방식에 따라 다른 행을
 * 남긴다** — 이 클래스는 cheerio 요소를 그 판정이 보는 문자열로 바꿔 주기만 한다.
 */
export class CheerioFilter {
  process($: cheerio.CheerioAPI, selector: string, filters?: FilterSpec[]): cheerio.Cheerio<Element>[] {
    const elements: cheerio.Cheerio<Element>[] = [];

    $(selector).each((_, element) => {
      const $element = $(element) as cheerio.Cheerio<Element>;

      if (matchesFilterSpecs({ outerHtml: $.html($element), innerHtml: $element.html() ?? '' }, filters)) {
        elements.push($element);
      }
    });

    return elements;
  }
}
