/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-12
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createExtractMcpServer } from '../../src/mcp/extract-mcp-server.js';
import type { AnalyzeUrlInput, AnalyzeUrlResult } from '../../src/analyze/analyze-url.js';

const RESULT: AnalyzeUrlResult = {
  requestedUrl: 'https://news.test/article/1',
  finalUrl: 'https://news.test/article/1',
  redirectChain: [],
  statusCode: 200,
  fingerprint: 'news.test|/article/:n|abc123',
  pageState: { verdict: 'ON_TARGET', reason: '본문 1200자' },
  failClosed: false,
  fields: [
    {
      key: 'title',
      fieldType: 'TITLE',
      strategy: 'STRUCTURAL_HEURISTIC',
      confidence: 0.9,
      rationale: 'og:title',
      runtimeAi: false,
      alternatives: [],
      sampleValues: ['제목'],
    },
  ],
  unplanned: [],
  noiseRegions: ['nav'],
  runtimeAiCalls: 0,
  planComplete: true,
  analyzerVersion: 22,
  analyzedAt: '2026-09-12T00:00:00.000Z',
};

async function connect(analyze: (input: AnalyzeUrlInput) => Promise<AnalyzeUrlResult>) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createExtractMcpServer({ analyzeUrl: analyze });
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

describe('autocast-extract MCP — 크롤러의 crawler_analyze_page를 대체한다', () => {
  it('extract_analyze_page를 노출한다', async () => {
    const client = await connect(async () => RESULT);

    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain('extract_analyze_page');
  });

  it('🔴 쓰기 도구를 노출하지 않는다 — 코퍼스·계획은 되살릴 수 없는 자산이다', async () => {
    const client = await connect(async () => RESULT);

    const { tools } = await client.listTools();
    // 저장·삭제를 뜻하는 이름이 하나도 없어야 한다.
    for (const tool of tools) {
      expect(tool.name).not.toMatch(/create|save|delete|remove|propose|update/u);
    }
  });

  it('분석 결과를 그대로 낸다 — 🔴 AI 호출 0회가 응답에 실린다', async () => {
    const client = await connect(async () => RESULT);

    const response = await client.callTool({
      name: 'extract_analyze_page',
      arguments: { url: 'https://news.test/article/1' },
    });

    const content = response.content as { type: string; text: string }[];
    const parsed = JSON.parse(content[0]!.text) as AnalyzeUrlResult;
    expect(parsed.runtimeAiCalls).toBe(0);
    expect(parsed.fields[0]?.key).toBe('title');
  });

  it('URL 템플릿 인자를 그대로 넘긴다', async () => {
    let seen: AnalyzeUrlInput | undefined;
    const client = await connect(async (input) => {
      seen = input;
      return RESULT;
    });

    await client.callTool({
      name: 'extract_analyze_page',
      arguments: { url: 'https://news.test/search?q=${keyword}', args: { keyword: '엔진' } },
    });

    expect(seen?.args).toEqual({ keyword: '엔진' });
  });

  it('🔴 접근 계획의 모르는 키는 거절한다 — 통짜 record가 아니다', async () => {
    const client = await connect(async () => RESULT);

    const response = await client.callTool({
      name: 'extract_analyze_page',
      arguments: { url: 'https://news.test/a', accessPlan: { 오타키: true } },
    });

    expect(response.isError).toBe(true);
  });

  it('부분 뷰포트도 받아 기본값으로 채운다 — HTTP 표면과 같은 함수를 쓴다', async () => {
    let seen: AnalyzeUrlInput | undefined;
    const client = await connect(async (input) => {
      seen = input;
      return RESULT;
    });

    await client.callTool({
      name: 'extract_analyze_page',
      arguments: { url: 'https://news.test/a', accessPlan: { viewport: { width: 800 } } },
    });

    // 🔴 스키마 결과를 그대로 넘기면 height가 없어 표면마다 다른 조건으로 페이지가 뜬다.
    expect(seen?.accessPlan?.viewport?.width).toBe(800);
    expect(seen?.accessPlan?.viewport?.height).toBeGreaterThan(0);
  });
});
