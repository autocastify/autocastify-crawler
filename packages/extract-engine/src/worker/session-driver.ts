/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
/** 세션이 지금 무엇을 하고 있는가. */
export type SessionPhase =
  /** 턴을 마치고 다음 지시를 기다린다 */
  | 'TURN_DONE'
  /** 세션이 끝났다 */
  | 'CLOSED'
  /** 🔴 세션이 권한 확인에서 막혔다. 워커는 풀 수 없다 */
  | 'BLOCKED'
  /** 아직 도는 중 */
  | 'RUNNING'
  /** 목록에 없다 */
  | 'MISSING';

/** 세션을 다루는 통로. 테스트가 통째로 바꿔 끼울 수 있게 인터페이스로 둔다. */
export interface SessionDriver {
  create(input: { workdir: string; label: string; task: string; permissionMode: string; model?: string }): Promise<void>;
  phase(label: string): Promise<{ phase: SessionPhase; sessionId?: string }>;
  input(label: string, text: string): Promise<void>;
  terminate(label: string): Promise<void>;
  cost(sessionId: string): Promise<string | undefined>;
}
