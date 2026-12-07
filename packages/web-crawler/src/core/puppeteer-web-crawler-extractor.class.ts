/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { ContentType } from '../types/constant.type.js';
import { CollectionConfig, ExtractionResult } from '../types/web-crawler.type.js';
import { ATTRIBUTE_SELECTOR_PATTERN, createExtractionResult } from '../utils/extraction-result.util.js';
import { AbstractWebCrawlerExtractor } from './web-crawler-extractor.class.js';
import type { CrawlerPage } from './browser-port.js';

/** PuppeteerWebCrawlerExtractor 구현을 제공한다. */
export default class PuppeteerWebCrawlerExtractor extends AbstractWebCrawlerExtractor {
  public async process(page: CrawlerPage, collectionConfig: CollectionConfig): Promise<ExtractionResult[][]> {
    const { selector } = collectionConfig;

    const extractedValues = await page.evaluateAll(
      selector,
      (nodes, args) => {
        const getValue = (element: Element, contentType: ContentType): string => {
          switch (contentType) {
            case 'TEXT':
              return element.textContent?.trim() ?? '';
            case 'HTML':
              return element.innerHTML?.trim() ?? '';
            case 'IMAGE':
              return (element as HTMLImageElement).src ?? '';
            case 'FILE':
            case 'LINK':
              return (element as HTMLAnchorElement).href ?? '';
            default:
              return '';
          }
        };

        const attributeSelectorPattern = new RegExp(args.attributeSelectorPattern);
        const isSelectorAttribute = (selector: string): boolean => attributeSelectorPattern.test(selector);

        const getAttributeName = (selector: string): string | null => {
          const match = selector.match(attributeSelectorPattern);
          return match ? match[1] : null;
        };

        const getAttributeValue = (selector: string, node: Element) => {
          const name = getAttributeName(selector);
          if (!name) return '';
          const element = node.querySelector(selector);
          if (!element) return '';
          return element.getAttribute(name) ?? '';
        };

        const getValueByQuerySelector = (selector: string, contentType: ContentType, node: Element) => {
          const element = selector === 'THIS' ? node : node.querySelector(selector);
          return element ? getValue(element, contentType) : '';
        };

        const getValueByAttributeName = (selector: string, node: Element) => {
          return node.getAttribute(selector) ?? '';
        };

        const extractNode = (node: Element, extractionSpec: typeof args.collectionConfig.extractionSpecs[number]): string => {
          const { selector, contentType } = extractionSpec;
          const attributeSelectorMode = extractionSpec.attributeSelectorMode;
          return (
            attributeSelectorMode === 'PARENT'
              ? getValueByAttributeName(selector, node)
              : attributeSelectorMode === 'SELF' && isSelectorAttribute(selector)
                ? getAttributeValue(selector, node)
                : getValueByQuerySelector(selector, contentType, node)
          );
        };

        const { extractionSpecs } = args.collectionConfig;

        return (
          nodes
            .filter((node) => node.innerHTML?.trim() !== '')
            .map((node) => extractionSpecs.map((extractionSpec) => extractNode(node, extractionSpec)))
        );
      },
      {
        collectionConfig,
        attributeSelectorPattern: ATTRIBUTE_SELECTOR_PATTERN.source,
      },
    );

    return extractedValues.map((values) =>
      values.map((originValue, index) =>
        createExtractionResult(collectionConfig.extractionSpecs[index], originValue, this._webCrawlerConverter),
      ),
    );
  }
}
