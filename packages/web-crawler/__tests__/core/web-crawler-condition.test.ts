/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
import type { CrawlerPage } from '../../src/core/browser-port.js';
import { DefaultBrowserCondition } from '@autocast/browser';

describe('DefaultBrowserCondition', () => {
  const page = {
    url: jest.fn(() => 'https://example.com/login'),
    lastResponseStatus: jest.fn(() => 403),
    evaluate: jest.fn(async () => true),
  } as unknown as CrawlerPage;

  beforeEach(() => jest.clearAllMocks());

  it('URL과 HTTP 상태 조건을 ANY와 ALL로 조합한다', async () => {
    const condition = new DefaultBrowserCondition();

    await expect(
      condition.matches(page, {
        all: [
          { type: 'URL_MATCHES', pattern: '/login$' },
          { any: [{ type: 'HTTP_STATUS', statuses: [401, 403] }, { type: 'TEXT_CONTAINS', text: '로그인' }] },
        ],
      }),
    ).resolves.toBe(true);
  });

  it('빈 조건 조합은 일치하지 않는다', async () => {
    const condition = new DefaultBrowserCondition();
    await expect(condition.matches(page, { any: [] })).resolves.toBe(false);
    await expect(condition.matches(page, { all: [] })).resolves.toBe(false);
  });
});
