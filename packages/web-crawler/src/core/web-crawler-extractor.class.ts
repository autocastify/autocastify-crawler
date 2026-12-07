/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import {
  CollectionConfig,
  ExtractionResult
} from '../types/web-crawler.type.js';
import { WebCrawlerConverter, WebCrawlerConverterFactory } from './web-crawler-converter.class.js';
import type { CrawlerPage } from './browser-port.js';

/** WebCrawlerExtractor 공개 계약을 정의한다. */
export interface WebCrawlerExtractor {
  process(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<ExtractionResult[][]>;
}

/** AbstractWebCrawlerExtractor 구현을 제공한다. */
export abstract class AbstractWebCrawlerExtractor implements WebCrawlerExtractor {
  protected readonly _webCrawlerConverter: WebCrawlerConverter;

  constructor(webCrawlerConverter?: WebCrawlerConverter) {
    this._webCrawlerConverter = webCrawlerConverter ?? new WebCrawlerConverterFactory();
  }

  public abstract process(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<ExtractionResult[][]>;
}
