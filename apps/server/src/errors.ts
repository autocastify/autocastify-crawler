/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import type { FailureKind } from './failure.js';

/** 시험 수집이 실패했음을 계약 오류(`{ok:false,cause,message,hint}`)로 내려고 던진다 — `kind`는 `failure.ts`의 분류다. */
export class CrawlFailure extends Error {
  constructor(
    message: string,
    readonly kind: FailureKind,
    readonly hint?: string,
  ) {
    super(message);
  }
}

/** 입력이 틀렸을 때 던진다. `cause`는 계약의 오류 까닭(`invalid_config`·`not_found`·`app_busy`·`blocked`)이다. */
export class InputError extends Error {
  constructor(
    message: string,
    readonly cause: 'invalid_config' | 'not_found' | 'app_busy' | 'blocked' = 'invalid_config',
    readonly hint?: string,
  ) {
    super(message);
  }
}
