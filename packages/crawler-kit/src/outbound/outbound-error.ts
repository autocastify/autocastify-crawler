/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */

/** 관문이 그 호스트 요청을 멈춘 이유다. */
export type OutboundPauseReason =
  | 'RATE_LIMITED' // 429·503이 재시도 뒤에도 이어짐
  | 'FORBIDDEN' // 403·봇 차단 화면
  | 'CONSECUTIVE_FAILURES'; // 같은 호스트 연속 실패(네트워크 오류·5xx)

/** 관문이 호스트 요청을 멈춰 두었을 때 던진다. fail-closed — 기다렸다 다시 밀어 넣지 않고 즉시 실패시킨다. */
export class OutboundHostPausedError extends Error {
  readonly code = 'OUTBOUND_HOST_PAUSED';

  constructor(
    readonly host: string,
    readonly reason: OutboundPauseReason,
    readonly pausedUntil: Date,
    detail?: string,
  ) {
    super(`바깥 호스트 요청이 멈춰 있습니다: ${host} (${reason}${detail ? `, ${detail}` : ''}, ${pausedUntil.toISOString()}까지)`);
    this.name = 'OutboundHostPausedError';
  }
}
