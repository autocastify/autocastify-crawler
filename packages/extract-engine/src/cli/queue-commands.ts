/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { parseArgs } from 'node:util';
import type { CorpusEntry } from '../corpus/golden.js';
import { toFingerprint, toObservationKey } from '../engine/fingerprint.js';
import type { ExtractionOutcome } from '../engine/outcome.js';
import type { PageSnapshot } from '../engine/snapshot.js';
import type { ReanalysisTask, ReanalysisTrigger } from '../queue/reanalysis-task.js';
import { failedAttemptsSinceSuccess, MAX_ATTEMPTS, openTask } from '../queue/reanalysis-task.js';
import { markTaskUnsupported, resolveTask } from '../queue/queue-actions.js';
import { enqueueTask, loadQueue, loadTask, removeTask } from '../store/queue-store.js';

/** 큐 명령이 쓰는 사용자 입력 오류. CLI 본체가 사용법을 출력하도록 위임한다. */
export class QueueCommandError extends Error {}

/**
 * fail-closed 사유를 재분석 트리거로 옮긴다.
 *
 * 🔴 **fail-closed가 전부 재분석 대상은 아니다.** `OFF_TARGET`은 워커가 뚫을 수 없어 사람에게
 * 가고, fail-closed 되지 않은 건은 애초에 막히지 않았다.
 */
export function triggerFor(outcome: ExtractionOutcome): ReanalysisTrigger | undefined {
  if (!outcome.failClosed) {
    return undefined;
  }

  switch (outcome.failClosedReason) {
    case 'NO_PLAN':
      return 'NO_PLAN';
    case 'LOW_CONFIDENCE':
      return 'LOW_CONFIDENCE';
    case 'OFF_TARGET':
      return 'OFF_TARGET';
    default:
      return undefined;
  }
}

/**
 * 기준선 실행 결과에서 재분석 트리거를 고른다.
 *
 * 🔴 **fail-closed만 보면 큐가 비어 있는 채로 워커가 굶는다.** 실측에서 확인한 결함 두 종류가
 * 전부 fail-closed가 아니었다(2026-09-05) — 계획을 저장하지 못한 건은 값이 정확히 나오고,
 * 조용한 실패는 정의상 자동 통과한다.
 *
 * 심각한 것부터 고른다: 막힌 것 → 틀린 것 → 비용이 새는 것.
 */
export function triggerForBaseline(
  outcome: ExtractionOutcome,
  allCorrect: boolean,
): { readonly trigger: ReanalysisTrigger; readonly reason: string } | undefined {
  const failed = triggerFor(outcome);
  if (failed !== undefined) {
    return {
      trigger: failed,
      reason: failed === 'OFF_TARGET' ? outcome.pageState.reason : `${failed} — 계획 적용에 실패했다`,
    };
  }

  if (!allCorrect) {
    return { trigger: 'SCORED_WRONG', reason: '자동 통과했는데 정답과 다르다 — 조용한 실패다' };
  }

  if (outcome.planDigest === null) {
    return {
      trigger: 'PLAN_NOT_STORED',
      reason: '추출은 됐으나 계획을 저장하지 못했다 — 매 실행이 분석 경로로 흐른다',
    };
  }

  return undefined;
}

/**
 * 표본 하나를 큐에 넣는다.
 *
 * 🔴 **실패 케이스 표본은 넣지 않는다.** `FAIL_CLOSED`를 기대하는 표본은 fail-closed가 곧
 * 정답이다 — 큐에 넣으면 **영원히 해소되지 않는 항목**이 쌓여 "막힌 것들" 화면이 거짓말을
 * 하게 된다.
 */
export async function enqueueForEntry(input: {
  readonly root: string;
  readonly entry: CorpusEntry;
  readonly snapshot: PageSnapshot;
  readonly trigger: ReanalysisTrigger;
  readonly reason: string;
  readonly now: Date;
}): Promise<ReanalysisTask | undefined> {
  if (input.entry.expectation !== 'EXTRACT') {
    return undefined;
  }

  return enqueueTask(
    input.root,
    openTask({
      entryId: input.entry.id,
      fingerprint: toFingerprint(input.snapshot),
      observationKey: toObservationKey(input.snapshot),
      trigger: input.trigger,
      reason: input.reason,
      now: input.now,
    }),
  );
}

/**
 * 기준선에서 정상으로 확인된 건을 큐에서 내린다.
 *
 * 🔴 **고친 것을 큐에 남겨 두면 워커가 이미 해결된 문제에 토큰을 쓴다.** 사람 대기로 넘어간
 * 건도 함께 내린다 — 사람이 손대기 전에 다른 개선으로 풀렸다면 그것도 해소다.
 */
export async function resolveIfHealthy(root: string, entryId: string, now: Date): Promise<boolean> {
  const resolved = await resolveTask({
    root,
    entryId,
    worker: 'baseline',
    detail: '기준선 재측정에서 정상으로 확인됐다',
    now,
    // 반복 실행되는 자동 경로다. 이미 해소된 건에 매번 시도를 덧붙이면 이력이 잡음으로 찬다.
    skipIfResolved: true,
  });

  return resolved !== undefined;
}

function statusLabel(task: ReanalysisTask): string {
  switch (task.status) {
    case 'PENDING':
      return '재분석 대기';
    case 'HUMAN':
      return '사람 대기';
    // 🔴 처리 불가를 해소로 보여주면 안 된다 — 못 하는 것과 해결된 것이 같은 글자로 보인다.
    case 'UNSUPPORTED':
      return '처리 불가';
    default:
      return '해소';
  }
}

async function listQueue(root: string, stdout: NodeJS.WritableStream): Promise<void> {
  const tasks = await loadQueue(root);
  if (tasks.length === 0) {
    stdout.write('큐가 비어 있다.\n');
    return;
  }

  stdout.write(`${'표본'.padEnd(24)} ${'상태'.padEnd(12)} ${'트리거'.padEnd(16)} 시도  막힌 이유\n`);
  for (const task of tasks) {
    const attempts = `${failedAttemptsSinceSuccess(task)}/${MAX_ATTEMPTS}`;
    stdout.write(
      `${task.entryId.padEnd(24)} ${statusLabel(task).padEnd(12)} ${task.trigger.padEnd(16)} ${attempts.padEnd(5)} ${task.reason}\n`,
    );
  }

  const pending = tasks.filter((task) => task.status === 'PENDING').length;
  const human = tasks.filter((task) => task.status === 'HUMAN').length;
  const unsupported = tasks.filter((task) => task.status === 'UNSUPPORTED').length;
  const resolved = tasks.filter((task) => task.status === 'RESOLVED').length;
  stdout.write(
    `\n총 ${tasks.length}건 — 재분석 대기 ${pending} · 사람 대기 ${human} · 처리 불가 ${unsupported} · 해소 ${resolved}\n`,
  );

  if (human > 0) {
    // 🔴 사람 대기는 "토큰을 더 써도 나아지지 않는다"는 판정이라 눈에 띄어야 한다.
    stdout.write('⚠ 사람 대기 건은 워커가 소비하지 않는다 — 구조 힌트나 접근 설정이 필요하다.\n');
  }
}

async function showTask(argv: string[], root: string, stdout: NodeJS.WritableStream): Promise<void> {
  const { values } = parseArgs({ args: argv, options: { id: { type: 'string' } } });
  if (values.id === undefined) {
    throw new QueueCommandError('--id가 필요합니다.');
  }

  const task = await loadTask(root, values.id);
  if (task === undefined) {
    throw new QueueCommandError(`큐에 ${values.id}가 없다.`);
  }

  stdout.write(`${task.entryId} — ${statusLabel(task)}\n`);
  stdout.write(`  트리거      ${task.trigger}\n`);
  stdout.write(`  막힌 이유   ${task.reason}\n`);
  stdout.write(`  지문        ${task.fingerprint}\n`);
  stdout.write(`  감시 키     ${task.observationKey}\n`);
  stdout.write(`  최초 발견   ${task.firstSeenAt}\n`);
  stdout.write(`  실패 횟수   ${failedAttemptsSinceSuccess(task)}/${MAX_ATTEMPTS}\n`);

  if (task.attempts.length === 0) {
    stdout.write('\n시도 이력 없음\n');
    return;
  }

  stdout.write('\n시도 이력\n');
  for (const attempt of task.attempts) {
    const cost = attempt.cost === undefined ? '' : `  [비용 ${attempt.cost}]`;
    stdout.write(`  ${attempt.at}  ${attempt.worker}  ${attempt.result}${cost}\n    ${attempt.detail}\n`);
  }
}

async function addTask(
  argv: string[],
  root: string,
  stdout: NodeJS.WritableStream,
  deps: { readonly entries: readonly CorpusEntry[]; readonly snapshots: ReadonlyMap<string, PageSnapshot>; readonly now: Date },
): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: { entry: { type: 'string' }, reason: { type: 'string' } },
  });
  if (values.entry === undefined) {
    throw new QueueCommandError('--entry가 필요합니다.');
  }

  const entry = deps.entries.find((candidate) => candidate.id === values.entry);
  if (entry === undefined) {
    throw new QueueCommandError(`코퍼스에 ${values.entry}가 없다.`);
  }

  const snapshot = deps.snapshots.get(entry.id);
  if (snapshot === undefined) {
    throw new QueueCommandError(`${entry.id}의 스냅샷이 없다. 워커는 스냅샷으로 일한다.`);
  }

  const task = await enqueueForEntry({
    root,
    entry,
    snapshot,
    trigger: 'HUMAN_REQUEST',
    reason: values.reason ?? '사람이 재분석을 요청했다',
    now: deps.now,
  });

  if (task === undefined) {
    throw new QueueCommandError(`${entry.id}는 fail-closed를 기대하는 표본이라 큐에 넣지 않는다.`);
  }

  stdout.write(`큐에 넣었다: ${task.entryId} (${task.trigger})\n`);
}

async function resolveTaskCommand(
  argv: string[],
  root: string,
  stdout: NodeJS.WritableStream,
  now: Date,
): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: { id: { type: 'string' }, note: { type: 'string' } },
  });
  if (values.id === undefined) {
    throw new QueueCommandError('--id가 필요합니다.');
  }

  const resolved = await resolveTask({
    root,
    entryId: values.id,
    worker: 'human',
    detail: values.note ?? '사람이 처리했다',
    now,
  });
  if (resolved === undefined) {
    throw new QueueCommandError(`큐에 ${values.id}가 없다.`);
  }

  stdout.write(`해소로 표시했다: ${resolved.entryId}\n`);
}

/**
 * 지금 구조로는 못 한다고 표시한다.
 *
 * 🔴 **`remove`와 다르다.** 지우면 시도 이력이 사라져 "왜 못 했나"가 없어진다 — 이 표시는 그
 * 이력을 **버리는 결정의 근거 자료**로 남긴다.
 */
async function markUnsupportedCommand(
  argv: string[],
  root: string,
  stdout: NodeJS.WritableStream,
  now: Date,
): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: { id: { type: 'string' }, reason: { type: 'string' } },
  });
  if (values.id === undefined) {
    throw new QueueCommandError('--id가 필요합니다.');
  }

  const marked = await markTaskUnsupported({
    root,
    entryId: values.id,
    reason: values.reason ?? '지금 구조로는 처리할 수 없다',
    now,
  });
  if (marked === undefined) {
    throw new QueueCommandError(`큐에 ${values.id}가 없다.`);
  }

  stdout.write(`처리 불가로 표시했다: ${marked.entryId}\n`);
  stdout.write('  큐에서 지우지 않는다 — 이력이 버리는 결정의 근거 자료다.\n');
  stdout.write('  엔진이 좋아져 기준선이 정상으로 확인하면 자동으로 해소된다.\n');
}

async function removeQueueItem(argv: string[], root: string, stdout: NodeJS.WritableStream): Promise<void> {
  const { values } = parseArgs({ args: argv, options: { id: { type: 'string' } } });
  if (values.id === undefined) {
    throw new QueueCommandError('--id가 필요합니다.');
  }

  const removed = await removeTask(root, values.id);
  stdout.write(removed ? `큐에서 지웠다: ${values.id}\n` : `큐에 ${values.id}가 없다.\n`);
}

/** `autocast-extract queue <subcommand>`를 처리한다. */
export async function runQueueCommand(
  subcommand: string | undefined,
  argv: string[],
  root: string,
  stdout: NodeJS.WritableStream,
  deps: {
    readonly entries: () => Promise<readonly CorpusEntry[]>;
    readonly snapshots: (entries: readonly CorpusEntry[]) => Promise<ReadonlyMap<string, PageSnapshot>>;
    readonly now: () => Date;
  },
): Promise<void> {
  switch (subcommand) {
    case 'list':
      return listQueue(root, stdout);
    case 'show':
      return showTask(argv, root, stdout);
    case 'add': {
      const entries = await deps.entries();
      return addTask(argv, root, stdout, { entries, snapshots: await deps.snapshots(entries), now: deps.now() });
    }
    case 'resolve':
      return resolveTaskCommand(argv, root, stdout, deps.now());
    case 'unsupported':
      return markUnsupportedCommand(argv, root, stdout, deps.now());
    case 'remove':
      return removeQueueItem(argv, root, stdout);
    default:
      throw new QueueCommandError(`알 수 없는 queue 하위 명령: ${subcommand ?? '(없음)'}`);
  }
}
