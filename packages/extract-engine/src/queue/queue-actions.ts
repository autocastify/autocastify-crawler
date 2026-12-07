/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { ReanalysisTask } from './reanalysis-task.js';
import { markUnsupported, recordAttempt } from './reanalysis-task.js';
import { loadTask, saveTask } from '../store/queue-store.js';

/**
 * 큐 항목을 해소로 표시한다.
 *
 * 🔴 **CLI와 HTTP 표면이 같은 함수를 쓴다.** 화면 경로가 따로 구현하면 시도 이력이 남지 않는
 * 경로가 생기고, "몇 번 실패했는가"가 어디서 처리했느냐에 따라 달라진다 — 그러면 재분석 상한이
 * 성립하지 않는다.
 *
 * 항목이 없거나(이미 지웠다), `skipIfResolved`인데 이미 해소면 `undefined`를 낸다.
 */
export async function resolveTask(input: {
  readonly root: string;
  readonly entryId: string;
  /** 누가 처리했는가. 예: `human`, `baseline` */
  readonly worker: string;
  readonly detail: string;
  readonly now: Date;
  /** 이미 해소된 항목을 건너뛴다. 반복 실행되는 자동 경로에서 쓴다. */
  readonly skipIfResolved?: boolean;
}): Promise<ReanalysisTask | undefined> {
  const task = await loadTask(input.root, input.entryId);
  if (task === undefined) {
    return undefined;
  }
  if (input.skipIfResolved === true && task.status === 'RESOLVED') {
    return undefined;
  }

  const resolved = recordAttempt(task, {
    at: input.now.toISOString(),
    worker: input.worker,
    result: 'ACCEPTED',
    detail: input.detail,
  });
  await saveTask(input.root, resolved);

  return resolved;
}

/**
 * 지금 구조로는 처리할 수 없다고 표시한다.
 *
 * 🔴 **큐에서 지우지 않는다.** 이력이 곧 다중 출처 수집에서 **버리는 결정의 근거 자료**다 —
 * 지우면 "왜 못 했나"가 사라져 다음 사람이 같은 판단을 처음부터 다시 한다.
 *
 * 항목이 없으면 `undefined`.
 */
export async function markTaskUnsupported(input: {
  readonly root: string;
  readonly entryId: string;
  readonly reason: string;
  readonly now: Date;
}): Promise<ReanalysisTask | undefined> {
  const task = await loadTask(input.root, input.entryId);
  if (task === undefined) {
    return undefined;
  }

  const marked = markUnsupported(task, input.reason, input.now.toISOString());
  await saveTask(input.root, marked);

  return marked;
}
