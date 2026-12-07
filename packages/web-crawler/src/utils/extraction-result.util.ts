/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { v7 as uuid } from 'uuid';
import type { ExtractionPostProcessing, ExtractionResult, ExtractionSpec } from '../types/web-crawler.type.js';
import type { WebCrawlerConverter } from '../core/web-crawler-converter.class.js';

/** 속성 선택자의 마지막 속성 이름을 찾는 정규식이다. */
export const ATTRIBUTE_SELECTOR_PATTERN = /\[[@]?([a-zA-Z0-9_-]+)(?:[^\]]*)\]$/;

/** 선택자가 속성 선택자로 끝나는지 반환한다. */
export function isAttributeSelector(selector: string): boolean {
  return ATTRIBUTE_SELECTOR_PATTERN.test(selector);
}

/** 선택자의 마지막 속성 이름을 반환한다. */
export function getAttributeName(selector: string): string | null {
  return selector.match(ATTRIBUTE_SELECTOR_PATTERN)?.[1] ?? null;
}

/** 원본 추출값과 스펙으로 일관된 ExtractionResult를 생성한다. */
export function createExtractionResult(
  extractionSpec: ExtractionSpec,
  originValue: string,
  converter: WebCrawlerConverter,
): ExtractionResult {
  const id = uuid();
  const extraExtractionSpecs = extractionSpec.extractionSpecs ?? [];
  const postProcessing: ExtractionPostProcessing = {
    targetId: id,
    ...(extraExtractionSpecs.length > 0 ? { extractionSpecs: extraExtractionSpecs } : {}),
    ...(extractionSpec.discovery ? { discovery: extractionSpec.discovery } : {}),
  };
  const dataValue = extractionSpec.converter
    ? converter.process(extractionSpec.converter, originValue)
    : originValue;

  return {
    id,
    parentId: null,
    contentType: extractionSpec.accept ?? extractionSpec.contentType,
    dataName: extractionSpec.dataName,
    dataType: extractionSpec.dataType,
    dataKey: extractionSpec.dataKey,
    dataOriginValue: originValue,
    dataValue,
    postProcessing,
  };
}
