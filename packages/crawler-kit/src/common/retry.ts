/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { OutboundHostPausedError } from '../outbound/outbound-error.js';

/**
 * 재시도할 만한 요청 오류인가 — {@link retryAsync}의 기본 판단이다.
 * 관문이 멈춘 호스트(`OUTBOUND_HOST_PAUSED`)와 4xx(408·429 제외)는 다시 보내도 같은 답이 오므로 재시도하지 않는다.
 * 상태 코드가 없는 오류(네트워크 오류 등)와 5xx는 재시도한다.
 */
export function isRetryableError(error: Error): boolean {
  if (error instanceof OutboundHostPausedError) return false;
  const status = (error as { status?: unknown }).status;
  if (typeof status !== 'number') return true;
  return status >= 500 || status === 408 || status === 429;
}

/** 비동기 재시도 동작을 제어하는 범용 옵션이다. */
export interface RetryOptions {
  maxRetries?: number;
  retryDelay?: number;
  exponentialBackoff?: boolean;
  shouldRetry?: (error: Error) => boolean;
  onRetry?: (error: Error, attempt: number) => void;
}

/** 지정한 비동기 작업을 정책에 따라 재시도한다. `maxRetries`는 총 시도 횟수다(기본 3 = 재시도 최대 2번). */
export async function retryAsync<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const {
    maxRetries = 3,
    retryDelay = 2000,
    exponentialBackoff = true,
    shouldRetry = isRetryableError,
    onRetry,
  } = options;

  if (!Number.isInteger(maxRetries) || maxRetries < 1) {
    throw new RangeError('maxRetries must be at least 1');
  }

  let lastError: Error | undefined;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      // 재시도 여부 판단
      if (!shouldRetry(lastError) || attempt >= maxRetries - 1) {
        throw lastError;
      }

      const delay = exponentialBackoff ? retryDelay * 2 ** attempt : retryDelay;

      onRetry?.(lastError, attempt + 1);

      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError ?? new Error('Retry operation did not run');
}
