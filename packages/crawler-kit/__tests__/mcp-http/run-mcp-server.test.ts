/**
 * @author Seok Kyun. Choi.
 * @since 2026-11-08
 */
import { request as httpRequest } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { fetchJson } from '../../src/common/http.js';
import { OutboundGate, setOutboundGate } from '../../src/outbound/outbound-gate.js';
import { runMcpServer, type McpHttpHandle } from '../../src/mcp-http/run-mcp-server.js';

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createNetServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

describe('runMcpServer HTTP 모드', () => {
  const originalFetch = globalThis.fetch;
  const started: McpHttpHandle[] = [];
  const start = async (...args: Parameters<typeof runMcpServer>) => {
    const handle = await runMcpServer(...args);
    if (handle) started.push(handle);
  };
  afterEach(async () => {
    await Promise.all(started.splice(0).map((handle) => handle.close()));
    globalThis.fetch = originalFetch;
    setOutboundGate(undefined);
  });

  it('요청마다 도구를 부르고, 호출자 헤더를 요청 값으로 바꾸며, 치환 안 된 리터럴은 무시한다', async () => {
    setOutboundGate(new OutboundGate({ isInternal: () => true }));
    delete process.env.HIVE_SESSION_ID;
    const seen: string[] = [];
    globalThis.fetch = (async (url: string | URL, init: RequestInit & { headers: Record<string, string> }) => {
      if (!String(url).startsWith('http://127.0.0.1:1/')) return originalFetch(url, init);
      seen.push(init.headers['x-autocastify-caller']);
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    const create = () => {
      const server = new McpServer({ name: 'test', version: '1' });
      server.registerTool('ping', { description: 'ping' }, async () => {
        await fetchJson('http://127.0.0.1:1/x');
        return { content: [{ type: 'text', text: 'pong' }] };
      });
      return server;
    };
    const port = await freePort();
    await start(create, { env: { AUTOCAST_MCP_HTTP_PORT: String(port) } as NodeJS.ProcessEnv, log: () => undefined });

    for (const header of ['sess-a', '${HIVE_SESSION_ID}']) {
      const client = new Client({ name: 'c', version: '1' });
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { 'x-hive-session-id': header } } }));
      expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['ping']);
      const result = await client.callTool({ name: 'ping', arguments: {} });
      expect(result.content).toEqual([{ type: 'text', text: 'pong' }]);
      await client.close();
    }
    expect(seen[0]).toBe('sess-a');
    expect(seen[1]).toBe('cli');
    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
    expect((await fetch(`http://127.0.0.1:${port}/mcp`)).status).toBe(405);
  });

  it('허용 밖 Host나 Origin이 있는 요청은 403, 정상 Host는 통과한다', async () => {
    const port = await freePort();
    await start(() => new McpServer({ name: 'test', version: '1' }), {
      env: { AUTOCAST_MCP_HTTP_PORT: String(port) } as NodeJS.ProcessEnv,
      log: () => undefined,
    });
    const status = (headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const req = httpRequest({ host: '127.0.0.1', port, path: '/health', headers }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        req.on('error', reject);
        req.end();
      });
    expect(await status({})).toBe(200);
    expect(await status({ host: `localhost:${port}` })).toBe(200);
    expect(await status({ host: `evil.example:${port}` })).toBe(403);
    expect(await status({ host: '127.0.0.1' })).toBe(403);
    expect(await status({ origin: 'https://evil.example' })).toBe(403);
  });
});
