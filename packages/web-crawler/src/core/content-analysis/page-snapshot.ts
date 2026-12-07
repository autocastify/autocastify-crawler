/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
import type { CrawlerPage } from '../browser-port.js';

/** AI 콘텐츠 분석 입력으로 쓰는 축약 페이지 자료다. 원문 전체가 아니라 크기 제한된 신호만 담는다. */
export interface PageSnapshot {
  documentTitle: string;
  compactHtml: string;
  openGraph: Record<string, string>;
  jsonLd: string[];
  signals: Array<{
    selector: string;
    tag: string;
    role: string | null;
    ariaLabel: string | null;
    textLength: number;
    text: string;
  }>;
}

/** script·style·주석을 제거하고 길이를 제한해 렌더링된 HTML을 축약한다. */
export const compactHtml = (html: string): string =>
  html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<!--([\s\S]*?)-->/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 60_000);

const NAVIGATION_RETRIES = 3;
const NAVIGATION_SETTLE_MS = 500;

/** 화면이 자바스크립트로 이동하는 중이면 evaluate가 이 메시지로 깨진다 — 이동이 끝난 뒤 다시 하면 되는 오류다. */
const isNavigationInterruption = (error: unknown): boolean =>
  error instanceof Error && /Execution context was destroyed|Cannot find context with specified id|Inspected target navigated or closed/i.test(error.message);

/**
 * 화면 평가를 이동 중 끊김에서 지킨다. 리다이렉트·자바스크립트 이동 중에 `page.evaluate`가 깨지면 잠시 기다렸다가 처음부터 다시 한다
 * (최대 {@link NAVIGATION_RETRIES}번). 다른 오류는 그대로 던진다.
 */
export const retryWhileNavigating = async <T>(operation: () => Promise<T>): Promise<T> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= NAVIGATION_RETRIES || !isNavigationInterruption(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, NAVIGATION_SETTLE_MS * (attempt + 1)));
    }
  }
};

/** 렌더링이 끝난 페이지에서 축약 DOM, Open Graph, JSON-LD와 의미 있는 노드 시그널을 수집한다. 이동 중이면 끝난 뒤 다시 읽는다. */
export const capturePageSnapshot = async (page: CrawlerPage): Promise<PageSnapshot> => retryWhileNavigating(() => readPageSnapshot(page));

const readPageSnapshot = async (page: CrawlerPage): Promise<PageSnapshot> => {
  const html = await page.content();
  const pageSignals = await page.evaluate(() => ({
    documentTitle: document.title,
    openGraph: Object.fromEntries(
      Array.from(document.querySelectorAll<HTMLMetaElement>('meta[property^="og:"]'))
        .slice(0, 20)
        .map((element) => [element.getAttribute('property') ?? '', element.content.slice(0, 500)]),
    ),
    jsonLd: Array.from(document.querySelectorAll<HTMLScriptElement>('script[type="application/ld+json"]'))
      .slice(0, 5)
      .map((element) => (element.textContent ?? '').trim().slice(0, 5_000)),
    signals: Array.from(document.querySelectorAll<HTMLElement>('main, article, section, h1, h2, [role="main"]'))
      .filter((element) => !element.closest('header, nav, aside, footer, [aria-hidden="true"]'))
      .map((element) => ({ element, fullText: (element.textContent ?? '').trim().replace(/\s+/g, ' ') }))
      .filter(({ fullText }) => fullText.length > 0)
      .sort((left, right) => right.fullText.length - left.fullText.length)
      .slice(0, 24)
      .map(({ element, fullText }) => {
        const tag = element.tagName.toLowerCase();
        const selector = element.id
          ? `#${CSS.escape(element.id)}`
          : `${tag}${Array.from(element.classList)
              .slice(0, 3)
              .map((className) => `.${CSS.escape(className)}`)
              .join('')}`;
        return {
          selector,
          tag,
          role: element.getAttribute('role'),
          ariaLabel: element.getAttribute('aria-label'),
          textLength: fullText.length,
          text: fullText.slice(0, 240),
        };
      }),
  }));
  return { ...pageSignals, compactHtml: compactHtml(html).slice(0, 4_000) };
};
