/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-18
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jest } from '@jest/globals';
import pLimit from 'p-limit';
import { WebCrawler } from '../../src/core/web-crawler.class.js';
import type { BrowserLauncher, CrawlerBrowser, CrawlerPage } from '../../src/core/browser-port.js';
import type { WebCrawlerConfig } from '../../src/types/web-crawler.type.js';
import { executeWebCrawler, resolveWebCrawlerExecutionConfig } from '../../src/web-crawler-runtime.js';

describe('executeWebCrawler', () => {
  const config: WebCrawlerConfig = {
    title: 'runtime test',
    url: 'https://example.com',
    browserOptions: { headless: true },
    collectionConfigs: [],
  };

  it('주입한 launcher로 실행하고 결과를 반환한 뒤 브라우저를 닫는다', async () => {
    const close = jest.fn(async () => undefined);
    const browser = { close } as unknown as CrawlerBrowser;
    const launch = jest.fn(async () => browser);
    const launcher = { launch } as BrowserLauncher;

    await expect(executeWebCrawler({ config, launcher })).resolves.toEqual([]);
    expect(launch).toHaveBeenCalledWith({ headless: true });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('실행 중 오류가 발생해도 브라우저를 닫는다', async () => {
    const close = jest.fn(async () => undefined);
    const browser = { close } as unknown as CrawlerBrowser;
    const launcher = { launch: jest.fn(async () => browser) } as BrowserLauncher;
    const invalidConfig = { ...config, collectionConfigs: [{}] } as unknown as WebCrawlerConfig;

    await expect(executeWebCrawler({ config: invalidConfig, launcher })).rejects.toThrow();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('호출 옵션이 저장 설정의 브라우저 옵션보다 우선한다', async () => {
    const browser = { close: jest.fn(async () => undefined) } as unknown as CrawlerBrowser;
    const launch = jest.fn(async () => browser);

    await executeWebCrawler({
      config,
      launcher: { launch },
      browserOptions: { headless: false, userDataDir: '/tmp/runtime-profile' },
    });

    expect(launch).toHaveBeenCalledWith({
      headless: false,
      userDataDir: '/tmp/runtime-profile',
    });
  });

  it('args를 URL 템플릿에 적용해 실제 실행 URL을 만든다', () => {
    const resolved = resolveWebCrawlerExecutionConfig({
      ...config,
      url: 'https://search.naver.com/search.naver?where=news&query=${query}',
      args: { query: '인공 지능' },
    });

    expect(resolved.url).toBe('https://search.naver.com/search.naver?where=news&query=%EC%9D%B8%EA%B3%B5%20%EC%A7%80%EB%8A%A5');
    expect(resolved.args).toEqual({ query: '인공 지능' });
  });
});

/**
 * 🔴 **추출기 선택은 기본값이 안 바뀌는 것이 전부다.** 운영 설정 23건이 이 경로를 쓰므로
 * "안 고르면 지금과 완전히 같다"가 코드로 고정돼야 한다.
 */
describe('executeWebCrawler — 추출 방식 선택', () => {
  // 🔴 계획 저장소를 빈 곳으로 고정한다. 개발자 로컬 코퍼스에 계획이 있으면 결과가 갈려
  // "계획이 없으면 fail-closed"를 확인하는 테스트가 기계마다 다르게 돈다.
  const originalCorpusDir = process.env.AUTOCAST_EXTRACT_CORPUS_DIR;
  beforeAll(() => {
    process.env.AUTOCAST_EXTRACT_CORPUS_DIR = join(tmpdir(), 'autocast-runtime-no-plans');
  });
  afterAll(() => {
    if (originalCorpusDir === undefined) delete process.env.AUTOCAST_EXTRACT_CORPUS_DIR;
    else process.env.AUTOCAST_EXTRACT_CORPUS_DIR = originalCorpusDir;
  });

  const html = '<!doctype html><html><head><title>목록</title></head><body><main id="list"><p>기사</p></main></body></html>';

  const fakePage = () =>
    ({
      click: jest.fn(async () => undefined),
      clickByText: jest.fn(async () => undefined),
      close: jest.fn(async () => undefined),
      content: jest.fn(async () => html),
      evaluate: jest.fn(),
      evaluateAll: jest.fn(),
      goto: jest.fn(async () => undefined),
      isClosed: jest.fn(() => false),
      lastResponseStatus: jest.fn(() => 200),
      onConsole: jest.fn(),
      onPageError: jest.fn(),
      onResponse: jest.fn(),
      press: jest.fn(async () => undefined),
      rawPage: () => ({}),
      setDefaultNavigationTimeout: jest.fn(),
      setDefaultTimeout: jest.fn(),
      setExtraHTTPHeaders: jest.fn(async () => undefined),
      setRequestGuard: jest.fn(async () => undefined),
      setUserAgent: jest.fn(async () => undefined),
      setViewport: jest.fn(async () => undefined),
      type: jest.fn(async () => undefined),
      url: jest.fn(() => 'https://news.test/list'),
      waitForSelector: jest.fn(async () => undefined),
    }) as unknown as CrawlerPage;

  const listConfig: WebCrawlerConfig = {
    title: 'extractor test',
    url: 'https://news.test/list',
    collectionConfigs: [
      {
        selector: '#list',
        contentType: 'CONTENT',
        dataName: '목록',
        dataKey: 'list',
        extractionSpecs: [{ selector: 'p', contentType: 'TEXT', dataName: '제목', dataType: 'STRING', dataKey: 'title' }],
      },
    ],
  } as unknown as WebCrawlerConfig;

  const launcherFor = (page: CrawlerPage): BrowserLauncher => ({
    launch: jest.fn(async () => ({ close: jest.fn(async () => undefined), newPage: jest.fn(async () => page) }) as unknown as CrawlerBrowser),
  });

  it('🔴 기본은 설정 방식이다 — 안 고르면 지금과 완전히 같게 돌고 관측도 안 나온다', async () => {
    const observations: unknown[] = [];

    const collections = await executeWebCrawler({
      config: listConfig,
      launcher: launcherFor(fakePage()),
      onExtraction: (observation) => observations.push(observation),
    });

    expect(collections[0]?.extractions).toEqual([[expect.objectContaining({ dataKey: 'title', dataValue: '기사' })]]);
    expect(observations).toEqual([]);
  });

  it('엔진 방식이면 저장된 계획으로 뽑고 판정을 관측으로 낸다', async () => {
    const observations: { failClosedReason?: string }[] = [];

    const collections = await executeWebCrawler({
      config: listConfig,
      launcher: launcherFor(fakePage()),
      extractor: 'engine',
      // 코퍼스가 없는 임시 경로라 계획이 없다 — fail-closed가 그대로 드러나는 것이 요점이다.
      onExtraction: (observation) => observations.push(observation),
    });

    expect(collections[0]?.extractions).toEqual([]);
    expect(observations).toHaveLength(1);
    expect(observations[0]?.failClosedReason).toBeDefined();
  });
  it('🔴 최상위 설정 주소에는 요청 가드를 걸지 않는다 — 켜면 로컬 fixture 설정이 죽는다', async () => {
    const page = fakePage();

    await executeWebCrawler({ config: listConfig, launcher: launcherFor(page) });

    expect((page.setRequestGuard as jest.Mock)).not.toHaveBeenCalled();
  });

  it('🔴 요청 가드를 넘기면 이동 전에 건다 — 리다이렉트는 그 뒤에 일어난다', async () => {
    const page = fakePage();
    const guard = jest.fn(async () => true);

    await new WebCrawler(
      { close: jest.fn(async () => undefined), newPage: jest.fn(async () => page) } as unknown as CrawlerBrowser,
      { ...listConfig, maxConcurrency: 1 } as never,
      pLimit(1),
      undefined,
      undefined,
      undefined,
      guard,
    ).process(listConfig.collectionConfigs![0] as never);

    expect(page.setRequestGuard as jest.Mock).toHaveBeenCalledTimes(1);
    // 가드는 페이지가 실제로 요청할 때마다 불린다 — 여기서는 위임된 판정만 확인한다.
    const delegated = (page.setRequestGuard as jest.Mock).mock.calls[0]![0] as (url: string) => Promise<boolean>;
    await expect(delegated('https://news.test/list')).resolves.toBe(true);
    expect(guard).toHaveBeenCalledWith('https://news.test/list');
  });

  it('🔴 가드가 막아 이동이 실패하면 드라이버 오류가 아니라 UNSAFE_REDIRECT로 알린다', async () => {
    const page = fakePage();
    // 실제 드라이버는 요청마다 가드를 부르고, 막히면 이동이 실패한다. 그 순서를 흉내낸다.
    let blocked = false;
    (page.setRequestGuard as jest.Mock).mockImplementation((async (check: (url: string, request?: { topLevel: boolean }) => Promise<boolean>) => {
      blocked = !(await check('http://169.254.169.254/latest/meta-data/', { topLevel: true }));
    }) as never);
    (page.goto as jest.Mock).mockImplementation(async () => {
      throw new Error(blocked ? 'net::ERR_BLOCKED_BY_CLIENT' : 'unexpected');
    });

    await expect(
      new WebCrawler(
        { close: jest.fn(async () => undefined), newPage: jest.fn(async () => page) } as unknown as CrawlerBrowser,
        { ...listConfig, maxConcurrency: 1 } as never,
        pLimit(1),
        undefined,
        undefined,
        undefined,
        async () => false,
      ).process(listConfig.collectionConfigs![0] as never),
    ).rejects.toMatchObject({ name: 'UNSAFE_REDIRECT' });
  });

  it('🔴 하위 요청 하나가 막혀도 이동 시간 초과는 시간 초과로 남는다 — UNSAFE_REDIRECT로 덮지 않는다', async () => {
    const page = fakePage();
    // 네이버 기사처럼 이미지·스크립트 같은 하위 요청 하나가 가드에 걸린 채 문서 이동이 시간 초과로 끝나는 순서를 흉내낸다.
    const guard = jest.fn(async (url: string) => !url.startsWith('data:'));
    let subrequestAllowed: boolean | undefined;
    (page.setRequestGuard as jest.Mock).mockImplementation((async (check: (url: string, request?: { topLevel: boolean }) => Promise<boolean>) => {
      await check('https://n.news.naver.com/mnews/article/001/0016467729', { topLevel: true });
      subrequestAllowed = await check('data:image/gif;base64,R0lGOD', { topLevel: false });
    }) as never);
    (page.goto as jest.Mock).mockImplementation(async () => {
      throw new Error('Navigation timeout of 30000 ms exceeded');
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      const outcome = new WebCrawler(
        { close: jest.fn(async () => undefined), newPage: jest.fn(async () => page) } as unknown as CrawlerBrowser,
        { ...listConfig, maxConcurrency: 1 } as never,
        pLimit(1),
        undefined,
        undefined,
        undefined,
        guard,
      ).process(listConfig.collectionConfigs![0] as never);

      await expect(outcome).rejects.toThrow('Navigation timeout of 30000 ms exceeded');
      await expect(outcome).rejects.not.toMatchObject({ name: 'UNSAFE_REDIRECT' });
      // 보안 장치는 그대로다 — 하위 요청은 여전히 막는다.
      expect(subrequestAllowed).toBe(false);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('data:image/gif;base64,R0lGOD'));
    } finally {
      warn.mockRestore();
    }
  });
});
