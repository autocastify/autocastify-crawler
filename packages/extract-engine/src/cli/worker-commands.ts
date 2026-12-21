/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { join, resolve } from 'node:path';
import type { CorpusEntry } from '../corpus/golden.js';
import type { PageSnapshot } from '../engine/snapshot.js';
import type { PlanGateResult } from '../harness/plan-gate.js';
import { runPlanGate } from '../harness/plan-gate.js';
import type { ReanalysisTask } from '../queue/reanalysis-task.js';
import { MAX_ATTEMPTS, escalateToHuman, recordAttempt, workableTasks } from '../queue/reanalysis-task.js';
import { findPlan, savePlan } from '../store/plan-store.js';
import { loadQueue, loadTask, saveTask } from '../store/queue-store.js';
import { buildBriefing } from '../worker/briefing.js';
import type { SessionDriver, SessionPhase } from '../worker/session-driver.js';

/** 워커 명령이 쓰는 사용자 입력 오류. */
export class WorkerCommandError extends Error {}

/** 한 턴을 기다리는 기본 제한 시간. 넘기면 세션을 끝내고 실패로 기록한다. */
const DEFAULT_TURN_TIMEOUT_MS = 600_000;
const DEFAULT_POLL_MS = 10_000;

/** 턴이 끝난 채로 이만큼 연속 관측되면 후보를 쓰지 않은 것으로 본다. */
const IDLE_TURNS_BEFORE_GIVING_UP = 3;

/**
 * 세션에 줄 권한 모드.
 *
 * 🔴 `bypassPermissions`는 claude가 **기동 직후 수락 화면을 띄워** 세션 기동이 실패한다
 * (2026-09-05 실측). 에이전트가 파일만 쓰면 되도록 설계했으므로 `acceptEdits`로 충분하다.
 */
const DEFAULT_PERMISSION_MODE = 'acceptEdits';

const CANDIDATE_FILE = 'candidate.json';
const VERDICT_FILE = 'VERDICT.md';

export interface WorkerCommandContext {
  readonly root: string;
  readonly entries: readonly CorpusEntry[];
  readonly snapshots: ReadonlyMap<string, PageSnapshot>;
  readonly now: () => Date;
  /** 세션 통로. 쓰는 쪽이 꽂는다. */
  readonly driver?: SessionDriver;
  readonly sleep?: (ms: number) => Promise<void>;
}

function requireDriver(context: WorkerCommandContext): SessionDriver {
  if (context.driver === undefined) {
    throw new WorkerCommandError('세션 드라이버가 없다 — 세션을 띄우는 쪽이 SessionDriver를 주입해야 한다(--dry-run은 필요 없다).');
  }
  return context.driver;
}

/**
 * 워커가 일할 격리된 작업 공간을 만든다.
 *
 * 🔴 **코퍼스 경로를 어디에도 적지 않는다.** 정답 파일이 거기 있어서다 — 정답을 보고 계획을
 * 짜면 채점이 무의미해진다. 심사는 워커가 대신 돌리므로 세션은 코퍼스를 알 필요가 없다.
 */
async function prepareWorkdir(
  context: WorkerCommandContext,
  task: ReanalysisTask,
  entry: CorpusEntry,
  snapshot: PageSnapshot,
): Promise<string> {
  const workdir = resolve(join(context.root, 'workspace', entry.id));
  // 🔴 지난 실행의 잔여물을 남기지 않는다. 옛 후보를 새 것으로 착각하거나, 예전 프로토콜의
  // 스크립트를 보고 세션이 셸을 써서 권한 다이얼로그에 걸린다.
  await rm(workdir, { recursive: true, force: true });
  await mkdir(workdir, { recursive: true });

  const currentPlan = await findPlan(context.root, snapshot);
  await writeFile(
    join(workdir, 'BRIEFING.md'),
    buildBriefing({ task, entry, snapshot, ...(currentPlan === undefined ? {} : { currentPlan }) }),
    'utf-8',
  );
  await writeFile(join(workdir, 'snapshot.html'), snapshot.html, 'utf-8');

  return workdir;
}

/** 관문 판정을 세션이 읽을 수 있는 글로 옮긴다. */
function toVerdict(round: number, result: PlanGateResult): string {
  return `# 심사 결과 — ${round}회차

**거절** — [${result.step}] ${result.reason}

${result.regressed.length === 0 ? '' : `다른 표본이 나빠졌다: ${result.regressed.join(', ')}\n`}
${
  result.rejection === 'NEEDS_HUMAN'
    ? '이 사유는 다시 내도 결과가 같다. 더 시도하지 말고 무엇이 막혔는지 정리하고 끝낸다.'
    : `\`${CANDIDATE_FILE}\`을 고쳐 다시 저장한다. 남은 기회 ${MAX_ATTEMPTS - round}회.`
}
`;
}

/** 세션이 쓴 후보를 읽는다. 없으면 아무것도 제출하지 않은 것이다. */
async function readCandidate(workdir: string): Promise<{ value: unknown; mtimeMs: number } | undefined> {
  try {
    const path = join(workdir, CANDIDATE_FILE);
    const [raw, info] = await Promise.all([readFile(path, 'utf-8'), stat(path)]);
    return { value: JSON.parse(raw) as unknown, mtimeMs: info.mtimeMs };
  } catch {
    return undefined;
  }
}

/**
 * 새 후보가 나올 때까지 기다린다.
 *
 * 🔴 **턴 상태만 보면 안 된다.** 재시도를 지시한 직후에도 세션은 잠깐 `TURN_DONE`으로 남아 있어,
 * 그대로 읽으면 **직전 후보를 새 것으로 착각해 같은 거절을 반복**한다 — 상한이 헛돌고 토큰만 쓴다.
 * 후보 파일이 실제로 새로 써졌는지를 함께 본다.
 */
async function waitForCandidate(
  driver: SessionDriver,
  label: string,
  workdir: string,
  since: number,
  options: { readonly timeoutMs: number; readonly sleep?: (ms: number) => Promise<void> },
): Promise<{ phase: SessionPhase; sessionId?: string; candidate?: { value: unknown; mtimeMs: number } }> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = Date.now() + options.timeoutMs;
  let last: { phase: SessionPhase; sessionId?: string } = { phase: 'MISSING' };
  let idle = 0;

  while (Date.now() < deadline) {
    await sleep(DEFAULT_POLL_MS);
    last = await driver.phase(label);

    if (last.phase === 'BLOCKED' || last.phase === 'CLOSED') {
      const candidate = await readCandidate(workdir);
      return { ...last, ...(candidate !== undefined && candidate.mtimeMs > since ? { candidate } : {}) };
    }

    if (last.phase === 'TURN_DONE') {
      const candidate = await readCandidate(workdir);
      if (candidate !== undefined && candidate.mtimeMs > since) {
        return { ...last, candidate };
      }

      // 재시도를 지시한 직후에는 이전 턴의 `TURN_DONE`이 잠깐 남는다. 몇 번 연속으로 그대로면
      // 그때는 정말 턴이 끝났는데 후보를 안 쓴 것이다.
      idle += 1;
      if (idle >= IDLE_TURNS_BEFORE_GIVING_UP) {
        return last;
      }
    } else {
      idle = 0;
    }
  }

  return { ...last, phase: 'RUNNING' };
}

/**
 * 태스크 하나를 세션 하나로 처리한다.
 *
 * 🔴 **심사는 워커가 돌리고 세션은 파일만 쓴다.** 세션이 셸을 쓰지 않아도 되어 권한
 * 다이얼로그에 걸리지 않고, 코퍼스 정답이 세션에 노출되지 않는다.
 */
async function workOne(
  context: WorkerCommandContext,
  task: ReanalysisTask,
  entry: CorpusEntry,
  snapshot: PageSnapshot,
  options: { readonly timeoutMs: number; readonly permissionMode: string },
  stdout: NodeJS.WritableStream,
): Promise<void> {
  const driver = requireDriver(context);
  const workdir = await prepareWorkdir(context, task, entry, snapshot);
  const label = `extract-worker-${entry.id}-${context.now().getTime()}`;

  stdout.write(`\n${entry.id} (${task.trigger}) — 작업 공간 ${workdir}\n`);
  await driver.create({
    workdir,
    label,
    task: 'BRIEFING.md를 읽고 그대로 수행한다.',
    permissionMode: options.permissionMode,
  });

  let sessionId: string | undefined;
  let outcome = '후보를 제출하지 않았다';
  let seenMtime = 0;

  try {
    for (let round = 1; round <= MAX_ATTEMPTS; round += 1) {
      const turn = await waitForCandidate(driver, label, workdir, seenMtime, {
        timeoutMs: options.timeoutMs,
        ...(context.sleep === undefined ? {} : { sleep: context.sleep }),
      });
      sessionId = turn.sessionId ?? sessionId;

      if (turn.candidate === undefined) {
        outcome =
          turn.phase === 'BLOCKED'
            ? // 🔴 워커는 권한 확인에 답할 수 없다. 사람이 직접 답해야 하므로 끝낸다.
              '권한 다이얼로그에서 막혔다 — 세션이 셸을 쓰려 했다'
            : turn.phase === 'RUNNING'
              ? `제한 시간(${Math.round(options.timeoutMs / 1000)}초) 안에 후보가 나오지 않았다`
              : `${round}회차에 ${CANDIDATE_FILE}을 쓰지 않았다`;
        break;
      }

      const candidate = turn.candidate.value;
      seenMtime = turn.candidate.mtimeMs;

      const result = await runPlanGate({
        root: context.root,
        entry,
        snapshot,
        entries: context.entries,
        snapshots: context.snapshots,
        candidate,
        worker: 'claude-code',
        now: context.now,
      });
      stdout.write(`  ${round}회차 — ${result.accepted ? '통과' : '거절'}: [${result.step}] ${result.reason}\n`);

      const current = await loadTask(context.root, entry.id);
      const cost = sessionId === undefined ? undefined : await driver.cost(sessionId);
      if (current !== undefined) {
        const recorded = recordAttempt(current, {
          at: context.now().toISOString(),
          worker: 'claude-code',
          result: result.accepted ? 'ACCEPTED' : 'REJECTED',
          detail: `[${result.step}] ${result.reason}`,
          ...(cost === undefined ? {} : { cost }),
        });
        await saveTask(
          context.root,
          result.rejection === 'NEEDS_HUMAN' ? escalateToHuman(recorded, context.now().toISOString()) : recorded,
        );
      }

      if (result.accepted) {
        await savePlan(context.root, result.plan!);
        outcome = `채택 — ${result.reason}`;
        return;
      }

      outcome = `${round}회차 거절: ${result.reason}`;
      if (result.rejection === 'NEEDS_HUMAN' || round === MAX_ATTEMPTS) {
        break;
      }

      await writeFile(join(workdir, VERDICT_FILE), toVerdict(round, result), 'utf-8');
      await driver.input(label, `${VERDICT_FILE}를 읽고 ${CANDIDATE_FILE}을 고쳐 다시 저장한다.`);
    }
  } finally {
    await driver.terminate(label);

    const current = await loadTask(context.root, entry.id);
    // 🔴 제출조차 못 한 것도 시도다. 안 남기면 상한이 안 차서 영원히 다시 부른다.
    if (current !== undefined && current.status !== 'RESOLVED' && !outcome.startsWith('채택')) {
      const cost = sessionId === undefined ? undefined : await driver.cost(sessionId);
      const last = current.attempts[current.attempts.length - 1];
      if (last === undefined || !last.detail.includes(outcome)) {
        await saveTask(
          context.root,
          recordAttempt(current, {
            at: context.now().toISOString(),
            worker: 'claude-code',
            result: 'ERROR',
            detail: outcome,
            ...(cost === undefined ? {} : { cost }),
          }),
        );
      }
    }

    stdout.write(`  결과: ${outcome}\n`);
  }
}

/**
 * 재분석 큐를 소비한다.
 *
 * 🔴 **여기서 처음으로 토큰을 쓴다.** 분석 경로이며, 계획이 만들어지면 이후 실행은 다시 토큰 0이다.
 */
export async function runWorkerCommand(
  subcommand: string | undefined,
  argv: string[],
  context: WorkerCommandContext,
  stdout: NodeJS.WritableStream,
): Promise<number> {
  if (subcommand !== 'run') {
    throw new WorkerCommandError(`알 수 없는 worker 하위 명령: ${subcommand ?? '(없음)'}`);
  }

  const { values } = parseArgs({
    args: argv,
    options: {
      limit: { type: 'string' },
      entry: { type: 'string' },
      'dry-run': { type: 'boolean' },
      timeout: { type: 'string' },
      'permission-mode': { type: 'string' },
    },
  });

  const limit = values.limit === undefined ? 1 : Number.parseInt(values.limit, 10);
  if (!Number.isFinite(limit) || limit < 1) {
    throw new WorkerCommandError('--limit은 1 이상의 정수여야 합니다.');
  }

  const queue = workableTasks(await loadQueue(context.root)).filter(
    (task) => values.entry === undefined || task.entryId === values.entry,
  );
  if (queue.length === 0) {
    stdout.write('소비할 재분석 큐 항목이 없다.\n');
    return 0;
  }

  const timeoutMs =
    values.timeout === undefined ? DEFAULT_TURN_TIMEOUT_MS : Number.parseInt(values.timeout, 10) * 1000;
  const permissionMode = values['permission-mode'] ?? DEFAULT_PERMISSION_MODE;
  let resolved = 0;

  for (const task of queue.slice(0, limit)) {
    const entry = context.entries.find((candidate) => candidate.id === task.entryId);
    const snapshot = context.snapshots.get(task.entryId);
    if (entry === undefined || snapshot === undefined) {
      stdout.write(`건너뜀 ${task.entryId} — 표본이나 스냅샷이 없다\n`);
      continue;
    }

    if (values['dry-run'] === true) {
      // 🔴 토큰을 쓰기 전에 지시를 눈으로 확인할 수 있어야 한다.
      const workdir = await prepareWorkdir(context, task, entry, snapshot);
      stdout.write(`\n${task.entryId} (${task.trigger}) — 작업 공간 ${workdir}\n`);
      stdout.write('  --dry-run: 세션을 띄우지 않았다. BRIEFING.md를 확인한다.\n');
      continue;
    }

    await workOne(context, task, entry, snapshot, { timeoutMs, permissionMode }, stdout);
    if ((await loadTask(context.root, task.entryId))?.status === 'RESOLVED') {
      resolved += 1;
    }
  }

  stdout.write(`\n처리 ${Math.min(limit, queue.length)}건 · 채택 ${resolved}건\n`);
  return 0;
}
