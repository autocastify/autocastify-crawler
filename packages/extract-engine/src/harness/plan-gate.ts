/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { CorpusEntry } from '../corpus/golden.js';
import type { ExtractionPlan, FieldPlan } from '../engine/extraction-plan.js';
import { buildPlan } from '../engine/extraction-plan.js';
import { producedKeys, readOutputSchema, resolveColumns } from '../engine/output-schema.js';
import { toFingerprint, toStructureTokens } from '../engine/fingerprint.js';
import type { PageSnapshot } from '../engine/snapshot.js';
import { compareBaselines } from '../baseline/regression.js';
import { createCorpusExtractor } from './corpus-extractor.js';
import { runBaseline } from './evaluate.js';

/** 관문을 통과하지 못한 이유의 성격. */
export type RejectionKind =
  /** 후보를 고쳐 다시 내면 될 수 있다 */
  | 'RETRYABLE'
  /** 다시 내도 소용없다 — 사람이 먼저 무언가를 해야 한다 */
  | 'NEEDS_HUMAN';

/** 관문 판정. */
export interface PlanGateResult {
  readonly accepted: boolean;
  /** 어느 관문에서 갈렸는지. 시도 이력에 남아 같은 실패의 반복이 보인다. */
  readonly step: string;
  readonly reason: string;
  readonly rejection?: RejectionKind;
  /** 통과했을 때 저장할 계획. 🔴 id·지문·다이제스트는 관문이 찍는다. */
  readonly plan?: ExtractionPlan;
  /** 전수 회귀에서 나빠진 표본 */
  readonly regressed: readonly string[];
}

const FIELD_TYPES = new Set(['TITLE', 'DATE', 'BODY', 'ATTACHMENT', 'LINK', 'ROW']);

function reject(step: string, reason: string, kind: RejectionKind = 'RETRYABLE'): PlanGateResult {
  return { accepted: false, step, reason, rejection: kind, regressed: [] };
}

/**
 * 후보에서 필드 목록만 꺼낸다.
 *
 * 🔴 **워커가 제안하는 것은 필드뿐이다.** id·지문·다이제스트·작성자를 후보가 정하게 두면
 * 실제로 돌지 않은 값이 결과에 찍힐 수 있고, 그건 아무것도 안 찍는 것보다 나쁘다.
 */
export function readCandidateFields(raw: unknown): readonly FieldPlan[] | string {
  const fields = Array.isArray(raw) ? raw : (raw as { fields?: unknown } | null)?.fields;
  if (!Array.isArray(fields) || fields.length === 0) {
    return 'fields 배열이 비어 있다';
  }

  for (const field of fields as readonly Partial<FieldPlan>[]) {
    if (typeof field.fieldType !== 'string' || !FIELD_TYPES.has(field.fieldType)) {
      return `알 수 없는 fieldType: ${String(field.fieldType)}`;
    }
    if (typeof field.key !== 'string' || field.key.length === 0) {
      return 'key가 비어 있다';
    }

    const chosen = field.chosen;
    if (chosen === undefined || typeof chosen.confidence !== 'number' || chosen.confidence < 0 || chosen.confidence > 1) {
      return `${field.key}: chosen.confidence가 0~1이 아니다`;
    }
    // 🔴 근거 없는 후보는 사람이 콘솔에서 고를 수 없다. 계약이 요구하는 것이라 관문이 강제한다.
    if (typeof chosen.rationale !== 'string' || chosen.rationale.trim().length === 0) {
      return `${field.key}: chosen.rationale이 비어 있다 — 근거 없는 신뢰도는 쓸 수 없다`;
    }
    if (field.runtimeAi === true) {
      return `${field.key}: 실행 경로 AI(runtimeAi)는 아직 지원하지 않는다`;
    }
  }

  return fields as readonly FieldPlan[];
}

/**
 * 계획 후보를 받아들일지 판정한다.
 *
 * 🔴 **워커는 계획 저장소를 직접 만지지 못하고 이 관문만 통과할 수 있다.** 에이전트가 폭주해도
 * 기준선이 오염되지 않게 하는 유일한 장치다.
 *
 * 순서: 스키마 → 지문 일치 → 실행 → 채점 → **전수 회귀**. 마지막이 *"보강이 기존 자동 성공
 * 건을 뒤집으면 안 된다"* 를 강제하는 자리다.
 */
export async function runPlanGate(input: {
  readonly root: string;
  readonly entry: CorpusEntry;
  readonly snapshot: PageSnapshot;
  readonly entries: readonly CorpusEntry[];
  readonly snapshots: ReadonlyMap<string, PageSnapshot>;
  readonly candidate: unknown;
  readonly worker: string;
  readonly now: () => Date;
}): Promise<PlanGateResult> {
  const fields = readCandidateFields(input.candidate);
  if (typeof fields === 'string') {
    return reject('스키마', fields);
  }

  const outputSchema = readOutputSchema(input.candidate);
  if (typeof outputSchema === 'string') {
    return reject('스키마', outputSchema);
  }

  // 🔴 계획이 붙을 자리는 지문이다. 후보가 다른 페이지 것을 가리키면 엉뚱한 곳에 붙는다.
  const fingerprint = toFingerprint(input.snapshot);
  const plan = buildPlan({
    fingerprint,
    fields,
    createdBy: input.worker,
    now: input.now(),
    structureTokens: toStructureTokens(input.snapshot.html),
    ...(outputSchema === undefined ? {} : { outputSchema }),
  });

  if (!fields.some((field) => field.fieldType === 'BODY' || field.fieldType === 'ROW')) {
    return reject('스키마', '값을 담을 필드(BODY 또는 ROW)가 없다 — 실행하면 빈 결과가 성공으로 나간다');
  }

  if (input.entry.expectation !== 'EXTRACT') {
    return reject('대상', 'fail-closed를 기대하는 표본에는 계획을 붙이지 않는다', 'NEEDS_HUMAN');
  }

  // 🔴 검수되지 않은 정답으로는 통과를 판정할 수 없다. 재시도해도 같으므로 사람에게 보낸다.
  if (!input.entry.reviewed) {
    return reject('채점', '정답이 미검수라 채택 여부를 판정할 수 없다 — 먼저 검수해야 한다', 'NEEDS_HUMAN');
  }

  const before = await runBaseline({
    id: 'gate-before',
    engineVersion: '0.1.0',
    corpusVersion: String(input.entries.length),
    entries: input.entries,
    snapshots: input.snapshots,
    extractor: createCorpusExtractor({ root: input.root, mode: 'structural', persist: false }).extractor,
    now: input.now,
  });

  const after = await runBaseline({
    id: 'gate-after',
    engineVersion: '0.1.0',
    corpusVersion: String(input.entries.length),
    entries: input.entries,
    snapshots: input.snapshots,
    extractor: createCorpusExtractor({ root: input.root, mode: 'structural', candidate: plan, persist: false })
      .extractor,
    now: input.now,
  });

  const target = after.results.find((result) => result.evaluation.entryId === input.entry.id);
  if (target === undefined) {
    return reject('실행', '이 표본이 채점 대상에 없다 — 스냅샷이나 검수 상태를 확인한다', 'NEEDS_HUMAN');
  }

  if (target.outcome.failClosed) {
    return reject('실행', `계획을 실행했으나 fail-closed 됐다 (${target.outcome.failClosedReason ?? '사유 없음'})`);
  }

  // 🔴 부분 점수를 인정하지 않는다. 계획이 붙은 건의 목표 정확도가 100%이며, 같은 구조의
  // 페이지는 틀릴 수가 없다 — 하나라도 어긋나면 계획이 깨진 것이다.
  if (!target.score.allCorrect) {
    const off = Object.entries(target.evaluation.fieldF1 ?? {})
      .filter(([, score]) => score < 1)
      .map(([field, score]) => `${field} ${score.toFixed(3)}`);
    return reject('채점', `정답과 다르다: ${off.length === 0 ? '행 수 불일치' : off.join(' · ')}`);
  }

  /**
   * 🔴 **이름 계약은 실행 결과에 대고 검증한다.** 없는 출처를 가리키는 열은 저장된 뒤에야
   * 드러나고, 그때는 **소비자 표에 조용히 빈 칸**으로 나간다 — 계약이 있는데 값이 없는 것이
   * 계약이 없는 것보다 나쁘다.
   */
  if (outputSchema !== undefined) {
    const { missing } = resolveColumns(producedKeys(target.outcome.values), outputSchema);
    if (missing.length > 0) {
      return reject('스키마', `출력 스키마가 가리키는 출처가 이 표본에서 나오지 않았다: ${missing.join(', ')}`);
    }
  }

  const report = compareBaselines(before.baseline, after.baseline);
  if (report.regressed.length > 0) {
    return {
      accepted: false,
      step: '전수 회귀',
      reason: `다른 표본이 나빠졌다: ${report.regressed.map((delta) => delta.entryId).join(', ')}`,
      rejection: 'RETRYABLE',
      regressed: report.regressed.map((delta) => delta.entryId),
    };
  }

  return {
    accepted: true,
    step: '통과',
    reason: `전수 회귀에서 나빠진 건 0 · 좋아진 건 ${report.improved.length}`,
    plan,
    regressed: [],
  };
}
