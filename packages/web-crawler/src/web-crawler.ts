/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import pLimit from 'p-limit';
import { WEB_CRAWLER_MAX_CONCURRENCY } from './constant.js';
import { DefaultPaginationPageNumbersProcessor } from './core/pagination-page-numbers-processor.class.js';
import { DefaultPaginationWebCrawler } from './core/pagination-web-crawler.class.js';
import { WebCrawler } from './core/web-crawler.class.js';
import type { CrawlRequestGuard } from './core/web-crawler.class.js';
import type { LoginKeyProvider } from './core/login.js';
import type { CrawlerBrowser } from './core/browser-port.js';
import type { ExtraExtractionProfileResolver } from './core/web-crawler-extra-collector.class.js';
import type { WebCrawlerExtractor } from './core/web-crawler-extractor.class.js';
import { CollectionResult, NavigationObserver, RequiredWebCrawlerConfig, WebCrawlerConfig } from './types/web-crawler.type.js';

/**
 * crawl 공개 값을 제공한다.
 *
 * 🔴 **`webCrawlerExtractor`는 추출기 **하나만** 갈아 끼운다.** 후속 수집(`LINK`)과
 * 페이지네이션은 `DefaultWebCrawlerCollector`가 따로 들고 있어 그대로 돈다 — 안 넘기면 기본값
 * (`CheerioWebCrawlerExtractor`)이라 지금과 완전히 같다.
 */
export const crawl = async (
  browser: CrawlerBrowser,
  requiredWebCrawlerConfig: RequiredWebCrawlerConfig,
  limiter: ReturnType<typeof pLimit>,
  extraExtractionProfileResolver?: ExtraExtractionProfileResolver,
  onNavigation?: NavigationObserver,
  webCrawlerExtractor?: WebCrawlerExtractor,
  /**
   * 요청 단계 가드. 🔴 **후속 수집처럼 남의 페이지가 주소를 고르는 크롤에만 넘긴다** —
   * 최상위 설정 주소는 사람이 넣은 것이고, 거기 걸면 로컬 fixture 설정이 죽는다.
   */
  requestGuard?: CrawlRequestGuard,
  /** 로그인 화면을 알아챘을 때 키를 내주는 쪽. 안 넘기면 로그인을 풀지 않는다. */
  loginKeys?: LoginKeyProvider,
): Promise<CollectionResult[]> => {
  const { collectionConfigs } = requiredWebCrawlerConfig;

  if (!collectionConfigs || collectionConfigs.length === 0) {
    console.warn('collectionConfigs는 비어있습니다.');
    return [];
  }

  const paginationWebCrawler = new DefaultPaginationWebCrawler(
    browser,
    requiredWebCrawlerConfig,
    limiter,
    new DefaultPaginationPageNumbersProcessor(),
    requestGuard,
  );

  return await Promise.all(
    collectionConfigs.map((collectionConfig) =>
      limiter(async () => {
        const webCrawler = new WebCrawler(
          browser,
          requiredWebCrawlerConfig,
          limiter,
          extraExtractionProfileResolver,
          onNavigation,
          webCrawlerExtractor,
          requestGuard,
          loginKeys,
        );
        let collectionResult = await webCrawler.process(collectionConfig);

        if (collectionConfig.paginationSpec && collectionResult.paginationExtractions) {
          const paginationResults = await paginationWebCrawler.process(
            collectionConfig,
            collectionResult.paginationExtractions,
          );

          collectionResult = {
            ...collectionResult,
            extractions: [...collectionResult.extractions, ...paginationResults.extractions],
          };
        }

        return collectionResult;
      }),
    ),
  );
};

/** concurrencyCrawlPages 공개 값을 제공한다. */
export const concurrencyCrawlPages = async (
  browser: CrawlerBrowser,
  maxConcurrency: number,
  webCrawlerConfigs: RequiredWebCrawlerConfig[],
): Promise<CollectionResult[][]> => {
  if (!webCrawlerConfigs || webCrawlerConfigs.length === 0) {
    console.warn('webCrawlerConfigs는 비어있습니다.');
    return [];
  }

  const limiter = pLimit(maxConcurrency ?? WEB_CRAWLER_MAX_CONCURRENCY);

  return await Promise.all(webCrawlerConfigs.map((webCrawlerConfig) => crawl(browser, webCrawlerConfig, limiter)));
};

/** concurrencyCrawlPage 공개 값을 제공한다. */
export const concurrencyCrawlPage = (
  browser: CrawlerBrowser,
  webCrawlerConfig: WebCrawlerConfig,
  extraExtractionProfileResolver?: ExtraExtractionProfileResolver,
  onNavigation?: NavigationObserver,
  webCrawlerExtractor?: WebCrawlerExtractor,
  requestGuard?: CrawlRequestGuard,
  loginKeys?: LoginKeyProvider,
): Promise<CollectionResult[]> => {
  // ⚠️ **`requestGuard`를 안 넘기면 요청 가드를 걸지 않는다.** 최상위 설정 주소를 사람이 넣는 쪽은 켜면
  // 로컬 fixture 설정(`http://127.0.0.1:8899/...`)이 죽는다 — 설정을 AI가 쓰는 서버만 넘긴다.
  const requiredWebCrawlerConfig = {
    ...webCrawlerConfig,
    maxConcurrency: webCrawlerConfig.maxConcurrency ?? WEB_CRAWLER_MAX_CONCURRENCY,
  } as RequiredWebCrawlerConfig;

  const limiter = pLimit(requiredWebCrawlerConfig.maxConcurrency);

  return crawl(
    browser,
    requiredWebCrawlerConfig,
    limiter,
    extraExtractionProfileResolver,
    onNavigation,
    webCrawlerExtractor,
    requestGuard,
    loginKeys,
  );
};
