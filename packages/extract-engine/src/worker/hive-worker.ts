/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** 세션이 지금 무엇을 하고 있는가. */
export type SessionPhase =
  /** 턴을 마치고 다음 지시를 기다린다 */
  | 'TURN_DONE'
  /** 세션이 끝났다 */
  | 'CLOSED'
  /** 🔴 claude 자신의 권한 다이얼로그에서 막혔다. 하이브에 원격 승인 경로가 없어 풀 수 없다 */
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

interface SessionRow {
  readonly session_id: string;
  readonly label?: string;
  readonly state: string;
  readonly waiting_reason?: string;
}

const exec = async (args: readonly string[]): Promise<string> => {
  const { stdout } = await run('hivectl', [...args], { maxBuffer: 8 * 1024 * 1024 });
  return stdout;
};

function toPhase(row: SessionRow): SessionPhase {
  if (row.state === 'Done' || row.state === 'Failed') {
    return 'CLOSED';
  }
  if (row.state === 'WaitingInput') {
    return row.waiting_reason === 'permission_prompt' ? 'BLOCKED' : 'TURN_DONE';
  }
  return 'RUNNING';
}

/**
 * `hivectl`로 Claude Code 세션을 다룬다.
 *
 * 🔴 **하이브에는 원격 승인 경로가 없다.** 세션이 claude 자신의 권한 다이얼로그에 걸리면 그
 * pane에 사람이 직접 답하는 수밖에 없다 — 그래서 워커는 **에이전트가 Bash를 쓸 필요가 없도록**
 * 설계한다(파일만 쓰게 하고 심사는 워커가 한다). 그래도 막히면 `BLOCKED`으로 정직하게 끝낸다.
 */
export const hiveDriver: SessionDriver = {
  async create({ workdir, label, task, permissionMode, model }) {
    await exec([
      'session',
      'create',
      workdir,
      '--label',
      label,
      '--task',
      task,
      '--permission-mode',
      permissionMode,
      ...(model === undefined ? [] : ['--model', model]),
      '-o',
      'json',
    ]);
  },

  async phase(label) {
    // 라벨로 찾는다 — `session create`의 출력 형식에 기대면 형식이 바뀔 때 조용히 깨진다.
    let rows: SessionRow[];
    try {
      rows = JSON.parse(await exec(['session', 'list', '-o', 'json'])) as SessionRow[];
    } catch {
      return { phase: 'MISSING' };
    }

    const row = rows.find((candidate) => candidate.label === label);
    return row === undefined ? { phase: 'MISSING' } : { phase: toPhase(row), sessionId: row.session_id };
  },

  async input(label, text) {
    await exec(['session', 'input', label, text]);
  },

  async terminate(label) {
    await exec(['session', 'terminate', label]).catch(() => undefined);
  },

  /**
   * 세션 비용을 읽는다.
   *
   * 🔴 **못 읽어도 실패로 만들지 않는다.** 상태 라인은 세션이 한 턴을 마쳐야 생긴다 — 비용을
   * 모르는 것과 분석이 실패한 것은 다른 일이다.
   */
  async cost(sessionId) {
    try {
      const status = JSON.parse(await exec(['session', 'status', sessionId, '-o', 'json'])) as Record<string, unknown>;
      const value = status['cost'] ?? status['total_cost_usd'];
      return value === undefined ? undefined : typeof value === 'string' ? value : JSON.stringify(value);
    } catch {
      return undefined;
    }
  },
};
