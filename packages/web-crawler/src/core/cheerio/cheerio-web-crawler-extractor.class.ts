/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import { CollectionConfig, ExtractionResult } from '../../types/web-crawler.type.js';
import { WebCrawlerConverter } from '../web-crawler-converter.class.js';
import { AbstractCheerioWebCrawlerExtractor } from './abstract-cheerio-web-crawler-extractor.class.js';
import { CheerioFilter } from './cheerio-filter.class.js';
import type { CrawlerPage } from '../browser-port.js';

/** CheerioWebCrawlerExtractor 구현을 제공한다. */
export class CheerioWebCrawlerExtractor extends AbstractCheerioWebCrawlerExtractor {
  private readonly _filter: CheerioFilter;

  constructor(webCrawlerConverter?: WebCrawlerConverter, options: { xml?: boolean } = {}) {
    super(webCrawlerConverter);
    this._filter = new CheerioFilter();
    this.xmlMode = options.xml === true;
  }
  public async process(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<ExtractionResult[][]> {
    const { selector, filterSpecs } = collectionConfig;

    const html = await page.content();

    const $ = this.xmlMode ? cheerio.load(html, { xml: true }) : cheerio.load(html);
    const results: ExtractionResult[][] = [];

    const filteredElements = this._filter.process($, selector, filterSpecs);

    filteredElements.forEach((element) => {
      const $element = $(element) as cheerio.Cheerio<Element>;

      if ($element.html()?.trim() === '') return;

      results.push(
        collectionConfig.extractionSpecs.map((extractionSpec) => this.extractNode($element, extractionSpec)),
      );
    });

    return results;
  }
}
