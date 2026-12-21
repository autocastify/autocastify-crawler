/**
 * @author Seok Kyun. Choi.
 * @since 2026-08-10
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { outboundFetch } from '../outbound/outbound-gate.js';

/** 도메인 API가 비-2xx로 응답했을 때 던진다. 상태 코드와 응답 본문을 보존한다. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

const callerStore = new AsyncLocalStorage<string>();

/** `caller`가 있으면 `fn` 안의 모든 앱 호출이 그 값을 호출자 헤더로 보낸다. 프로세스 하나가 여러 세션을 대신할 때(MCP HTTP 모드) 쓴다. */
export function runWithCaller<T>(caller: string | undefined, fn: () => T): T {
  return caller ? callerStore.run(caller, fn) : fn();
}

/** 호출자 헤더 값을 정한다 — {@link runWithCaller} 값, 없으면 호출자 id 환경변수(`AUTOCAST_CALLER_ID`), 없으면 프로세스 종류(`AUTOCAST_CALLER_KIND`, 기본 `cli`). */
function callerValue(): string {
  const env = typeof process === 'undefined' ? {} : process.env;
  return callerStore.getStore() || env.AUTOCAST_CALLER_ID?.trim() || env.AUTOCAST_CALLER_KIND?.trim() || 'cli';
}

/**
 * 프로세스 환경에 행위자 서명(`AUTOCAST_ACTOR`·`AUTOCAST_ACTOR_SIG`·`AUTOCAST_REQUEST_ID`)이 셋 다 있으면 서명 헤더로 옮긴다 —
 * 연동 앱 메신저가 사람이 고른 선택지 한 번을 위해 MCP 서버를 이 환경으로 띄울 때만 쓴다. 하나라도 없으면 아무것도 붙이지 않는다.
 */
function actorHeaders(): Record<string, string> {
  const env = typeof process === 'undefined' ? {} : process.env;
  const actor = env.AUTOCAST_ACTOR?.trim();
  const sig = env.AUTOCAST_ACTOR_SIG?.trim();
  const requestId = env.AUTOCAST_REQUEST_ID?.trim();
  return actor && sig && requestId ? { 'x-autocastify-actor': actor, 'x-autocastify-actor-sig': sig, 'x-request-id': requestId } : {};
}

/** {@link fetchJson} 요청 옵션이다. */
export interface FetchJsonOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

/** JSON 요청·응답을 다루는 도메인 API 공용 클라이언트다. CLI·파이프라인 등 여러 소비자가 공유한다. 바깥 호스트로 나가는 요청은 관문({@link outboundFetch})을 지난다. */
export async function fetchJson<T>(url: string, options: FetchJsonOptions = {}): Promise<T> {
  const response = await outboundFetch(url, {
    method: options.method ?? 'GET',
    headers: {
      accept: 'application/json',
      'x-autocastify-caller': callerValue(),
      ...actorHeaders(),
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  const text = await response.text();
  const parsed = text ? (JSON.parse(text) as unknown) : undefined;

  if (!response.ok) {
    throw new ApiRequestError(`요청이 실패했습니다 (${response.status} ${url})`, response.status, parsed);
  }
  return parsed as T;
}
