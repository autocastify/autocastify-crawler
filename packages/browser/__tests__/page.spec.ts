/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-04
 */
import { isRetryableNavigationError } from '../src/page.js';

describe('isRetryableNavigationError', () => {
  it.each(['net::ERR_CONNECTION_RESET at https://a', 'net::ERR_CONNECTION_REFUSED', 'net::ERR_TIMED_OUT', 'net::ERR_NETWORK_CHANGED', 'net::ERR_EMPTY_RESPONSE', 'TimeoutError: x', 'Navigation timeout of 30000 ms exceeded'])(
    '%s는 다시 시도한다',
    (message) => expect(isRetryableNavigationError(new Error(message))).toBe(true),
  );

  it.each(['net::ERR_NAME_NOT_RESOLVED at https://a', 'net::ERR_CERT_AUTHORITY_INVALID', 'HTTP 404'])('%s는 즉시 실패한다', (message) =>
    expect(isRetryableNavigationError(new Error(message))).toBe(false),
  );
});
