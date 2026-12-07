/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import { CollectionConfig, ExtractionResult } from '../../types/web-crawler.type.js';
import { PaginationWebCrawlerExtractor } from '../pagination-web-crawler.class.js';
import { AbstractCheerioWebCrawlerExtractor } from './abstract-cheerio-web-crawler-extractor.class.js';
import type { CrawlerPage } from '../browser-port.js';

/** CheerioPaginationWebCrawlerExtractor 구현을 제공한다. */
export class CheerioPaginationWebCrawlerExtractor extends AbstractCheerioWebCrawlerExtractor implements PaginationWebCrawlerExtractor {
  // todo page 가 아닌 cheerio 로 처리한다. html 다시 로드하지 않도록 하기위해
  public async process(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<ExtractionResult[][]> {
    const { paginationSpec } = collectionConfig;
    if (!paginationSpec) {
      return [];
    }

    const { selector } = paginationSpec;

    const extractions: ExtractionResult[][] = [[]];

    const html = await page.content();

    const $ = cheerio.load(html);

    $(selector).each((_, element) => {
      const $element = $(element) as cheerio.Cheerio<Element>;

      if ($element.html()?.trim() === '') return;

      const extraction = this.extractNode($element, paginationSpec.extractionSpec);
      extractions[0].push(extraction);
    });

    return extractions;
  }
}
