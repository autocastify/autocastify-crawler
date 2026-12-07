/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */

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
