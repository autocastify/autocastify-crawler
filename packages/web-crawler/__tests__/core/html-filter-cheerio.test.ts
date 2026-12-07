/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { beforeEach, describe, expect, test } from '@jest/globals';
import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';


interface FilteredElement {
  tagName: string;
  textContent: string;
  textLength: number;
  attributes: Record<string, string>;
}

export class TextLengthFilter {
  private targetTags: string[];
  private minLength: number;

  constructor(targetTags: string[] = ['div', 'p', 'article', 'section'], minLength: number = 150) {
    this.targetTags = targetTags;
    this.minLength = minLength;
  }

  filterByTextLength(html: string): FilteredElement[] {
    const $ = cheerio.load(html);

    // 스크립트 태그 완전 제거
    $('script').remove();

    const results: FilteredElement[] = [];

    this.targetTags.forEach((tag) => {
      $(tag).each((_, element) => {
        const $el = $(element);

        // 스크립트 태그가 포함된 요소 건너뛰기
        if ($el.find('script').length > 0 || $el.is('script')) {
          return;
        }

        const textContent = $el.text().replace(/\s+/g, ' ').trim();

        if (textContent.length >= this.minLength) {
          const attributes: Record<string, string> = {};
          if (element.type === 'tag' && (element as Element).attribs) {
            Object.entries((element as Element).attribs).forEach(([key, value]) => {
              attributes[key] = String(value);
            });
          }

          results.push({
            tagName: tag,
            textContent,
            textLength: textContent.length,
            attributes,
          });
        }
      });
    });

    return results;
  }

  sortByLength(elements: FilteredElement[], descending: boolean = true): FilteredElement[] {
    return elements.sort((a, b) => (descending ? b.textLength - a.textLength : a.textLength - b.textLength));
  }

  filterByRange(elements: FilteredElement[], minLength: number, maxLength?: number): FilteredElement[] {
    return elements.filter((el) => {
      if (maxLength) {
        return el.textLength >= minLength && el.textLength <= maxLength;
      }
      return el.textLength >= minLength;
    });
  }
}


describe('TextLengthFilter', () => {
  let filter: TextLengthFilter;

  beforeEach(() => {
    filter = new TextLengthFilter(['div', 'p', 'article', 'section'], 150);
  });

  describe('filterByTextLength', () => {
    test('150자 이상의 텍스트를 포함한 요소만 필터링', () => {
      const long = '가'.repeat(160);
      const html = `<html><body><div><p>짧은 글</p></div><div id="long"><p>${long}</p></div></body></html>`;
      const results = filter.filterByTextLength(html);

      expect(results.length).toBeGreaterThan(0);
      expect(results.every((result) => result.textLength >= 150)).toBe(true);
    });
  });
});
