#!/usr/bin/env bash
# 하이브 앱 시작 스크립트 — 하이브가 주는 환경 값(HIVE_APP_*)을 서버의 일반 설정으로 잇고 stdio MCP + HTTP를 한 프로세스로 띄운다.
# 서버 코드는 하이브 이름을 모른다 대신 HIVE_APP_DATA·HIVE_APP_PORT·HIVE_APP_API·HIVE_APP_TOKEN을 일반 환경 값으로 읽는다.
# 설치 전에 `pnpm install && pnpm build`가 끝나 있어야 한다.
set -euo pipefail
cd "$(dirname "$0")/.."
exec node apps/server/dist/main.js mcp --with-http
