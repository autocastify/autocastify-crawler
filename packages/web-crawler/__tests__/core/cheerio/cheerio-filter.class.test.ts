/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
// cheerio-filter.class.test.ts

import * as cheerio from 'cheerio';
import { CheerioFilter } from '../../../src/core/cheerio/cheerio-filter.class.js';
import type {
  ContainsFilter,
  EndsWithFilter,
  EqualsFilter,
  FilterSpec,
  IsEmptyFilter,
  IsNotEmptyFilter,
  NotContainsFilter,
  NotEndsWithFilter,
  NotEqualsFilter,
  NotRegexFilter,
  NotStartsWithFilter,
  RegexFilter,
  StartsWithFilter
} from '../../../src/index.js';

describe('CheerioFilter', () => {
  let filter: CheerioFilter;
  let $: cheerio.CheerioAPI;

  beforeEach(() => {
    filter = new CheerioFilter();
  });

  describe('필터 없이 사용', () => {
    it('필터가 없으면 모든 엘리먼트를 반환해야 함', () => {
      const html = `
        <div class="item">Item 1</div>
        <div class="item">Item 2</div>
        <div class="item">Item 3</div>
      `;
      $ = cheerio.load(html);

      const results = filter.process($, '.item');

      expect(results).toHaveLength(3);
    });

    it('빈 필터 배열이면 모든 엘리먼트를 반환해야 함', () => {
      const html = `
        <div class="item">Item 1</div>
        <div class="item">Item 2</div>
      `;
      $ = cheerio.load(html);

      const results = filter.process($, '.item', []);

      expect(results).toHaveLength(2);
    });

    it('셀렉터와 일치하는 엘리먼트가 없으면 빈 배열을 반환해야 함', () => {
      const html = `<div class="other">Other</div>`;
      $ = cheerio.load(html);

      const results = filter.process($, '.item');

      expect(results).toHaveLength(0);
    });
  });

  describe('ContainsFilter', () => {
    it('특정 텍스트를 포함한 엘리먼트만 반환해야 함', () => {
      const html = `
        <div class="calendar-item"><span>휴일</span>설날</div>
        <div class="calendar-item"><span>평일</span>월요일</div>
        <div class="calendar-item"><span>휴일</span>추석</div>
      `;
      $ = cheerio.load(html);

      const containsFilter: ContainsFilter = {
        type: 'CONTAINS',
        text: '<span>휴일</span>',
      };

      const results = filter.process($, '.calendar-item', [containsFilter]);

      expect(results).toHaveLength(2);
      expect(results[0].html()).toContain('<span>휴일</span>설날');
      expect(results[1].html()).toContain('<span>휴일</span>추석');
    });

    it('일치하는 엘리먼트가 없으면 빈 배열을 반환해야 함', () => {
      const html = `
        <div class="item">Item 1</div>
        <div class="item">Item 2</div>
      `;
      $ = cheerio.load(html);

      const containsFilter: ContainsFilter = {
        type: 'CONTAINS',
        text: '<span>휴일</span>',
      };

      const results = filter.process($, '.item', [containsFilter]);

      expect(results).toHaveLength(0);
    });

    it('대소문자를 구분해야 함', () => {
      const html = `
        <div class="item">Holiday</div>
        <div class="item">holiday</div>
      `;
      $ = cheerio.load(html);

      const containsFilter: ContainsFilter = {
        type: 'CONTAINS',
        text: 'Holiday',
      };

      const results = filter.process($, '.item', [containsFilter]);

      expect(results).toHaveLength(1);
      expect(results[0].html()).toBe('Holiday');
    });
  });

  describe('NotContainsFilter', () => {
    it('특정 HTML을 포함하지 않은 엘리먼트만 반환해야 함', () => {
      const html = `
        <div class="item"><span class="badge">NEW</span>Product A</div>
        <div class="item">Product B</div>
        <div class="item"><span class="badge">NEW</span>Product C</div>
      `;
      $ = cheerio.load(html);

      const notContainsFilter: NotContainsFilter = {
        type: 'NOT_CONTAINS',
        text: '<span class="badge">NEW</span>',
      };

      const results = filter.process($, '.item', [notContainsFilter]);

      expect(results).toHaveLength(1);
      expect(results[0].html()).toBe('Product B');
    });

    it('data 속성을 포함하지 않은 엘리먼트만 반환', () => {
      const html = `
        <div class="product" data-featured="true">Product A</div>
        <div class="product">Product B</div>
        <div class="product" data-featured="true">Product C</div>
      `;
      $ = cheerio.load(html);

      const notContainsFilter: NotContainsFilter = {
        type: 'NOT_CONTAINS',
        text: 'data-featured="true"',
      };

      const results = filter.process($, '.product', [notContainsFilter]);

      expect(results).toHaveLength(1);
      expect(results[0].html()).toBe('Product B');
    });
  });

  describe('EqualsFilter', () => {
    it('정확히 일치하는 HTML만 반환해야 함', () => {
      const html = `
        <div class="status">Active</div>
        <div class="status">Inactive</div>
        <div class="status">Active</div>
      `;
      $ = cheerio.load(html);

      const equalsFilter: EqualsFilter = {
        type: 'EQUALS',
        text: 'Active',
      };

      const results = filter.process($, '.status', [equalsFilter]);

      expect(results).toHaveLength(2);
      results.forEach(result => {
        expect(result.html()).toBe('Active');
      });
    });

    it('부분 일치는 제외해야 함', () => {
      const html = `
        <div class="item">Test</div>
        <div class="item">Test 123</div>
        <div class="item">123 Test</div>
      `;
      $ = cheerio.load(html);

      const equalsFilter: EqualsFilter = {
        type: 'EQUALS',
        text: 'Test',
      };

      const results = filter.process($, '.item', [equalsFilter]);

      expect(results).toHaveLength(1);
      expect(results[0].html()).toBe('Test');
    });
  });

  describe('NotEqualsFilter', () => {
    it('정확히 일치하지 않는 HTML만 반환해야 함', () => {
      const html = `
        <div class="status">Active</div>
        <div class="status">Pending</div>
        <div class="status">Active</div>
      `;
      $ = cheerio.load(html);

      const notEqualsFilter: NotEqualsFilter = {
        type: 'NOT_EQUALS',
        text: 'Active',
      };

      const results = filter.process($, '.status', [notEqualsFilter]);

      expect(results).toHaveLength(1);
      expect(results[0].html()).toBe('Pending');
    });
  });

  describe('StartsWithFilter', () => {
    it('특정 HTML로 시작하는 엘리먼트만 반환해야 함', () => {
      const html = `
        <div class="item"><span>NEW</span> Product 1</div>
        <div class="item">Product 2</div>
        <div class="item"><span>NEW</span> Product 3</div>
      `;
      $ = cheerio.load(html);

      const startsWithFilter: StartsWithFilter = {
        type: 'STARTS_WITH',
        text: '<span>NEW</span>',
      };

      const results = filter.process($, '.item', [startsWithFilter]);

      expect(results).toHaveLength(2);
      expect(results[0].html()).toContain('Product 1');
      expect(results[1].html()).toContain('Product 3');
    });

    it('공백을 포함한 시작 패턴도 확인해야 함', () => {
      const html = `
        <div class="code">  import React</div>
        <div class="code">export default</div>
        <div class="code">  import Vue</div>
      `;
      $ = cheerio.load(html);

      const startsWithFilter: StartsWithFilter = {
        type: 'STARTS_WITH',
        text: '  import',
      };

      const results = filter.process($, '.code', [startsWithFilter]);

      expect(results).toHaveLength(2);
    });
  });

  describe('NotStartsWithFilter', () => {
    it('특정 HTML로 시작하지 않는 엘리먼트만 반환해야 함', () => {
      const html = `
        <div class="item"><span>NEW</span> Product 1</div>
        <div class="item">Product 2</div>
        <div class="item"><span>NEW</span> Product 3</div>
      `;
      $ = cheerio.load(html);

      const notStartsWithFilter: NotStartsWithFilter = {
        type: 'NOT_STARTS_WITH',
        text: '<span>NEW</span>',
      };

      const results = filter.process($, '.item', [notStartsWithFilter]);

      expect(results).toHaveLength(1);
      expect(results[0].html()).toBe('Product 2');
    });
  });

  describe('EndsWithFilter', () => {
    it('특정 HTML로 끝나는 엘리먼트만 반환해야 함', () => {
      const html = `
        <div class="file">document<span class="ext">.pdf</span></div>
        <div class="file">image<span class="ext">.png</span></div>
        <div class="file">report<span class="ext">.pdf</span></div>
      `;
      $ = cheerio.load(html);

      const endsWithFilter: EndsWithFilter = {
        type: 'ENDS_WITH',
        text: '<span class="ext">.pdf</span>',
      };

      const results = filter.process($, '.file', [endsWithFilter]);

      expect(results).toHaveLength(2);
      expect(results[0].html()).toContain('document');
      expect(results[1].html()).toContain('report');
    });
  });

  describe('NotEndsWithFilter', () => {
    it('특정 HTML로 끝나지 않는 엘리먼트만 반환해야 함', () => {
      const html = `
        <div class="file">document<span class="ext">.pdf</span></div>
        <div class="file">image<span class="ext">.png</span></div>
        <div class="file">report<span class="ext">.pdf</span></div>
      `;
      $ = cheerio.load(html);

      const notEndsWithFilter: NotEndsWithFilter = {
        type: 'NOT_ENDS_WITH',
        text: '<span class="ext">.pdf</span>',
      };

      const results = filter.process($, '.file', [notEndsWithFilter]);

      expect(results).toHaveLength(1);
      expect(results[0].html()).toContain('image');
    });
  });

  describe('RegexFilter', () => {
    it('정규식 패턴과 일치하는 HTML만 반환해야 함', () => {
      const html = `
        <div class="price">$19.99</div>
        <div class="price">$100.00</div>
        <div class="price">Free</div>
        <div class="price">$5.50</div>
      `;
      $ = cheerio.load(html);

      const regexFilter: RegexFilter = {
        type: 'REGEX',
        pattern: '\\$\\d+\\.\\d{2}',
      };

      const results = filter.process($, '.price', [regexFilter]);

      expect(results).toHaveLength(3);
      expect(results[0].html()).toBe('$19.99');
      expect(results[1].html()).toBe('$100.00');
      expect(results[2].html()).toBe('$5.50');
    });

    it('HTML 태그 패턴을 검증해야 함', () => {
      const html = `
        <div class="item"><span class="badge">NEW</span>Product 1</div>
        <div class="item">Product 2</div>
        <div class="item"><span class="badge">SALE</span>Product 3</div>
      `;
      $ = cheerio.load(html);

      const regexFilter: RegexFilter = {
        type: 'REGEX',
        pattern: '<span class="badge">[A-Z]+</span>',
      };

      const results = filter.process($, '.item', [regexFilter]);

      expect(results).toHaveLength(2);
    });

    it('data 속성 패턴을 검증해야 함', () => {
      const html = `
        <div class="product" data-price="1000">Product A</div>
        <div class="product" data-price="abc">Product B</div>
        <div class="product" data-price="2500">Product C</div>
      `;
      $ = cheerio.load(html);

      const regexFilter: RegexFilter = {
        type: 'REGEX',
        pattern: 'data-price="\\d+"',
      };

      const results = filter.process($, '.product', [regexFilter]);

      expect(results).toHaveLength(2);
      expect(results[0].html()).toContain('Product A');
      expect(results[1].html()).toContain('Product C');
    });

    it('잘못된 정규식이면 빈 배열을 반환해야 함', () => {
      const html = `<div class="item">Test</div>`;
      $ = cheerio.load(html);

      const regexFilter: RegexFilter = {
        type: 'REGEX',
        pattern: '[invalid(regex',
      };

      const results = filter.process($, '.item', [regexFilter]);

      expect(results).toHaveLength(0);
    });
  });

  describe('NotRegexFilter', () => {
    it('정규식 패턴과 일치하지 않는 HTML만 반환해야 함', () => {
      const html = `
        <div class="price">$19.99</div>
        <div class="price">$100.00</div>
        <div class="price">Free</div>
        <div class="price">$5.50</div>
      `;
      $ = cheerio.load(html);

      const notRegexFilter: NotRegexFilter = {
        type: 'NOT_REGEX',
        pattern: '\\$\\d+\\.\\d{2}',
      };

      const results = filter.process($, '.price', [notRegexFilter]);

      expect(results).toHaveLength(1);
      expect(results[0].html()).toBe('Free');
    });

    it('잘못된 정규식이면 빈 배열을 반환해야 함', () => {
      const html = `<div class="item">Test</div>`;
      $ = cheerio.load(html);

      const notRegexFilter: NotRegexFilter = {
        type: 'NOT_REGEX',
        pattern: '[invalid(regex',
      };

      const results = filter.process($, '.item', [notRegexFilter]);

      expect(results).toHaveLength(0);
    });
  });

  describe('IsEmptyFilter', () => {
    it('비어있는 엘리먼트만 반환해야 함', () => {
      const html = `
        <div class="item"></div>
        <div class="item">Content</div>
        <div class="item">   </div>
        <div class="item">Text</div>
      `;
      $ = cheerio.load(html);

      const isEmptyFilter: IsEmptyFilter = {
        type: 'IS_EMPTY',
      };

      const results = filter.process($, '.item', [isEmptyFilter]);

      expect(results).toHaveLength(2);
    });

    it('공백만 있는 엘리먼트도 비어있는 것으로 처리해야 함', () => {
      const html = `
        <div class="item">   </div>
        <div class="item">

        </div>
      `;
      $ = cheerio.load(html);

      const isEmptyFilter: IsEmptyFilter = {
        type: 'IS_EMPTY',
      };

      const results = filter.process($, '.item', [isEmptyFilter]);

      expect(results).toHaveLength(2);
    });
  });

  describe('IsNotEmptyFilter', () => {
    it('비어있지 않은 엘리먼트만 반환해야 함', () => {
      const html = `
        <div class="item"></div>
        <div class="item">Content</div>
        <div class="item">   </div>
        <div class="item">Text</div>
      `;
      $ = cheerio.load(html);

      const isNotEmptyFilter: IsNotEmptyFilter = {
        type: 'IS_NOT_EMPTY',
      };

      const results = filter.process($, '.item', [isNotEmptyFilter]);

      expect(results).toHaveLength(2);
      expect(results[0].html()).toBe('Content');
      expect(results[1].html()).toBe('Text');
    });

    it('하나의 문자라도 있으면 비어있지 않은 것으로 처리해야 함', () => {
      const html = `
        <div class="item">a</div>
        <div class="item"></div>
        <div class="item">1</div>
      `;
      $ = cheerio.load(html);

      const isNotEmptyFilter: IsNotEmptyFilter = {
        type: 'IS_NOT_EMPTY',
      };

      const results = filter.process($, '.item', [isNotEmptyFilter]);

      expect(results).toHaveLength(2);
    });
  });

  describe('다중 필터 조건 (OR)', () => {
    it('조건 중 하나라도 만족하는 모든 엘리먼트를 반환해야 함', () => {
      const html = `
        <div class="calendar-item red-day" data-official="true"><span>휴일</span>설날</div>
        <div class="calendar-item" data-official="true"><span>휴일</span>토요일</div>
        <div class="calendar-item red-day"><span>휴일</span>대체공휴일</div>
        <div class="calendar-item red-day" data-official="true"><span>평일</span>월요일</div>
      `;
      $ = cheerio.load(html);

      const filters: FilterSpec[] = [
        { type: 'CONTAINS', text: '<span>휴일</span>' },
        { type: 'CONTAINS', text: 'data-official="true"' },
        { type: 'CONTAINS', text: 'red-day' },
      ];

      const results = filter.process($, '.calendar-item', filters);

      expect(results).toHaveLength(4);
    });

    it('서로 다른 타입의 필터 조건도 OR로 동작해야 함', () => {
      const html = `
        <div class="product"><span class="badge">NEW</span>Product 1</div>
        <div class="product" data-price="1000">Product 2</div>
        <div class="product">Product 3</div>
      `;
      $ = cheerio.load(html);

      const filters: FilterSpec[] = [
        { type: 'CONTAINS', text: '<span class="badge">NEW</span>' },
        { type: 'REGEX', pattern: 'data-price="\\d+"' },
      ];

      const results = filter.process($, '.product', filters);

      expect(results).toHaveLength(2);
      expect(results[0].html()).toContain('Product 1');
      expect(results[1].html()).toContain('Product 2');
    });
  });

  describe('HTML 속성 필터링', () => {
    it('data 속성을 포함한 엘리먼트만 필터링해야 함', () => {
      const html = `
        <div class="item" data-event="true">Event Item</div>
        <div class="item">Regular Item</div>
        <div class="item" data-event="false">Non-Event Item</div>
      `;
      $ = cheerio.load(html);

      const containsFilter: ContainsFilter = {
        type: 'CONTAINS',
        text: 'data-event="true"',
      };

      const results = filter.process($, '.item', [containsFilter]);

      expect(results).toHaveLength(1);
      expect(results[0].html()).toContain('Event Item');
    });

    it('class 속성 값으로 필터링해야 함', () => {
      const html = `
        <div class="item active">Active Item</div>
        <div class="item">Regular Item</div>
        <div class="item disabled">Disabled Item</div>
      `;
      $ = cheerio.load(html);

      const containsFilter: ContainsFilter = {
        type: 'CONTAINS',
        text: 'class="item active"',
      };

      const results = filter.process($, '.item', [containsFilter]);

      expect(results).toHaveLength(1);
      expect(results[0].html()).toContain('Active Item');
    });
  });

  describe('중첩된 HTML 구조', () => {
    it('중첩된 엘리먼트의 HTML도 필터링해야 함', () => {
      const html = `
        <div class="card">
          <div class="header">
            <span class="badge">NEW</span>
            <h3>Title 1</h3>
          </div>
        </div>
        <div class="card">
          <div class="header">
            <h3>Title 2</h3>
          </div>
        </div>
      `;
      $ = cheerio.load(html);

      const containsFilter: ContainsFilter = {
        type: 'CONTAINS',
        text: '<span class="badge">NEW</span>',
      };

      const results = filter.process($, '.card', [containsFilter]);

      expect(results).toHaveLength(1);
      expect(results[0].html()).toContain('Title 1');
    });
  });

  describe('에러 처리', () => {
    it('지원하지 않는 필터 타입이면 에러를 던져야 함', () => {
      const html = `<div class="item">Item</div>`;
      $ = cheerio.load(html);

      const invalidFilter = {
        type: 'INVALID_TYPE',
        value: 'test',
      } as unknown as FilterSpec;

      expect(() => {
        filter.process($, '.item', [invalidFilter]);
      }).toThrow('Unsupported filter type: INVALID_TYPE');
    });
  });

  describe('빈 HTML 처리', () => {
    it('빈 HTML 엘리먼트도 처리해야 함', () => {
      const html = `
        <div class="item"></div>
        <div class="item">Content</div>
      `;
      $ = cheerio.load(html);

      const results = filter.process($, '.item');

      expect(results).toHaveLength(2);
    });

    it('빈 HTML에서 필터링하면 빈 배열을 반환해야 함', () => {
      const html = '';
      $ = cheerio.load(html);

      const containsFilter: ContainsFilter = {
        type: 'CONTAINS',
        text: 'test',
      };

      const results = filter.process($, '.item', [containsFilter]);

      expect(results).toHaveLength(0);
    });
  });

  describe('outerHTML 기반 필터링', () => {
    it('outerHTML 전체를 기준으로 필터링해야 함', () => {
      const html = `
        <div class="item" id="item1">Content 1</div>
        <div class="item" id="item2">Content 2</div>
      `;
      $ = cheerio.load(html);

      const containsFilter: ContainsFilter = {
        type: 'CONTAINS',
        text: 'id="item1"',
      };

      const results = filter.process($, '.item', [containsFilter]);

      expect(results).toHaveLength(1);
      expect(results[0].html()).toContain('Content 1');
    });
  });
});
