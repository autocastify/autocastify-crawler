#!/usr/bin/env node
/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-12
 */
import { runMcpServer } from '@autocast/crawler-kit/mcp-http';
import { createExtractMcpServer } from '../mcp/extract-mcp-server.js';

/**
 * ⚠️ **표면 설정 카탈로그를 적용하지 않는다.** 엔진은 다른 패키지와 달리
 * `<app>-config.catalog.ts`가 없고 CLI도 `AUTOCAST_EXTRACT_CORPUS_DIR`를 환경에서 직접 읽는다 —
 * 여기서만 카탈로그를 붙이면 CLI와 MCP가 설정을 다른 곳에서 읽게 된다. 카탈로그 도입은 엔진
 * 전체를 표면 설정 계층에 올리는 별 작업이다.
 */
await runMcpServer(createExtractMcpServer);
