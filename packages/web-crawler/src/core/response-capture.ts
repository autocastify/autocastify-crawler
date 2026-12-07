/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-25
 */
import type { CapturedResponse, CaptureResponsesSpec } from '../types/web-crawler.type.js';
import type { CrawlerPage } from './browser-port.js';

const DEFAULT_MAX_COUNT = 5;

/** 페이지가 받는 응답 중 주소가 맞는 JSON 본문을 모은다. 이동하기 전에 붙여야 한다. */
export interface ResponseCapture {
  /** 지금까지 맞은 응답의 본문을 기다려 JSON인 것만 돌려준다. */
  collect(): Promise<CapturedResponse[]>;
}

/**
 * 🔴 **본문은 맞는 순간 읽기 시작한다.** 나중에 읽으면 페이지가 이동하면서 본문이 사라진다.
 * 읽지 못하거나 JSON이 아닌 응답은 조용히 버린다 — 수집은 보조 기능이라 크롤을 깨지 않는다.
 */
export function startResponseCapture(page: CrawlerPage, spec: CaptureResponsesSpec): ResponseCapture {
  const pattern = new RegExp(spec.urlPattern);
  const maxCount = spec.maxCount ?? DEFAULT_MAX_COUNT;
  const pending: Promise<CapturedResponse | null>[] = [];

  page.onResponse((response) => {
    if (pending.length >= maxCount || !pattern.test(response.url())) return;
    pending.push(
      response
        .text()
        .then((text): CapturedResponse => ({ url: response.url(), status: response.status(), body: JSON.parse(text) as unknown }))
        .catch(() => null),
    );
  });

  return {
    collect: async () => (await Promise.all(pending)).filter((item): item is CapturedResponse => item !== null),
  };
}
