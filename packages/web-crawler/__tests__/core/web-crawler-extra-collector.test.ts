/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-16
 */
import { describe, expect, it, jest } from '@jest/globals';
import pLimit from 'p-limit';
import { UnsafeRedirectError } from '../../src/core/content-analysis/url-safety.js';
import { DefaultWebCrawlerExtraCollector } from '../../src/core/web-crawler-extra-collector.class.js';
import type {
  CollectionResult,
  CrawlerBrowser,
  ExtraExtractionProfileResolver,
  ExtractionResult,
  RequiredWebCrawlerConfig,
} from '../../src/index.js';

// 🔴 URL 안전 검사가 실제 DNS를 부르면 `.example`(예약 도메인)은 풀리지 않아 UNSAFE_URL로 막힌다 — 시험 호스트의 이름 풀이를 시험 안에서 고정한다.
// 가드는 그대로다: 사설·loopback 주소 리터럴은 풀이 없이 판정되고, 목은 시험 호스트가 아닌 이름에는 풀이 실패(ENOTFOUND)를 낸다.
jest.mock('node:dns/promises', () => {
  const mockLookup = async (hostname: string) => {
    if (hostname.endsWith('.example') || hostname.endsWith('example.com')) {
      return [{ address: '93.184.215.14', family: 4 }];
    }
    throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' });
  };
  return { lookup: mockLookup, default: { lookup: mockLookup } };
});

const browser = {} as CrawlerBrowser;
const baseSpec = { title: 'test', url: 'https://portal.example', maxConcurrency: 1 };

function link(discovery = true, index = 1): ExtractionResult {
  return {
    id: `link-${index}`,
    parentId: null,
    contentType: 'LINK',
    dataName: 'link',
    dataType: 'STRING',
    dataKey: 'link',
    dataValue: `https://news.example/article/${index}`,
    postProcessing: {
      targetId: `link-${index}`,
      ...(discovery ? { discovery: { enabled: true, profileType: 'NEWS_ARTICLE' as const } } : {}),
    },
  };
}

class FixtureExtraCollector extends DefaultWebCrawlerExtraCollector {
  protected override async crawlExtraPage(
    _browser: CrawlerBrowser,
    config: RequiredWebCrawlerConfig,
  ): Promise<CollectionResult[]> {
    if (config.url.endsWith('/2')) throw new Error('fixture failure');
    return [{
      dataName: 'content', dataKey: 'content', contentType: 'CONTENT', createdAt: new Date(),
      extractions: [[{
        contentType: 'TEXT', dataName: 'title', dataType: 'STRING', dataKey: 'title', dataValue: '성공 기사',
      }]],
    }];
  }
}

class ConcurrencyFixtureExtraCollector extends DefaultWebCrawlerExtraCollector {
  readonly activeByDomain = new Map<string, number>();
  readonly maxActiveByDomain = new Map<string, number>();

  protected override async crawlExtraPage(
    _browser: CrawlerBrowser,
    config: RequiredWebCrawlerConfig,
  ): Promise<CollectionResult[]> {
    const domain = new URL(config.url).hostname.replace(/^(?:www|m|mobile|amp)\./, '');
    const active = (this.activeByDomain.get(domain) ?? 0) + 1;
    this.activeByDomain.set(domain, active);
    this.maxActiveByDomain.set(domain, Math.max(this.maxActiveByDomain.get(domain) ?? 0, active));
    await new Promise((resolve) => setTimeout(resolve, 5));
    this.activeByDomain.set(domain, active - 1);
    return [];
  }
}

class RecoveryFixtureExtraCollector extends DefaultWebCrawlerExtraCollector {
  readonly selectors: string[] = [];

  protected override async crawlExtraPage(
    _browser: CrawlerBrowser,
    config: RequiredWebCrawlerConfig,
  ): Promise<CollectionResult[]> {
    const selector = config.collectionConfigs[0].extractionSpecs[0].selector;
    this.selectors.push(selector);
    return [{
      dataName: 'content', dataKey: 'content', contentType: 'CONTENT', createdAt: new Date(),
      extractions: [[{
        contentType: 'HTML', dataName: '본문', dataType: 'STRING', dataKey: 'content',
        dataValue: selector === '.old-content' ? '' : '<p>복구된 본문입니다.</p>',
      }]],
    }];
  }
}

function configureLink(
  extraction: ExtractionResult,
  options: { hostname?: string; maxConcurrencyPerDomain?: number; maxLinksPerDomain?: number },
): ExtractionResult {
  const index = extraction.id?.split('-').at(-1) ?? '1';
  extraction.dataValue = `https://${options.hostname ?? 'news.example'}/article/${index}`;
  if (extraction.postProcessing?.discovery) Object.assign(extraction.postProcessing.discovery, options);
  return extraction;
}

describe('DefaultWebCrawlerExtraCollector discovery', () => {
  it('discovery가 없으면 resolver를 호출하지 않는다', async () => {
    const resolver = { resolve: jest.fn(async () => null) } as ExtraExtractionProfileResolver;
    const collector = new DefaultWebCrawlerExtraCollector(browser, baseSpec, pLimit(1), resolver);
    const extractions = [[link(false)]];
    await expect(collector.process(extractions)).resolves.toBe(extractions);
    expect(resolver.resolve).not.toHaveBeenCalled();
  });

  it('동적 설정을 찾지 못하면 원래 링크 결과를 유지한다', async () => {
    const resolver = { resolve: jest.fn(async () => null) } as ExtraExtractionProfileResolver;
    const collector = new DefaultWebCrawlerExtraCollector(browser, baseSpec, pLimit(1), resolver);
    const extractions = [[link(true)]];
    await expect(collector.process(extractions)).resolves.toBe(extractions);
    expect(resolver.resolve).toHaveBeenCalledTimes(1);
  });

  it('동적 후속 링크 일부가 실패해도 성공 결과와 원래 링크를 유지한다', async () => {
    const resolver: ExtraExtractionProfileResolver = {
      resolve: jest.fn(async () => ({
        profile: {
          id: 'profile-1', version: 1, profileKey: 'NEWS_ARTICLE:news.example:DEFAULT',
          sourceUrl: 'https://portal.example/link', finalUrl: 'https://news.example/article/1', canonicalUrl: null,
        },
        extractionSpecs: [{
          selector: 'h1', contentType: 'TEXT' as const, dataName: 'title', dataType: 'STRING' as const, dataKey: 'title',
        }],
      })),
      report: jest.fn(async (
        request: Parameters<NonNullable<ExtraExtractionProfileResolver['report']>>[0],
      ) => void request),
    } satisfies ExtraExtractionProfileResolver;
    const collector = new FixtureExtraCollector(browser, baseSpec, pLimit(2), resolver);
    const result = await collector.process([[link(true, 1)], [link(true, 2)]]);

    expect(result[0]).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'link-1',
        extraCrawl: expect.objectContaining({ status: 'SUCCEEDED', finalUrl: 'https://news.example/article/1' }),
      }),
      expect.objectContaining({
        parentId: 'link-1', dataValue: '성공 기사',
        extractionProfile: expect.objectContaining({ id: 'profile-1', version: 1 }),
      }),
    ]));
    expect(result[1]).toEqual([expect.objectContaining({
      id: 'link-2', extraCrawl: expect.objectContaining({ status: 'FAILED', errorCode: 'Error' }),
    })]);
    expect(resolver.report).toHaveBeenCalledTimes(2);
    expect(resolver.report).toHaveBeenCalledWith(expect.objectContaining({
      error: expect.any(Error), url: 'https://news.example/article/2',
    }));
  });

  it('범용 본문 품질 보고가 새 프로필을 반환하면 같은 링크를 한 번 다시 수집한다', async () => {
    const recoveredProfile = {
      profile: { id: 'profile-2', version: 2, profileKey: 'WEB_PAGE_CONTENT:example.com:DEFAULT:/article/:id' },
      extractionSpecs: [{
        selector: '.new-content', contentType: 'HTML' as const, dataName: '본문', dataType: 'STRING' as const, dataKey: 'content',
      }],
    };
    let reportCount = 0;
    const resolver: ExtraExtractionProfileResolver = {
      resolve: jest.fn(async () => ({
        profile: { id: 'profile-1', version: 1, profileKey: 'WEB_PAGE_CONTENT:example.com:DEFAULT:/article/:id' },
        extractionSpecs: [{
          selector: '.old-content', contentType: 'HTML' as const, dataName: '본문', dataType: 'STRING' as const, dataKey: 'content',
        }],
      })),
      report: jest.fn(async () => ++reportCount === 1 ? recoveredProfile : undefined),
    };
    const extraction = link(true);
    extraction.postProcessing!.discovery = {
      enabled: true,
      profileType: 'WEB_PAGE_CONTENT',
      content: { dataName: '본문', dataKey: 'content', contentType: 'HTML' },
    };
    const collector = new RecoveryFixtureExtraCollector(browser, baseSpec, pLimit(1), resolver);

    const result = await collector.process([[extraction]]);

    expect(collector.selectors).toEqual(['.old-content', '.new-content']);
    expect(resolver.report).toHaveBeenCalledTimes(2);
    expect(result[0]).toEqual(expect.arrayContaining([
      expect.objectContaining({ parentId: 'link-1', dataValue: '<p>복구된 본문입니다.</p>' }),
    ]));
  });

  it('도메인별 최대 링크를 넘으면 원본 링크를 유지하고 후속 수집만 생략한다', async () => {
    const resolver = {
      resolve: jest.fn(async () => ({
        profile: { id: 'profile-1', version: 1, profileKey: 'NEWS_ARTICLE:news.example:DEFAULT' },
        extractionSpecs: [{ selector: 'h1', contentType: 'TEXT' as const, dataName: 'title', dataType: 'STRING' as const, dataKey: 'title' }],
      })),
    } satisfies ExtraExtractionProfileResolver;
    const collector = new FixtureExtraCollector(browser, baseSpec, pLimit(3), resolver);
    const result = await collector.process([
      [configureLink(link(true, 1), { maxLinksPerDomain: 2 })],
      [configureLink(link(true, 2), { maxLinksPerDomain: 2 })],
      [configureLink(link(true, 3), { maxLinksPerDomain: 2 })],
    ]);
    expect(resolver.resolve).toHaveBeenCalledTimes(2);
    expect(result[2]).toEqual([expect.objectContaining({
      id: 'link-3', extraCrawl: expect.objectContaining({ status: 'SKIPPED', errorCode: 'MAX_LINKS_PER_DOMAIN' }),
    })]);
  });

  it('같은 기본 도메인은 설정된 동시성으로 제한하고 다른 도메인은 독립 처리한다', async () => {
    const resolver = {
      resolve: jest.fn(async () => ({
        profile: { id: 'profile-1', version: 1, profileKey: 'NEWS_ARTICLE:example.com:DEFAULT' },
        extractionSpecs: [{ selector: 'h1', contentType: 'TEXT' as const, dataName: 'title', dataType: 'STRING' as const, dataKey: 'title' }],
      })),
    } satisfies ExtraExtractionProfileResolver;
    const collector = new ConcurrencyFixtureExtraCollector(browser, { ...baseSpec, maxConcurrency: 4 }, pLimit(4), resolver);
    await collector.process([
      [configureLink(link(true, 1), { hostname: 'www.example.com', maxConcurrencyPerDomain: 1 })],
      [configureLink(link(true, 2), { hostname: 'm.example.com', maxConcurrencyPerDomain: 1 })],
      [configureLink(link(true, 3), { hostname: 'other.example', maxConcurrencyPerDomain: 1 })],
    ]);
    expect(collector.maxActiveByDomain.get('example.com')).toBe(1);
    expect(collector.maxActiveByDomain.get('other.example')).toBe(1);
  });

  it('같은 1차 profile key 그룹은 대표 링크를 먼저 해결한 뒤 나머지를 처리한다', async () => {
    let releaseRepresentative: (() => void) | undefined;
    const representativeResolved = new Promise<void>((resolve) => { releaseRepresentative = resolve; });
    const calls: string[] = [];
    const resolver = {
      resolve: jest.fn(async ({ url }: { url: string }) => {
        calls.push(url);
        if (url.endsWith('/1')) {
          await new Promise((resolve) => setTimeout(resolve, 5));
          releaseRepresentative?.();
        } else {
          await representativeResolved;
        }
        return {
          profile: { id: 'profile-1', version: 1, profileKey: 'NEWS_ARTICLE:news.example:DEFAULT' },
          extractionSpecs: [{ selector: 'h1', contentType: 'TEXT' as const, dataName: 'title', dataType: 'STRING' as const, dataKey: 'title' }],
        };
      }),
    } satisfies ExtraExtractionProfileResolver;
    const collector = new FixtureExtraCollector(browser, baseSpec, pLimit(3), resolver);

    await collector.process([[link(true, 1)], [link(true, 2)], [link(true, 3)]]);

    expect(calls[0]).toBe('https://news.example/article/1');
    expect(calls.slice(1).sort()).toEqual([
      'https://news.example/article/2',
      'https://news.example/article/3',
    ]);
  });
});

/**
 * 🔴 **후속 수집의 주소는 우리가 고른 것이 아니라 크롤 대상 페이지가 준 것이다.**
 * 로컬에서 돌면 사내망·`localhost`에 그대로 닿는다.
 */
describe('DefaultWebCrawlerExtraCollector — 남이 준 링크를 그대로 열지 않는다', () => {
  const unsafeLink = (value: string): ExtractionResult => ({
    ...link(false),
    dataValue: value,
    postProcessing: { targetId: 'link-1', extractionSpecs: [{ selector: 'h1', contentType: 'TEXT', dataName: '제목', dataType: 'STRING', dataKey: 'title' }] as never },
  });

  class NeverCrawls extends DefaultWebCrawlerExtraCollector {
    public crawled: string[] = [];
    protected override async crawlExtraPage(
      _browser: CrawlerBrowser,
      config: RequiredWebCrawlerConfig,
    ): Promise<CollectionResult[]> {
      this.crawled.push(config.url);
      return [];
    }
  }

  it.each([
    ['loopback', 'http://127.0.0.1:8899/lotto-fixture.html'],
    ['localhost', 'http://localhost:8080/admin'],
    ['사설 대역', 'http://10.0.0.5/internal'],
    ['클라우드 메타데이터', 'http://169.254.169.254/latest/meta-data/'],
    ['file 스킴', 'file:///etc/passwd'],
    ['javascript 스킴', 'javascript:alert(1)'],
    ['URL 자격증명', 'http://user:pw@news.example/article'],
  ])('🔴 %s 주소는 열지 않고 UNSAFE_URL로 건너뛴다', async (_label, url) => {
    const collector = new NeverCrawls(browser, baseSpec as never, pLimit(1));
    const extraction = unsafeLink(url);

    await collector.process([[extraction]]);

    expect(collector.crawled).toEqual([]);
    expect(extraction.extraCrawl).toMatchObject({ status: 'SKIPPED', errorCode: 'UNSAFE_URL' });
  });

  it('바깥 주소는 그대로 수집한다 — 가드가 정상 경로를 막으면 기능이 죽는다', async () => {
    const collector = new NeverCrawls(browser, baseSpec as never, pLimit(1));

    await collector.process([[unsafeLink('https://news.example/article/1')]]);

    expect(collector.crawled).toEqual(['https://news.example/article/1']);
  });

  it('스위치를 켜면 로컬 fixture를 허용한다 — 운영 설정 하나가 127.0.0.1을 쓴다', async () => {
    const original = process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
    process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = 'true';
    try {
      const collector = new NeverCrawls(browser, baseSpec as never, pLimit(1));
      await collector.process([[unsafeLink('http://127.0.0.1:8899/lotto-fixture.html')]]);
      expect(collector.crawled).toEqual(['http://127.0.0.1:8899/lotto-fixture.html']);
    } finally {
      if (original === undefined) delete process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
      else process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = original;
    }
  });

  it('🔴 리다이렉트가 가드에 걸려도 나머지 수집은 끝난다 — 링크 하나가 전체를 죽이지 않는다', async () => {
    class RedirectsToPrivate extends DefaultWebCrawlerExtraCollector {
      public crawled: string[] = [];
      protected override async crawlExtraPage(
        _browser: CrawlerBrowser,
        config: RequiredWebCrawlerConfig,
      ): Promise<CollectionResult[]> {
        this.crawled.push(config.url);
        throw new UnsafeRedirectError('http://169.254.169.254/latest/meta-data/');
      }
    }

    const collector = new RedirectsToPrivate(browser, baseSpec as never, pLimit(1));
    const extraction = unsafeLink('https://news.example/article/1');

    // 🔴 프로필이 없는 후속 수집은 오류를 그대로 위로 던진다 — 가드 오류만 예외로 잡지 않으면
    // 남의 페이지가 사설 주소로 한 번 보내는 것으로 수집 전체가 실패한다.
    await expect(collector.process([[extraction]])).resolves.toBeDefined();

    expect(collector.crawled).toEqual(['https://news.example/article/1']);
    expect(extraction.extraCrawl).toMatchObject({ status: 'FAILED', errorCode: 'UNSAFE_REDIRECT' });
  });

  it('🔴 스위치를 켜도 스킴·자격증명은 막는다 — file:을 여는 것은 어떤 설정에서도 정당하지 않다', async () => {
    const original = process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
    process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = 'true';
    try {
      const collector = new NeverCrawls(browser, baseSpec as never, pLimit(1));
      const extraction = unsafeLink('file:///etc/passwd');
      await collector.process([[extraction]]);
      expect(collector.crawled).toEqual([]);
      expect(extraction.extraCrawl).toMatchObject({ errorCode: 'UNSAFE_URL' });
    } finally {
      if (original === undefined) delete process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK;
      else process.env.AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK = original;
    }
  });
});
