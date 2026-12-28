/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { CollectionConfig, CollectionResult, ExtractionResult } from '../types/web-crawler.type.js';
import { CheerioWebCrawlerExtractor } from './cheerio/cheerio-web-crawler-extractor.class.js';
import { waitForCollectionSelector } from './collection-selector.js';
import { readFormState } from './form-state.js';
import { PaginationWebCrawlerExtractor } from './pagination-web-crawler.class.js';
import { WebCrawlerExtraCollector } from './web-crawler-extra-collector.class.js';
import { WebCrawlerExtractor } from './web-crawler-extractor.class.js';
import type { CrawlerPage } from './browser-port.js';

/** WebCrawlerCollector 공개 계약을 정의한다. */
export interface WebCrawlerCollector {
  process(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<CollectionResult>;
}

/** DefaultWebCrawlerCollector 구현을 제공한다. */
export class DefaultWebCrawlerCollector implements WebCrawlerCollector {
  private readonly _webCrawlerExtractor: WebCrawlerExtractor;
  private readonly _webCrawlerExtraCollector?: WebCrawlerExtraCollector;
  private readonly _paginationWebCrawlerExtractor?: PaginationWebCrawlerExtractor;

  constructor(
    webCrawlerExtractor?: WebCrawlerExtractor,
    webCrawlerExtraCollector?: WebCrawlerExtraCollector,
    paginationWebCrawlerExtractor?: PaginationWebCrawlerExtractor,
  ) {
    this._webCrawlerExtractor = webCrawlerExtractor ?? new CheerioWebCrawlerExtractor();
    this._webCrawlerExtraCollector = webCrawlerExtraCollector;
    this._paginationWebCrawlerExtractor = paginationWebCrawlerExtractor;
  }

  private removePostProcessing(extractions: ExtractionResult[][]): ExtractionResult[][] {
    return extractions.map((extractionGroup) => {
      return extractionGroup.map((extraction) => {
        const rest = { ...extraction };
        delete rest.postProcessing;
        return rest;
      });
    });
  }

  public async process(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<CollectionResult> {
    const { dataKey, dataName, contentType } = collectionConfig;

    const { selector, waitForSelector } = collectionConfig;

    // todo 컬랙션과 추출의 css selector가 있는 지 검증한다.
    void selector;
    void waitForSelector;
    await waitForCollectionSelector(page, collectionConfig, page.url());

    let extractions = await this._webCrawlerExtractor.process(page, collectionConfig);

    // 후속 수집은 오래 걸려 그 사이 화면이 바뀔 수 있어 행을 뽑은 바로 뒤에 읽는다.
    const formState = collectionConfig.captureFormState ? await readFormState(page) : undefined;

    if (this._webCrawlerExtraCollector) {
      extractions = await this._webCrawlerExtraCollector.process(extractions);
    }

    const paginationExtractions =
      this._paginationWebCrawlerExtractor && collectionConfig.paginationSpec
        ? await this._paginationWebCrawlerExtractor.process(page, collectionConfig)
        : undefined;

    return {
      dataKey,
      contentType,
      createdAt: new Date(),
      dataName,
      extractions: this.removePostProcessing(extractions),
      paginationExtractions,
      ...(formState ? { formState } : {}),
    };
  }
}
