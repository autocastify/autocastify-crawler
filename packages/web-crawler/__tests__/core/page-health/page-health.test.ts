/**
 * @author Seok Kyun. Choi.
 * @since 2026-11-07
 */
import { describe, expect, it, jest } from '@jest/globals';
import { checkPageHealth } from '../../../src/core/page-health/page-health.js';
import type { CrawlerBrowser } from '../../../src/core/browser-port.js';

type Handlers = Record<string, (arg: never) => void>;

function createFakeBrowser(emit: (handlers: Handlers) => void, finalUrl = 'https://example.com/'): CrawlerBrowser {
  const handlers: Handlers = {};
  const page = {
    setViewport: async () => {},
    setUserAgent: async () => {},
    setExtraHTTPHeaders: async () => {},
    setDefaultNavigationTimeout: () => {},
    setDefaultTimeout: () => {},
    setRequestGuard: async () => {},
    onPageError: (h: Handlers[string]) => (handlers.pageerror = h),
    onConsole: (h: Handlers[string]) => (handlers.console = h),
    onResponse: (h: Handlers[string]) => (handlers.response = h),
    setCacheEnabled: async () => {},
    onRequestFailed: (h: Handlers[string]) => (handlers.failed = h),
    goto: jest.fn(async () => emit(handlers)),
    url: () => finalUrl,
    lastResponseStatus: () => 200,
    evaluate: async () => [{ src: 'https://example.com/bad.png', reason: 'naturalWidth 0' }],
    close: async () => {},
  };
  return { newPage: async () => page, close: async () => {} } as unknown as CrawlerBrowser;
}

describe('checkPageHealth', () => {
  it('페이지 예외·콘솔 error·실패 요청·HTTP 4xx를 모으고 정상 응답·콘솔 log는 무시한다', async () => {
    const browser = createFakeBrowser((h) => {
      const err = new Error('boom');
      err.stack = 'Error: boom\n    at app.js:1:1\n    at other.js:2:2';
      h.pageerror!(err as never);
      h.console!({ type: () => 'error', text: () => 'bad' } as never);
      h.console!({ type: () => 'log', text: () => 'ok' } as never);
      h.response!({ url: () => 'https://example.com/a.png', status: () => 404, isNavigation: () => false, isMainFrame: () => false, resourceType: () => 'image' } as never);
      h.response!({ url: () => 'https://example.com/b.css', status: () => 200, isNavigation: () => false, isMainFrame: () => false, resourceType: () => 'stylesheet' } as never);
      h.failed!({ url: () => 'https://beacon/x', resourceType: () => 'fetch', failureText: () => 'net::ERR_ABORTED' } as never);
      h.failed!({ url: () => 'https://cdn.x/y.js', resourceType: () => 'script', failureText: () => 'net::ERR_NAME_NOT_RESOLVED' } as never);
    });

    const result = await checkPageHealth(browser, 'https://example.com/');

    expect(result).toMatchObject({ url: 'https://example.com/', finalUrl: 'https://example.com/', status: 200 });
    expect(result.pageErrors).toEqual(['boom — at app.js:1:1']);
    expect(result.consoleErrors).toEqual(['bad']);
    expect(result.failedRequests).toEqual([
      { url: 'https://example.com/a.png', resourceType: 'image', reason: 'HTTP 404' },
      { url: 'https://cdn.x/y.js', resourceType: 'script', reason: 'net::ERR_NAME_NOT_RESOLVED' },
    ]);
    expect(result.brokenImages).toEqual([{ src: 'https://example.com/bad.png', reason: 'naturalWidth 0' }]);
    expect(typeof result.durationMs).toBe('number');
  });

  it('오류가 없으면 빈 목록이다', async () => {
    const result = await checkPageHealth(createFakeBrowser(() => {}), 'https://example.com/');
    expect(result).toMatchObject({ pageErrors: [], consoleErrors: [], failedRequests: [] });
  });
});
