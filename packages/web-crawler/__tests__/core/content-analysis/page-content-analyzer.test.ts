/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
import { describe, expect, it, jest } from '@jest/globals';
import type { StructuredLanguageModelClient } from '../../../src/ai/structured-model-client.js';
import { analyzePageContent } from '../../../src/core/content-analysis/page-content-analyzer.js';
import type { CrawlerBrowser, CrawlerPage } from '../../../src/core/browser-port.js';

interface AiCandidate {
  pageType: string;
  pageTypeConfidence: number;
  contentArea: { selector: string; confidence: number };
  fields: Array<{ dataKey: string; selector: string; contentType: string; confidence: number }>;
}

function createFakePage(options: { finalUrl: string; selectorNodes: Record<string, string[]> }): CrawlerPage {
  return {
    content: async () => '<html><body></body></html>',
    evaluate: async () => ({
      documentTitle: '테스트',
      openGraph: {},
      jsonLd: [],
      signals: [],
    }),
    evaluateAll: async (selector: string, fn: (nodes: unknown[]) => unknown) => {
      const nodes = (options.selectorNodes[selector] ?? []).map((text) => ({ textContent: text }));
      return fn(nodes);
    },
    goto: async () => {},
    url: () => options.finalUrl,
    setRequestGuard: async () => {},
    setDefaultNavigationTimeout: () => {},
    setDefaultTimeout: () => {},
    close: async () => {},
  } as unknown as CrawlerPage;
}

function createFakeBrowser(page: CrawlerPage) {
  const newPage = jest.fn(async () => page);
  return { browser: { newPage, close: async () => {} } as unknown as CrawlerBrowser, newPage };
}

function createFakeAiClient(candidate: AiCandidate | AiCandidate[]) {
  const candidates = Array.isArray(candidate) ? candidate : [candidate];
  const generate = jest.fn(async (request: { prompt: string }) => {
    void request;
    return candidates.shift() ?? candidates.at(-1) ?? candidate as AiCandidate;
  });
  return { aiClient: { generate } as unknown as StructuredLanguageModelClient, generate };
}

describe('analyzePageContent', () => {
  it('안전하지 않은 URL이면 브라우저와 AI를 호출하지 않고 예외를 던진다', async () => {
    const page = createFakePage({ finalUrl: 'http://127.0.0.1/', selectorNodes: {} });
    const { browser, newPage } = createFakeBrowser(page);
    const { aiClient, generate } = createFakeAiClient({
      pageType: 'OTHER',
      pageTypeConfidence: 0,
      contentArea: { selector: 'body', confidence: 0 },
      fields: [],
    });

    await expect(analyzePageContent(browser, 'http://127.0.0.1/', { aiClient, model: 'test-model' })).rejects.toThrow(
      'Private network URLs are not allowed',
    );
    expect(newPage).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it('정상 흐름에서 콘텐츠 영역과 필드 후보를 실제 DOM 매칭 결과와 함께 반환한다', async () => {
    const page = createFakePage({
      finalUrl: 'https://8.8.8.8/articles/1',
      selectorNodes: {
        'main.article': ['컨테이너'],
        'h1.title': ['제목입니다'],
        '.body': ['본문 내용입니다.'],
      },
    });
    const { browser } = createFakeBrowser(page);
    const { aiClient } = createFakeAiClient({
      pageType: 'ARTICLE',
      pageTypeConfidence: 0.9,
      contentArea: { selector: 'main.article', confidence: 0.95 },
      fields: [
        { dataKey: 'title', selector: 'h1.title', contentType: 'TEXT', confidence: 0.9 },
        { dataKey: 'body', selector: '.body', contentType: 'TEXT', confidence: 0.85 },
      ],
    });

    const result = await analyzePageContent(browser, 'https://8.8.8.8/a?x=1', {
      aiClient,
      model: 'test-model',
    });

    expect(result.url).toBe('https://8.8.8.8/a?x=1');
    expect(result.finalUrl).toBe('https://8.8.8.8/articles/1');
    expect(result.pageType).toBe('ARTICLE');
    expect(result.contentArea).toEqual({ selector: 'main.article', confidence: 0.95 });
    expect(result.fields).toEqual([
      {
        dataKey: 'title',
        selector: 'h1.title',
        contentType: 'TEXT',
        confidence: 0.9,
        matchCount: 1,
        sampleValues: ['제목입니다'],
        warnings: [],
      },
      {
        dataKey: 'body',
        selector: '.body',
        contentType: 'TEXT',
        confidence: 0.85,
        matchCount: 1,
        sampleValues: ['본문 내용입니다.'],
        warnings: [],
      },
    ]);
    expect(result.model).toBe('test-model');
    expect(typeof result.analyzedAt).toBe('string');
  });

  it('selector가 매칭되지 않아도 예외 없이 경고와 함께 결과에 포함한다', async () => {
    const page = createFakePage({
      finalUrl: 'https://8.8.8.8/p',
      selectorNodes: { 'main.article': ['컨테이너'] },
    });
    const { browser } = createFakeBrowser(page);
    const { aiClient } = createFakeAiClient({
      pageType: 'OTHER',
      pageTypeConfidence: 0.5,
      contentArea: { selector: 'main.article', confidence: 0.7 },
      fields: [{ dataKey: 'missing', selector: '.does-not-exist', contentType: 'TEXT', confidence: 0.5 }],
    });

    const result = await analyzePageContent(browser, 'https://8.8.8.8/p', { aiClient, model: 'test-model' });

    expect(result.fields[0]).toEqual({
      dataKey: 'missing',
      selector: '.does-not-exist',
      contentType: 'TEXT',
      confidence: 0.5,
      matchCount: 0,
      sampleValues: [],
      warnings: ['일치하는 요소가 없습니다'],
    });
  });

  it('과도하게 많이 매칭되는 selector는 경고를 포함한다', async () => {
    const manyTexts = Array.from({ length: 60 }, (_, index) => `항목${index}`);
    const page = createFakePage({
      finalUrl: 'https://8.8.8.8/list',
      selectorNodes: { 'main.article': ['컨테이너'], '.item': manyTexts },
    });
    const { browser } = createFakeBrowser(page);
    const { aiClient } = createFakeAiClient({
      pageType: 'LISTING',
      pageTypeConfidence: 0.6,
      contentArea: { selector: 'main.article', confidence: 0.7 },
      fields: [{ dataKey: 'items', selector: '.item', contentType: 'TEXT', confidence: 0.6 }],
    });

    const result = await analyzePageContent(browser, 'https://8.8.8.8/list', { aiClient, model: 'test-model' });

    expect(result.fields[0].matchCount).toBe(60);
    expect(result.fields[0].warnings).toContain('과도하게 많은 요소와 일치합니다');
  });

  it('contentArea selector가 매칭되지 않으면 confidence를 0으로 낮춘다', async () => {
    const page = createFakePage({
      finalUrl: 'https://8.8.8.8/p',
      selectorNodes: {},
    });
    const { browser } = createFakeBrowser(page);
    const { aiClient, generate } = createFakeAiClient({
      pageType: 'OTHER',
      pageTypeConfidence: 0.4,
      contentArea: { selector: '.unmatched-area', confidence: 0.8 },
      fields: [],
    });

    const result = await analyzePageContent(browser, 'https://8.8.8.8/p', { aiClient, model: 'test-model' });

    expect(result.contentArea).toEqual({ selector: '.unmatched-area', confidence: 0 });
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it('첫 contentArea selector가 매칭되지 않으면 실제 selector 힌트로 한 번 보정한다', async () => {
    const page = createFakePage({
      finalUrl: 'https://8.8.8.8/articles/1',
      selectorNodes: { '#article-body': ['충분한 실제 본문'] },
    });
    const { browser } = createFakeBrowser(page);
    const { aiClient, generate } = createFakeAiClient([
      {
        pageType: 'ARTICLE',
        pageTypeConfidence: 0.8,
        contentArea: { selector: '.hallucinated', confidence: 0.9 },
        fields: [],
      },
      {
        pageType: 'ARTICLE',
        pageTypeConfidence: 0.9,
        contentArea: { selector: '#article-body', confidence: 0.95 },
        fields: [],
      },
    ]);

    const result = await analyzePageContent(browser, 'https://8.8.8.8/articles/1', {
      aiClient,
      model: 'test-model',
    });

    expect(result.contentArea).toEqual({ selector: '#article-body', confidence: 0.95 });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[1]?.[0].prompt).toContain('.hallucinated');
  });
});
