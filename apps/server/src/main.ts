#!/usr/bin/env node
/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { App } from './app.js';
import { startHttpServer } from './http-server.js';
import { createCrawlerMcpServer } from './mcp-server.js';
import { redirectConsoleToStderr } from './stdio-guard.js';

/** HTTP 포트 기본값이다. `CRAWLER_PORT` → `HIVE_APP_PORT` → 이 값. */
export const DEFAULT_PORT = 4810;

const USAGE = `사용법: autocast-crawler <serve|mcp> [--with-http]
  serve          127.0.0.1 HTTP 서버만 띄운다(기본)
  mcp            stdio MCP 서버를 띄운다(stdout은 프로토콜 전용)
  mcp --with-http  stdio MCP와 HTTP를 한 프로세스로 띄운다(하이브 앱)`;

async function main(argv: string[]): Promise<void> {
  const [command = 'serve', ...flags] = argv;
  if (command !== 'serve' && command !== 'mcp') {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  // 🔴 stdio MCP는 stdout이 프로토콜 전용이다 — 무엇이 console.info를 써도 stderr로 간다.
  if (command === 'mcp') redirectConsoleToStderr();
  const env = process.env;
  const port = Number(env.CRAWLER_PORT ?? env.HIVE_APP_PORT ?? DEFAULT_PORT);
  const app = new App({ env });
  console.error(`데이터 폴더: ${app.dataDir}`);
  // 보존 기간이 지난 결과·휘발 시간이 지난 결과를 시작할 때와 한 시간마다 치운다.
  app.sweep();
  setInterval(() => app.sweep(), 60 * 60 * 1000).unref();

  // 🔴 앱 화면은 하이브가 포트를 줄 때(`HIVE_APP_PORT`)만 뜬다 — 하이브 밖 혼자 실행은 화면 없이 그대로다.
  const ui = env.HIVE_APP_PORT?.trim() ? { origin: env.HIVE_APP_ORIGIN?.trim() } : undefined;
  const http = command === 'serve' || flags.includes('--with-http') ? await startHttpServer(app, port, undefined, ui) : undefined;
  if (command === 'mcp') await createCrawlerMcpServer(app).connect(new StdioServerTransport());

  let closing = false;
  const shutdown = (): void => {
    if (closing) return;
    closing = true;
    void (async () => {
      await http?.close();
      await app.close();
      process.exit(0);
    })();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // stdio MCP는 호스트가 stdin을 닫으면 끝난다.
  if (command === 'mcp') process.stdin.on('end', shutdown);
}

await main(process.argv.slice(2));
