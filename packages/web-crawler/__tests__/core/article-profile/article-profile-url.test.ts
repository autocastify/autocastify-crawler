/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
import { describe, expect, it } from '@jest/globals';
import {
  classifyArticleVariant,
  normalizeArticleHostname,
  normalizeArticleUrl,
} from '../../../src/core/article-profile/article-profile-url.js';

describe('article profile URL', () => {
  it('기본 포트, fragment와 추적 query를 제거하고 query를 정렬한다', () => {
    expect(normalizeArticleUrl('https://WWW.Example.com:443/news/1?utm_source=portal&b=2&a=1#body')).toBe(
      'https://www.example.com/news/1?a=1&b=2',
    );
  });

  it('표현용 subdomain을 기본 hostname으로 정규화한다', () => {
    expect(normalizeArticleHostname('WWW.Example.com.')).toBe('example.com');
    expect(normalizeArticleHostname('m.example.com')).toBe('example.com');
    expect(normalizeArticleHostname('amp.example.com')).toBe('example.com');
  });

  it.each([
    ['https://example.com/news/1', 'DEFAULT'],
    ['https://amp.example.com/news/1', 'AMP'],
    ['https://example.com/news/1/amp', 'AMP'],
    ['https://example.com/news/1?output=amp', 'AMP'],
    ['https://m.example.com/news/1', 'MOBILE'],
    ['https://example.com/mobile/news/1', 'MOBILE'],
  ] as const)('%s를 %s variant로 분류한다', (url, expected) => {
    expect(classifyArticleVariant(url)).toBe(expected);
  });
});
