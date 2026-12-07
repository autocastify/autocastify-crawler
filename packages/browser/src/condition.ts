/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
import type { ConditionSpec } from './macro.type.js';
import type { CrawlerPage } from './browser-port.js';

/** 페이지 상태 조건 평가 계약이다. */
export interface BrowserCondition {
  matches(page: CrawlerPage, condition?: ConditionSpec): Promise<boolean>;
}

function isAnyCondition(condition: ConditionSpec): condition is { any: ConditionSpec[] } {
  return 'any' in condition;
}

function isAllCondition(condition: ConditionSpec): condition is { all: ConditionSpec[] } {
  return 'all' in condition;
}

/** 브라우저 페이지에서 조건을 평가하는 기본 구현이다. */
export class DefaultBrowserCondition implements BrowserCondition {
  public async matches(page: CrawlerPage, condition?: ConditionSpec): Promise<boolean> {
    if (!condition) return true;
    if (isAnyCondition(condition)) {
      if (condition.any.length === 0) return false;
      const results = await Promise.all(condition.any.map((item) => this.matches(page, item)));
      return results.some(Boolean);
    }
    if (isAllCondition(condition)) {
      if (condition.all.length === 0) return false;
      const results = await Promise.all(condition.all.map((item) => this.matches(page, item)));
      return results.every(Boolean);
    }

    switch (condition.type) {
      case 'URL_MATCHES':
        return new RegExp(condition.pattern).test(page.url());
      case 'SELECTOR_EXISTS':
        return await page.evaluate((selector) => document.querySelector(selector) !== null, condition.selector);
      case 'SELECTOR_MISSING':
        return await page.evaluate((selector) => document.querySelector(selector) === null, condition.selector);
      case 'TEXT_CONTAINS':
        return await page.evaluate((text) => document.body?.innerText.includes(text) ?? false, condition.text);
      case 'HTTP_STATUS': {
        const status = page.lastResponseStatus();
        return status !== null && condition.statuses.includes(status);
      }
    }
  }
}
