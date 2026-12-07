/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
import { describe, expect, it, jest } from '@jest/globals';
import type { StructuredLanguageModelClient } from '../../../src/ai/structured-model-client.js';
import type { CrawlerBrowser, CrawlerPage } from '../../../src/core/browser-port.js';
import { ArticleProfileDiscoveryService } from '../../../src/core/article-profile/article-profile-discovery.js';

function browserFixture(finalUrl: string, canonicalUrl: string | null = null): CrawlerBrowser {
  const page = {
    close: jest.fn(async () => undefined),
    content: jest.fn(async () => '<html><body><main><article><h1>title</h1></article></main></body></html>'),
    evaluate: jest.fn(async () => canonicalUrl),
    goto: jest.fn(async () => undefined),
    setRequestGuard: jest.fn(async () => undefined),
    url: jest.fn(() => finalUrl),
  } as unknown as CrawlerPage;
  return { newPage: jest.fn(async () => page), close: jest.fn(async () => undefined) };
}

function service(): ArticleProfileDiscoveryService {
  const aiClient = {} as StructuredLanguageModelClient;
  return new ArticleProfileDiscoveryService({ aiClient });
}

describe('ArticleProfileDiscoveryService URL security', () => {
  it('공개 URL에서 사설 IP로 이동한 redirect를 차단한다', async () => {
    const browser = browserFixture('http://127.0.0.1/internal');
    await expect(service().resolveFinalUrl(browser, 'https://8.8.8.8/news/1')).rejects.toThrow(
      'Private network URLs are not allowed',
    );
  });

  it('최종 URL과 hostname이 다른 canonical 후보를 무시한다', async () => {
    const browser = browserFixture('https://8.8.8.8/news/1', 'https://1.1.1.1/copied/1');
    await expect(service().resolveFinalUrl(browser, 'https://8.8.8.8/news/1')).resolves.toEqual({
      finalUrl: 'https://8.8.8.8/news/1', canonicalUrl: null, structureFingerprint: expect.stringMatching(/^[0-9a-f]{16}$/),
    });
  });
});
