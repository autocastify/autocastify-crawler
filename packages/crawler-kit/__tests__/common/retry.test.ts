/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { retryAsync } from '../../src/common/retry.js';
import { OutboundHostPausedError } from '../../src/outbound/outbound-error.js';

describe('retryAsync', () => {
  it('실패한 범용 작업을 설정한 횟수 안에서 재시도한다', async () => {
    const operation = jest
      .fn<Promise<string>, []>()
      .mockRejectedValueOnce(new Error('temporary'))
      .mockResolvedValue('done');

    await expect(retryAsync(operation, { maxRetries: 2, retryDelay: 0 })).resolves.toBe('done');
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('도메인 정책이 재시도를 거부하면 즉시 오류를 전달한다', async () => {
    const operation = jest.fn<Promise<never>, []>().mockRejectedValue(new Error('permanent'));

    await expect(retryAsync(operation, { shouldRetry: () => false })).rejects.toThrow('permanent');
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('재시도 콜백에 오류와 시도 번호를 전달한다', async () => {
    const onRetry = jest.fn();
    const operation = jest
      .fn<Promise<string>, []>()
      .mockRejectedValueOnce(new Error('first'))
      .mockResolvedValue('done');

    await retryAsync(operation, { maxRetries: 2, retryDelay: 5, onRetry });

    expect(onRetry).toHaveBeenCalledWith(expect.any(Error), 1);
  });

  it('재시도 횟수가 1보다 작으면 거부한다', async () => {
    await expect(retryAsync(async () => 'done', { maxRetries: 0 })).rejects.toThrow(RangeError);
  });

  describe('기본 재시도 판단', () => {
    const withStatus = (status: number): Error => Object.assign(new Error(`status ${status}`), { status });
    const attemptsFor = async (error: Error): Promise<number> => {
      const operation = jest.fn<Promise<never>, []>().mockRejectedValue(error);
      await expect(retryAsync(operation, { retryDelay: 0 })).rejects.toThrow();
      return operation.mock.calls.length;
    };

    it('4xx는 408·429만 재시도한다', async () => {
      expect(await attemptsFor(withStatus(400))).toBe(1);
      expect(await attemptsFor(withStatus(403))).toBe(1);
      expect(await attemptsFor(withStatus(404))).toBe(1);
      expect(await attemptsFor(withStatus(408))).toBe(3);
      expect(await attemptsFor(withStatus(429))).toBe(3);
    });

    it('5xx·상태 코드 없는 오류는 최대 2번(총 3번) 재시도한다', async () => {
      expect(await attemptsFor(withStatus(500))).toBe(3);
      expect(await attemptsFor(new Error('ECONNRESET'))).toBe(3);
    });

    it('관문이 멈춘 호스트는 재시도하지 않는다', async () => {
      expect(await attemptsFor(new OutboundHostPausedError('a.example.com', 'FORBIDDEN', new Date()))).toBe(1);
    });
  });
});
