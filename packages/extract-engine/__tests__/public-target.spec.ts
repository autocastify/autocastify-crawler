/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-25
 */
import type { CrawlerBrowser, CrawlerPage } from '@autocast/browser';
import { capture } from '../src/capture/capture.js';
import { isPublicTarget } from '../src/capture/public-target.js';

const resolver = async (host: string): Promise<string[]> => (host === 'inside.example' ? ['10.0.0.5'] : ['93.184.216.34']);

describe('isPublicTarget — 요청 하나가 공개 주소로 가는가', () => {
  it.each([
    'http://localhost/',
    'http://app.localhost:3300/',
    'http://127.0.0.1:3350/',
    'http://10.1.2.3/',
    'http://192.168.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[fd00::1]/',
    'http://inside.example/',
    'ftp://example.com/',
  ])('막는다: %s', async (url) => {
    expect(await isPublicTarget(url, resolver)).toBe(false);
  });

  it.each(['https://example.com/', 'http://8.8.8.8/', 'data:text/html,hi', 'about:blank', 'blob:https://example.com/x'])('통과한다: %s', async (url) => {
    expect(await isPublicTarget(url, resolver)).toBe(true);
  });

  it('이름이 안 풀리면 닿을 곳이 없으므로 통과시킨다', async () => {
    expect(await isPublicTarget('https://nx.example/', async () => Promise.reject(new Error('ENOTFOUND')))).toBe(true);
  });
});

/** 가로채기가 걸리면 각 요청을 guard에 물어 거절되면 이동이 실패하는 가짜 페이지. */
function fakeBrowser(requests: readonly string[]): { browser: CrawlerBrowser; guardSet: () => boolean } {
  let guard: ((url: string) => Promise<boolean>) | undefined;
  const page = {
    setViewport: async () => undefined,
    setUserAgent: async () => undefined,
    setExtraHTTPHeaders: async () => undefined,
    setDefaultTimeout: () => undefined,
    setDefaultNavigationTimeout: () => undefined,
    onConsole: () => undefined,
    onPageError: () => undefined,
    onResponse: () => undefined,
    setRequestGuard: async (next: (url: string) => Promise<boolean>) => {
      guard = next;
    },
    goto: async () => {
      for (const url of requests) {
        if (guard && !(await guard(url))) throw new Error('net::ERR_BLOCKED_BY_CLIENT');
      }
    },
    evaluate: async () => undefined,
    evaluateAll: async () => undefined,
    url: () => requests[requests.length - 1] ?? '',
    lastResponseStatus: () => 200,
    content: async () => '<html></html>',
    close: async () => undefined,
    isClosed: () => false,
  } as unknown as CrawlerPage;
  return { browser: { newPage: async () => page, close: async () => undefined }, guardSet: () => guard !== undefined };
}

describe('capture — publicTargetsOnly', () => {
  const plan = { settleMs: 0, waitUntilNetworkIdle: false };

  it('켜면 공개 주소에서 사설 주소로 리다이렉트되는 이동이 막히고 이유에 호스트가 남는다', async () => {
    const { browser } = fakeBrowser(['https://public.example/', 'http://169.254.169.254/latest/meta-data/']);
    await expect(
      capture({ entryId: 'x', url: 'https://public.example/', browser, hostResolver: resolver, accessPlan: { ...plan, publicTargetsOnly: true } }),
    ).rejects.toThrow(/169\.254\.169\.254/);
  });

  it('켜면 사설 주소로 해석되는 이름의 요청도 막는다', async () => {
    const { browser } = fakeBrowser(['https://inside.example/']);
    await expect(
      capture({ entryId: 'x', url: 'https://inside.example/', browser, hostResolver: resolver, accessPlan: { ...plan, publicTargetsOnly: true } }),
    ).rejects.toThrow(/inside\.example/);
  });

  it('켜도 공개 주소만 오가면 그대로 캡처된다', async () => {
    const { browser } = fakeBrowser(['https://public.example/', 'https://public.example/next']);
    const snapshot = await capture({ entryId: 'x', url: 'https://public.example/', browser, hostResolver: resolver, accessPlan: { ...plan, publicTargetsOnly: true } });
    expect(snapshot.finalUrl).toBe('https://public.example/next');
  });

  it('끄면(기본) 가드를 걸지 않아 지금과 같다 — 로컬 픽스처를 열 수 있다', async () => {
    const fake = fakeBrowser(['http://127.0.0.1:9999/', 'http://10.0.0.1/']);
    const snapshot = await capture({ entryId: 'x', url: 'http://127.0.0.1:9999/', browser: fake.browser, accessPlan: plan });
    expect(fake.guardSet()).toBe(false);
    expect(snapshot.finalUrl).toBe('http://10.0.0.1/');
  });
});
