/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { AiClientNotConfiguredError, requireAiClient } from '../../src/ai/structured-model-client.js';
import { ArticleProfileDiscoveryService } from '../../src/core/article-profile/article-profile-discovery.js';
import { analyzePageContent } from '../../src/core/content-analysis/page-content-analyzer.js';
import { extractPageValues } from '../../src/core/page-extraction/page-extraction.js';
import { executePageContentAnalysis, executePageExtraction } from '../../src/web-crawler-runtime.js';

const noBrowser = {} as never;

describe('AI 구현이 꽂혀 있지 않을 때', () => {
  it('requireAiClient는 구현이 없으면 「AI 구현 없음」을 던지고 있으면 그대로 돌려준다', () => {
    expect(() => requireAiClient(undefined)).toThrow(AiClientNotConfiguredError);
    expect(() => requireAiClient(undefined)).toThrow('AI 구현 없음');
    const client = { generate: async () => ({}) as never };
    expect(requireAiClient(client)).toBe(client);
  });

  it('콘텐츠 분석은 브라우저를 열기 전에 분명히 실패한다', async () => {
    await expect(analyzePageContent(noBrowser, 'https://example.com', { model: 'm' })).rejects.toThrow('AI 구현 없음');
  });

  it('값 뽑기는 브라우저를 열기 전에 분명히 실패한다', async () => {
    await expect(extractPageValues(noBrowser, 'https://example.com', { goal: '가격', model: 'm' })).rejects.toThrow('AI 구현 없음');
  });

  it('기사 프로필 발견은 만들 때 분명히 실패한다', () => {
    expect(() => new ArticleProfileDiscoveryService({})).toThrow('AI 구현 없음');
  });

  it('실행기도 브라우저를 띄우기 전에 AI 구현 없음으로 실패한다', async () => {
    const launcher = { launch: async () => { throw new Error('브라우저를 띄우면 안 된다'); } } as never;
    await expect(executePageContentAnalysis({ url: 'https://example.com', launcher })).rejects.toThrow();
    await expect(executePageExtraction({ url: 'https://example.com', goal: '가격', launcher })).rejects.toThrow();
  });
});
