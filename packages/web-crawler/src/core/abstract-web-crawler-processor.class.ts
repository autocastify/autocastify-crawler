/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import pLimit from 'p-limit';
import { applyArgsToUrl } from '../utils/string.util.js';
import { CollectionMacroPhase, MacroTriggerType } from '../types/constant.type.js';
import { DocumentTable } from '../types/document.type.js';
import {
  CollectionConfig,
  CollectionResult,
  ExtractionResult,
  MacroSpec,
  RequiredWebCrawlerSpec,
  WebCrawlerSpec,
} from '../types/web-crawler.type.js';
import { CheerioPaginationWebCrawlerExtractor } from './cheerio/cheerio-pagination-web-crawler-extractor.class.js';
import { CheerioWebCrawlerExtractor } from './cheerio/cheerio-web-crawler-extractor.class.js';
import { PaginationWebCrawlerExtractor } from './pagination-web-crawler.class.js';
import { DefaultWebCrawlerCollector, WebCrawlerCollector } from './web-crawler-collector.class.js';
import { WebCrawlerConverter, WebCrawlerConverterFactory } from './web-crawler-converter.class.js';
import {
  DefaultWebCrawlerExtraCollector,
  ExtraExtractionProfileResolver,
  WebCrawlerExtraCollector,
} from './web-crawler-extra-collector.class.js';
import { WebCrawlerExtractor } from './web-crawler-extractor.class.js';
import { DefaultWebCrawlerMacro, WebCrawlerMacro } from './web-crawler-macro.class.js';
import {
  DefaultWebCrawlerResultTransformer,
  WebCrawlerResultTransformer,
} from './web-crawler-result-transformer.class.js';
import type { CrawlerBrowser, CrawlerPage } from './browser-port.js';

/** WebCrawlerProcessor 공개 계약을 정의한다. */
export interface WebCrawlerProcessor {
  macro(
    page: CrawlerPage,
    trigger: MacroTriggerType,
    macroSpecs?: MacroSpec[],
    phase?: CollectionMacroPhase,
  ): Promise<void>;
  transform(extractions: ExtractionResult[][]): DocumentTable | null;
  collect(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<CollectionResult>;
  extract(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<ExtractionResult[][]>;
}

/** WebCrawlerExtraCollectorSpec 공개 타입을 정의한다. */
export type WebCrawlerExtraCollectorSpec = WebCrawlerSpec & {
  maxConcurrency: number;
};

/** AbstractWebCrawlerProcessor 구현을 제공한다. */
export abstract class AbstractWebCrawlerProcessor implements WebCrawlerProcessor {
  private readonly _webCrawlerMacro: WebCrawlerMacro;
  private readonly _webCrawlerConverter: WebCrawlerConverter;
  private readonly _webCrawlerResultTransformer: WebCrawlerResultTransformer;
  private readonly _webCrawlerCollector: WebCrawlerCollector;
  private readonly _webCrawlerExtractor: WebCrawlerExtractor;

  constructor(
    protected readonly _browser: CrawlerBrowser,
    protected _webCrawlerSpec: RequiredWebCrawlerSpec,
    protected _limiter: ReturnType<typeof pLimit>,
    webCrawlerMacro?: WebCrawlerMacro,
    webCrawlerConverter?: WebCrawlerConverter,
    webCrawlerResultTransformer?: WebCrawlerResultTransformer,
    paginationWebCrawlerExtractor?: PaginationWebCrawlerExtractor,
    webCrawlerCollector?: WebCrawlerCollector,
    webCrawlerExtractor?: WebCrawlerExtractor,
    webCrawlerExtraCollector?: WebCrawlerExtraCollector,
    extraExtractionProfileResolver?: ExtraExtractionProfileResolver,
  ) {
    if (this._webCrawlerSpec.args) {
      this._webCrawlerSpec.url = applyArgsToUrl(this._webCrawlerSpec.url, this._webCrawlerSpec.args);
    }

    this._webCrawlerMacro = webCrawlerMacro ?? new DefaultWebCrawlerMacro();
    this._webCrawlerConverter = webCrawlerConverter ?? new WebCrawlerConverterFactory();
    this._webCrawlerResultTransformer = webCrawlerResultTransformer ?? new DefaultWebCrawlerResultTransformer();
    this._webCrawlerExtractor = webCrawlerExtractor ?? new CheerioWebCrawlerExtractor(this._webCrawlerConverter);
    const _paginationWebCrawlerExtractor =
      paginationWebCrawlerExtractor ?? new CheerioPaginationWebCrawlerExtractor(this._webCrawlerConverter);

    const _webCrawlerExtraCollector =
      webCrawlerExtraCollector ??
      new DefaultWebCrawlerExtraCollector(
        this._browser,
        this._webCrawlerSpec,
        this._limiter,
        extraExtractionProfileResolver,
      );

    this._webCrawlerCollector =
      webCrawlerCollector ??
      new DefaultWebCrawlerCollector(
        this._webCrawlerExtractor,
        _webCrawlerExtraCollector,
        _paginationWebCrawlerExtractor,
      );
  }

  public async macro(
    page: CrawlerPage,
    trigger: MacroTriggerType,
    macroSpecs: MacroSpec[] | undefined = this._webCrawlerSpec.macroSpecs,
    phase?: CollectionMacroPhase,
  ): Promise<void> {
    await this._webCrawlerMacro.invoke(page, trigger, macroSpecs, phase);
  }

  public transform(extractions: ExtractionResult[][]): DocumentTable | null {
    return this._webCrawlerResultTransformer.process(extractions);
  }

  public async collect(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<CollectionResult> {
    return await this._webCrawlerCollector.process(page, collectionConfig);
  }

  public async extract(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<ExtractionResult[][]> {
    return await this._webCrawlerExtractor.process(page, collectionConfig);
  }

  public abstract process(collectionConfig: CollectionConfig): Promise<CollectionResult>;
}
