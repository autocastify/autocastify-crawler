/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-30
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createExtractMcpServer } from '../../src/mcp/extract-mcp-server.js';

describe('autocast-extract MCP 도구 등급·서버 안내', () => {
  let client: Client;

  beforeAll(async () => {
    const server = createExtractMcpServer();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test-client', version: '1.0.0' });
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  });

  it('tools/list의 모든 도구에 readOnlyHint가 있다', async () => {
    const { tools } = await client.listTools();

    expect(tools.length).toBeGreaterThan(0);
    const missing = tools
      .filter((tool) => typeof tool.annotations?.readOnlyHint !== 'boolean')
      .map((tool) => tool.name);
    expect(missing).toEqual([]);
  });

  it('initialize 결과에 서버 안내(instructions)가 있다', () => {
    expect(client.getInstructions()).toEqual(expect.stringContaining('언제'));
  });

  it('쓰기 요청(POST·PUT·PATCH·DELETE)을 부르는 도구는 읽기 전용이 아니다 — 조회용 POST만 예외', () => {
    const readQueryPost = new Set<string>([]);
    const source = readFileSync(join(process.cwd(), 'src/mcp/extract-mcp-server.ts'), 'utf8');
    const offenders = source
      .split('server.registerTool(')
      .slice(1)
      .filter(
        (block) =>
          /readOnlyHint: true/.test(block.slice(0, 400)) && /method:\s*'(?:POST|PUT|PATCH|DELETE)'/.test(block),
      )
      .map((block) => /'([a-z_0-9]+)'/.exec(block)![1]!)
      .filter((name) => !readQueryPost.has(name));
    expect(offenders).toEqual([]);
  });
});
