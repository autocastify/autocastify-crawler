/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import pLimit from 'p-limit';
import { applyArgsToUrl } from '../utils/string.util.js';
import {
  CollectionConfig,
  CollectionResult,
  ExtractionResult,
  RequiredWebCrawlerSpec,
} from '../types/web-crawler.type.js';
import {
  DefaultPaginationPageNumbersProcessor,
  PaginationPageNumbersProcessor,
} from './pagination-page-numbers-processor.class.js';
import { WebCrawler } from './web-crawler.class.js';
import type { CrawlRequestGuard } from './web-crawler.class.js';
import type { CrawlerBrowser, CrawlerPage } from './browser-port.js';

/** PaginationWebCrawlerExtractor 공개 계약을 정의한다. */
export interface PaginationWebCrawlerExtractor {
  process(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<ExtractionResult[][]>;
}

/** PaginationWebCrawler 공개 계약을 정의한다. */
export interface PaginationWebCrawler {
  process(collectionConfig: CollectionConfig, paginationExtractions: ExtractionResult[][]): Promise<CollectionResult>;
}

/** DefaultPaginationWebCrawler 구현을 제공한다. */
export class DefaultPaginationWebCrawler implements PaginationWebCrawler {
  private readonly _paginationPageNumbersProcessor: PaginationPageNumbersProcessor;
  constructor(
    private readonly _browser: CrawlerBrowser,
    private readonly _webCrawlerSpec: RequiredWebCrawlerSpec,
    private readonly _limiter: ReturnType<typeof pLimit>,
    paginationPageNumbersProcessor?: PaginationPageNumbersProcessor,
    /** 페이지네이션도 같은 크롤의 일부다 — 가드를 안 물려주면 그 페이지들만 무방비가 된다. */
    private readonly _requestGuard?: CrawlRequestGuard,
  ) {
    this._paginationPageNumbersProcessor =
      paginationPageNumbersProcessor ?? new DefaultPaginationPageNumbersProcessor();
  }

  private isValidUrl(url: string): boolean {
    try {
      new URL(url);
      return true;
    } catch {
      return false;
    }
  }

  private createPageLinks(extractions: ExtractionResult[][], baseUrl: string): string[] {
    const pageNumbers = this._paginationPageNumbersProcessor.create(extractions);

    return pageNumbers
      .map((pageNumber) =>
        applyArgsToUrl(baseUrl, {
          page_number: pageNumber,
        }),
      )
      .filter((url) => url !== '' && this.isValidUrl(url));
  }

  public async process(
    collectionConfig: CollectionConfig,
    paginationExtractions: ExtractionResult[][],
  ): Promise<CollectionResult> {
    const { paginationSpec } = collectionConfig;
    const { limit = 100, baseUrl = '' } = paginationSpec ?? {};
    const allExtractions: ExtractionResult[][] = [];
    const maxCollectionLimit = limit > 0 && limit !== Infinity ? limit : 100;
    const processedLinks = new Set<string>();
    const currentPaginationExtractions = paginationExtractions;
    let currentPageLinks: string[] = this.createPageLinks(currentPaginationExtractions, baseUrl);

    console.info(`=== 페이지네이션 크롤링 시작 - 목표: ${maxCollectionLimit}페이지 ===`);

    while (processedLinks.size < maxCollectionLimit) {
      // console.log(`생성된 페이지 링크들:`, currentPageLinks);

      const newPageLinks = currentPageLinks.filter((link) => !processedLinks.has(link) && link !== '');

      // console.log(`중복 제외 후 새로운 링크들:`, newPageLinks);
      // console.log(`이미 처리된 링크들:`, Array.from(processedLinks));

      if (newPageLinks.length === 0) {
        // console.log('더 이상 처리할 새로운 링크가 없어서 종료');
        break;
      }

      const linksToProcess = newPageLinks.slice(0, maxCollectionLimit - processedLinks.size);

      // console.log(`이번 라운드에서 처리할 링크들 (${linksToProcess.length}개):`, linksToProcess);

      const webCrawlerConfigs = linksToProcess.map((pageLink) => ({
        ...this._webCrawlerSpec,
        url: pageLink,
        collectionConfigs: [collectionConfig],
      }));

      const results = await Promise.all(
        webCrawlerConfigs.map(async (webCrawlerConfig) => {
          const webCrawler = new WebCrawler(
            this._browser,
            webCrawlerConfig,
            this._limiter,
            undefined,
            undefined,
            undefined,
            this._requestGuard,
          );
          const collectionResult = await webCrawler.process(webCrawlerConfig.collectionConfigs[0]);

          console.info(`크롤링 완료: ${webCrawlerConfig.url} - 데이터 ${collectionResult.extractions.flat().length}개`);

          return {
            collectionResult,
            url: webCrawlerConfig.url,
          };
        }),
      );

      for (const { collectionResult, url } of results) {
        // console.log(`처리 중: ${url} - 데이터 ${collectionResult.extractions.flat().length}개`);
        allExtractions.push(...collectionResult.extractions);
        processedLinks.add(url);

        if (collectionResult.paginationExtractions && processedLinks.size < maxCollectionLimit) {
          currentPageLinks = this.createPageLinks(collectionResult.paginationExtractions, baseUrl);
          // console.log(`다음 라운드 페이지네이션 데이터: ${currentPageLinks.length}개`);
          // console.log(`다음 라운드 모든 링크들:`, Array.from(currentPageLinks));
        }
      }

      // console.log(`=== 라운드 완료 ===`);
      // console.log(`현재까지 처리된 페이지: ${processedLinks.size}/${maxCollectionLimit}`);
      // console.log(`현재까지 수집된 데이터: ${allExtractions.flat().length}개`);
    }

    // console.log(`=== 최종 결과 ===`);
    // console.log(`처리된 모든 링크들:`, Array.from(processedLinks));
    // console.log(`총 처리된 페이지: ${processedLinks.size}개`);
    // console.log(`총 수집된 데이터: ${allExtractions.flat().length}개`);

    return {
      ...collectionConfig,
      createdAt: new Date(),
      extractions: allExtractions,
    };
  }
}
