/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { ATTRIBUTE_SELECTOR_PATTERN, createExtractionResult } from '../utils/extraction-result.util.js';
import type { CollectionResult, WebCrawlerConfig } from '../types/web-crawler.type.js';
import { WebCrawlerConverterFactory } from './web-crawler-converter.class.js';

/** 사람 브라우저에서 돌린 추출 스크립트가 내는 JSON이다 — 수집(`dataKey`)별로 행 목록, 행은 칸(`dataKey`) → 원본 값이다. */
export interface HumanBrowserPayload {
  /** 스크립트를 돌린 페이지 주소(`location.href`). 어디서 모은 것인지 남긴다. */
  url?: string;
  collections: Record<string, Record<string, string>[]>;
}

/** 받은 JSON이 {@link HumanBrowserPayload} 꼴이 아닐 때 던진다. */
export class HumanBrowserPayloadError extends Error {
  override readonly name = 'HumanBrowserPayloadError';
}

/**
 * 사람 브라우저(클로드 크롬 등)의 페이지 안에서 **한 번 돌리면** 설정의 선택자로 행 전부를 {@link HumanBrowserPayload} JSON으로 내는 스크립트를 만든다.
 * 같은 설정의 선택자·값 규칙(TEXT·HTML·IMAGE·LINK·FILE, 속성 선택자, `THIS`)을 쓴다 — 서버가 브라우저로 모으는 것과 같은 값이 나온다.
 * 🔴 사람이 이미 그 페이지(로그인·펼치기·스크롤까지 끝낸 상태)를 보고 있을 때 돌리는 것이므로 매크로·페이지네이션·후속 수집은 하지 않는다.
 * 스크립트는 평가식 하나(`(() => {...})()`)이고 값을 돌려준다 — 외부 요청·저장은 없다.
 */
export function buildExtractionScript(config: Pick<WebCrawlerConfig, 'collectionConfigs'>): string {
  const plan = config.collectionConfigs.map((collection) => ({
    dataKey: collection.dataKey,
    selector: collection.selector,
    specs: collection.extractionSpecs.map((spec) => ({ key: spec.dataKey, selector: spec.selector, type: spec.contentType, mode: spec.attributeSelectorMode ?? null })),
  }));
  return `(() => {
  const plan = ${JSON.stringify(plan)};
  const attrPattern = new RegExp(${JSON.stringify(ATTRIBUTE_SELECTOR_PATTERN.source)});
  const value = (el, type) => {
    if (type === 'TEXT') return (el.textContent || '').trim();
    if (type === 'HTML') return (el.innerHTML || '').trim();
    if (type === 'IMAGE') return el.src || '';
    if (type === 'FILE' || type === 'LINK') return el.href || '';
    return '';
  };
  const extract = (node, spec) => {
    if (spec.mode === 'PARENT') return node.getAttribute(spec.selector) || '';
    if (spec.mode === 'SELF' && attrPattern.test(spec.selector)) {
      const name = (spec.selector.match(attrPattern) || [])[1];
      const el = name ? node.querySelector(spec.selector) : null;
      return el ? el.getAttribute(name) || '' : '';
    }
    const el = spec.selector === 'THIS' ? node : node.querySelector(spec.selector);
    return el ? value(el, spec.type) : '';
  };
  const collections = {};
  for (const c of plan) {
    collections[c.dataKey] = Array.from(document.querySelectorAll(c.selector))
      .filter((node) => (node.innerHTML || '').trim() !== '')
      .map((node) => Object.fromEntries(c.specs.map((s) => [s.key, extract(node, s)])));
  }
  return JSON.stringify({ url: location.href, collections });
})()`;
}

/**
 * 사람 브라우저가 낸 JSON을 서버가 모은 것과 같은 {@link CollectionResult}로 바꾼다 — 설정의 `converter`(다듬기)가 같이 적용되고,
 * 그다음 꼴 검사·결과 만들기는 서버 수집과 같은 길을 탄다. 모양이 틀리면 {@link HumanBrowserPayloadError}.
 */
export function payloadToCollections(config: Pick<WebCrawlerConfig, 'collectionConfigs'>, payload: unknown): CollectionResult[] {
  if (typeof payload !== 'object' || payload === null || typeof (payload as HumanBrowserPayload).collections !== 'object' || (payload as HumanBrowserPayload).collections === null) {
    throw new HumanBrowserPayloadError('추출 JSON은 {"collections": {"<dataKey>": [행…]}} 꼴이어야 한다');
  }
  const { collections } = payload as HumanBrowserPayload;
  const converter = new WebCrawlerConverterFactory();
  return config.collectionConfigs.map((collection) => {
    const rows = collections[collection.dataKey];
    if (!Array.isArray(rows)) throw new HumanBrowserPayloadError(`수집 「${collection.dataKey}」의 행 목록이 없다`);
    return {
      dataName: collection.dataName,
      dataKey: collection.dataKey,
      createdAt: new Date(),
      contentType: collection.contentType,
      extractions: rows.map((row, index) => {
        if (typeof row !== 'object' || row === null) throw new HumanBrowserPayloadError(`수집 「${collection.dataKey}」 ${index + 1}번째 행이 객체가 아니다`);
        return collection.extractionSpecs.map((spec) => {
          const raw = (row as Record<string, unknown>)[spec.dataKey];
          return createExtractionResult(spec, typeof raw === 'string' ? raw : raw === undefined || raw === null ? '' : String(raw), converter);
        });
      }),
    } satisfies CollectionResult;
  });
}
