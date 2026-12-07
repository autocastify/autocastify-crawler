/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { CorpusEntry } from '../corpus/golden.js';
import type { PageSnapshot } from '../engine/snapshot.js';
import type { StructureHint } from '../engine/structure-hint.js';
import { StructuralExtractor } from '../strategies/structural-extractor.js';
import { escalateToHuman, recordAttempt } from '../queue/reanalysis-task.js';
import { savePlan } from '../store/plan-store.js';
import { loadTask, saveTask } from '../store/queue-store.js';
import type { PlanGateResult } from './plan-gate.js';
import { runPlanGate } from './plan-gate.js';

/**
 * 계획 후보를 관문에 내고, 판정 결과를 저장소와 큐에 반영한다.
 *
 * 🔴 **CLI와 HTTP 표면이 이 함수 하나를 쓴다.** 화면이 `runPlanGate`만 직접 부르면 통과·거절이
 * 큐의 시도 이력에 남지 않는다 — 그러면 같은 실패의 반복이 보이지 않고, 재분석 상한도 사람이
 * 고른 후보에는 적용되지 않는다. **사람이 고른 후보라고 관문을 건너뛰지 않는다**는 규칙과
 * 같은 자리다.
 *
 * 통과했을 때만 계획을 저장한다 — 저장소에 직접 쓰는 경로는 이 함수 바깥에 없다.
 */
export async function proposePlan(input: {
  readonly root: string;
  readonly entry: CorpusEntry;
  readonly snapshot: PageSnapshot;
  readonly entries: readonly CorpusEntry[];
  readonly snapshots: ReadonlyMap<string, PageSnapshot>;
  readonly candidate: unknown;
  /** 누가 낸 후보인가. 예: `human`, `claude-code` */
  readonly worker: string;
  readonly now: () => Date;
}): Promise<PlanGateResult> {
  const result = await runPlanGate({
    root: input.root,
    entry: input.entry,
    snapshot: input.snapshot,
    entries: input.entries,
    snapshots: input.snapshots,
    candidate: input.candidate,
    worker: input.worker,
    now: input.now,
  });

  // 🔴 통과·거절 둘 다 시도 이력에 남긴다. 거절 사유가 없으면 같은 실패의 반복이 보이지 않는다.
  const task = await loadTask(input.root, input.entry.id);
  if (task !== undefined) {
    const at = input.now().toISOString();
    const recorded = recordAttempt(task, {
      at,
      worker: input.worker,
      result: result.accepted ? 'ACCEPTED' : 'REJECTED',
      detail: `[${result.step}] ${result.reason}`,
    });
    await saveTask(input.root, result.rejection === 'NEEDS_HUMAN' ? escalateToHuman(recorded, at) : recorded);
  }

  if (result.accepted && result.plan !== undefined) {
    await savePlan(input.root, result.plan);
  }

  return result;
}

/**
 * 사람이 찍어 준 힌트를 제약으로 분석해 그 결과를 관문에 낸다.
 *
 * 🔴 **힌트는 관문을 건너뛰는 통로가 아니다.** 사람이 지목했다고 저장소에 바로 쓰면, 잘못
 * 찍은 힌트가 검증 없이 기준선에 들어간다 — 실측에서 사람이 고른 컨테이너를 관문이 채점에서
 * 막았다. 힌트는 **분석기의 입력**이고, 그 산출물은 다른 후보와 똑같이 심사받는다.
 *
 * 🔴 **사람이 채우는 것은 한두 칸뿐이다.** 제목·날짜·노이즈 제거·신뢰도는 그대로 엔진이
 * 만든다 — 사람이 전부 찍는 순간 이 기능이 없애려던 정적 방식으로 되돌아간다.
 */
export async function proposeFromHint(input: {
  readonly root: string;
  readonly entry: CorpusEntry;
  readonly snapshot: PageSnapshot;
  readonly entries: readonly CorpusEntry[];
  readonly snapshots: ReadonlyMap<string, PageSnapshot>;
  readonly hint: StructureHint;
  readonly now: () => Date;
}): Promise<PlanGateResult> {
  const outcome = await new StructuralExtractor(undefined, input.hint).extract(input.snapshot);

  if (outcome.plan === undefined || outcome.plan.fields.length === 0) {
    return {
      accepted: false,
      step: '분석',
      reason: '힌트를 적용해도 계획을 만들지 못했다 — 지목한 영역이 노이즈 제거 후 DOM에 없을 수 있다',
      rejection: 'RETRYABLE',
      regressed: [],
    };
  }

  return proposePlan({
    root: input.root,
    entry: input.entry,
    snapshot: input.snapshot,
    entries: input.entries,
    snapshots: input.snapshots,
    candidate: { fields: outcome.plan.fields },
    worker: 'human-hint',
    now: input.now,
  });
}
