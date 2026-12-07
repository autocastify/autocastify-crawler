/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import { ContentType } from '../../types/constant.type.js';
import { ExtractionResult, ExtractionSpec } from '../../types/web-crawler.type.js';
import { createExtractionResult, getAttributeName, isAttributeSelector } from '../../utils/extraction-result.util.js';
import { AbstractWebCrawlerExtractor } from '../web-crawler-extractor.class.js';

/** AbstractCheerioWebCrawlerExtractor 구현을 제공한다. */
export abstract class AbstractCheerioWebCrawlerExtractor extends AbstractWebCrawlerExtractor {
  /** XML(RSS·Atom) 문서를 읽는 중인가 — `<link>https://…</link>`처럼 주소가 속성이 아니라 글자인 형식이 있다. */
  protected xmlMode = false;

  protected readonly REMOVE_TAGS: string[] = [
    'script',
    'style',
    'form',
    'iframe',
    'video',
    'audio',
    'canvas',
    'noscript',
    'button',
    'input',
    'select',
    'textarea',
  ];

  protected removeByTags(node: cheerio.Cheerio<Element>) {
    const clonedNode = node.clone();
    clonedNode.find(this.REMOVE_TAGS.join(', ')).remove();
    return clonedNode;
  }

  protected getValue(node: cheerio.Cheerio<Element>, contentType: ContentType): string {
    switch (contentType) {
      case 'TEXT':
        return this.removeByTags(node).text().trim();
      case 'HTML':
        return this.removeByTags(node).html()?.trim() ?? '';
      case 'IMAGE':
        return node.attr('src') ?? '';
      case 'FILE':
      case 'LINK':
        return node.attr('href') ?? (this.xmlMode ? node.text().trim() : '');
      default:
        return '';
    }
  }

  protected isSelectorAttribute(selector: string): boolean {
    return isAttributeSelector(selector);
  }

  protected getAttributeName(selector: string): string | null {
    return getAttributeName(selector);
  }

  protected getAttributeValue(selector: string, node: cheerio.Cheerio<Element>): string {
    const name = this.getAttributeName(selector);
    if (!name) return '';
    const element = node.find(selector);
    if (!element) return '';
    return element.attr(name) ?? '';
  }

  protected getValueByQuerySelector(
    selector: string,
    contentType: ContentType,
    node: cheerio.Cheerio<Element>,
  ): string {
    const element = selector === 'THIS' ? node : node.find(selector);
    return element ? this.getValue(element, contentType) : '';
  }

  protected getValueByAttributeName(selector: string, node: cheerio.Cheerio<Element>): string {
    return node.attr(selector) ?? '';
  }

  protected extractNode(node: cheerio.Cheerio<Element>, extractionSpec: ExtractionSpec): ExtractionResult {
    const { selector, contentType } = extractionSpec;

    const attributeSelectorMode = extractionSpec.attributeSelectorMode;
    const originValue =
      attributeSelectorMode === 'PARENT'
        ? this.getValueByAttributeName(selector, node)
        : attributeSelectorMode === 'SELF' && this.isSelectorAttribute(selector)
          ? this.getAttributeValue(selector, node)
          : this.getValueByQuerySelector(selector, contentType, node);

    return createExtractionResult(extractionSpec, originValue, this._webCrawlerConverter);
  }
}
