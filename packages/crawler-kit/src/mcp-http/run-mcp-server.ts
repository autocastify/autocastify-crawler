/**
 * @author Seok Kyun. Choi.
 * @since 2026-11-08
 */
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { runWithCaller } from '../common/http.js';

/** MCP 서버 인스턴스에서 이 모듈이 쓰는 부분이다. */
export interface McpServerLike {
  connect(transport: Transport): Promise<void>;
  close(): Promise<void>;
}

/** {@link runMcpServer} 옵션이다. */
export interface RunMcpServerOptions {
  env?: NodeJS.ProcessEnv;
  /** 로그를 쓸 곳이다. 기본은 stderr(stdio 모드에서 stdout은 프로토콜 전용이다). */
  log?: (message: string) => void;
}

/** HTTP 모드로 뜬 서버의 정리 손잡이다. */
export interface McpHttpHandle {
  /** 열린 연결을 끊고 포트를 닫는다. */
  close(): Promise<void>;
}

/** HTTP 모드에서 호출자 세션 id를 받는 요청 헤더다. */
export const MCP_CALLER_HEADER = 'x-hive-session-id';

/** HTTP 모드의 MCP 끝점 경로다. */
export const MCP_HTTP_PATH = '/mcp';

/**
 * MCP 서버 진입점 공용 부트다.
 * `AUTOCAST_MCP_HTTP_PORT`가 없으면 stdio로 한 번 연결한다(세션이 자식 프로세스로 띄우는 기존 방식).
 * 있으면 `127.0.0.1:<포트>`에서 streamable HTTP(무상태)로 서비스한다 — 요청마다 서버 인스턴스를 새로 만들므로
 * 프로세스를 다시 띄워도 클라이언트 세션이 끊기지 않고, 여러 Claude 세션이 프로세스 하나를 공유한다.
 * 요청 헤더 {@link MCP_CALLER_HEADER}가 있으면 그 요청이 앱으로 보내는 호출자 헤더를 그 값으로 바꾼다
 * (치환되지 않은 `${…}` 리터럴은 무시한다).
 * HTTP 모드이면 서버를 닫는 {@link McpHttpHandle}을, stdio 모드이면 `undefined`를 돌려준다.
 */
export async function runMcpServer(createServer: () => McpServerLike, options: RunMcpServerOptions = {}): Promise<McpHttpHandle | undefined> {
  const env = options.env ?? process.env;
  const port = Number(env.AUTOCAST_MCP_HTTP_PORT);
  if (!env.AUTOCAST_MCP_HTTP_PORT || !Number.isInteger(port) || port <= 0) {
    await createServer().connect(new StdioServerTransport());
    return undefined;
  }
  const log = options.log ?? ((message: string) => console.error(message));
  const http = createHttpServer((req, res) => {
    handle(createServer, port, req, res).catch((error: unknown) => {
      log(`MCP 요청 처리 실패: ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent) respond(res, 500, { jsonrpc: '2.0', error: { code: -32603, message: 'internal error' }, id: null });
      else res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, '127.0.0.1', () => resolve());
  });
  log(`MCP HTTP 서버 시작 127.0.0.1:${port}${MCP_HTTP_PATH}`);
  return {
    close: () =>
      new Promise<void>((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      }),
  };
}

/**
 * 이 끝점이 받는 Host 값이다. DNS rebinding(공격자 도메인이 127.0.0.1로 풀리는 경우)은
 * Host가 공격자 도메인으로 오므로 이 두 값만 허용하면 막힌다.
 */
function allowedHosts(port: number): string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`];
}

async function handle(createServer: () => McpServerLike, port: number, req: IncomingMessage, res: ServerResponse): Promise<void> {
  // 브라우저가 보낸 요청(Origin 있음)과 허용 목록 밖의 Host는 호출자 헤더를 읽기 전에 거절한다.
  if (req.headers.origin !== undefined || !allowedHosts(port).includes(req.headers.host ?? '')) {
    return respond(res, 403, { jsonrpc: '2.0', error: { code: -32000, message: 'forbidden' }, id: null });
  }
  const path = (req.url ?? '').split('?')[0];
  if (path === '/health') return respond(res, 200, { ok: true });
  if (path !== MCP_HTTP_PATH) return respond(res, 404, { error: 'not found' });
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return respond(res, 405, { jsonrpc: '2.0', error: { code: -32000, message: 'method not allowed' }, id: null });
  }
  const body: unknown = JSON.parse(await readBody(req));
  const server = createServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    enableDnsRebindingProtection: true,
    allowedHosts: allowedHosts(port),
    allowedOrigins: [],
  });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  const header = req.headers[MCP_CALLER_HEADER];
  const raw = (Array.isArray(header) ? header[0] : header)?.trim();
  const caller = raw && !raw.startsWith('${') ? raw : undefined;
  await runWithCaller(caller, () => transport.handleRequest(req, res, body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function respond(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(payload));
}
