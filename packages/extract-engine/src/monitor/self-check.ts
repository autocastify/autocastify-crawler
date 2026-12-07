/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { ExtractionOutcome } from '../engine/outcome.js';
import { parseInstant } from '../metrics/normalize.js';

/**
 * 계획별 관측 요약.
 *
 * 🔴 **정답이 아니라 "평소 이랬다"는 기록이다.** 자기 검증은 정답 없이 도는 것이 핵심이며,
 * 그래서 매 실행에 토큰이 들지 않는다.
 */
export interface PlanObservation {
  readonly planId: string;
  readonly runs: number;
  /** 평소 본문 블록 수 */
  readonly bodyBlocks: number;
  /** 평소 본문 글자 수 */
  readonly bodyChars: number;
  /** 평소 행 수. 목록이 아니면 0. */
  readonly rows: number;
  /** 평소 값이 있던 필드들 */
  readonly fields: readonly string[];
  readonly updatedAt: string;
}

/** 자기 검증이 잡아낸 신호. */
export interface SelfCheckSignal {
  readonly name: string;
  /** `CRITICAL`이면 한 건만으로도 재분석 대상이다. */
  readonly severity: 'CRITICAL' | 'WARNING';
  readonly detail: string;
}

/** 자기 검증 결과. */
export interface SelfCheckResult {
  readonly healthy: boolean;
  readonly signals: readonly SelfCheckSignal[];
}

/** 평소보다 이 비율 아래로 줄면 열화로 본다. */
const SHRINK_FLOOR = 0.5;

/** 평소보다 이 배 넘게 늘면 다른 영역을 삼킨 것으로 본다. */
const GROWTH_CEILING = 2;

/** 관측을 쌓기 시작하는 최소 실행 수. 한두 번으로는 "평소"를 알 수 없다. */
const MIN_RUNS_TO_COMPARE = 3;

function fieldsOf(outcome: ExtractionOutcome): string[] {
  const fields: string[] = [];
  if (outcome.values.title !== undefined) fields.push('title');
  if (outcome.values.publishedAt !== undefined) fields.push('publishedAt');
  if ((outcome.values.body ?? []).length > 0) fields.push('body');
  if ((outcome.values.rows ?? []).length > 0) fields.push('rows');
  return fields;
}

function bodyCharsOf(outcome: ExtractionOutcome): number {
  return (outcome.values.body ?? []).reduce((sum, block) => sum + block.text.length, 0);
}

/**
 * 정답 없이 추출 결과가 이상한지 본다.
 *
 * 🔴 **매 실행이 무료 회귀 테스트다.** 계획이 붙은 페이지는 평소와 비슷한 모양이 나와야 한다 —
 * 사이트가 개편돼 계획이 깨지면 **사람이 발견하기 전에 여기서 걸린다.** 규칙 검증이라 토큰이
 * 들지 않는다.
 *
 * 관측이 없거나 실행 횟수가 적으면 비교하지 않는다 — "평소"를 모르는 상태에서 흔들렸다고
 * 말하면 새 계획이 매번 열화로 잡힌다.
 */
export function selfCheck(
  outcome: ExtractionOutcome,
  observation?: PlanObservation,
): SelfCheckResult {
  const signals: SelfCheckSignal[] = [];

  // 관측과 무관하게 그 자체로 잘못된 것부터 본다.
  if (outcome.values.publishedAt !== undefined && parseInstant(outcome.values.publishedAt) === null) {
    signals.push({
      name: '날짜 파싱 실패',
      severity: 'CRITICAL',
      detail: `발행 시각을 값으로 읽을 수 없다: ${outcome.values.publishedAt}`,
    });
  }

  if (!outcome.failClosed && fieldsOf(outcome).length === 0) {
    signals.push({
      name: '빈 결과 통과',
      severity: 'CRITICAL',
      detail: '아무 필드도 못 뽑았는데 fail-closed 되지 않았다',
    });
  }

  if (observation === undefined || observation.runs < MIN_RUNS_TO_COMPARE) {
    return { healthy: signals.every((signal) => signal.severity !== 'CRITICAL'), signals };
  }

  // 🔴 평소 있던 필드가 사라진 것이 가장 확실한 열화 신호다. 사이트 개편의 첫 증상이다.
  const current = new Set(fieldsOf(outcome));
  for (const field of observation.fields) {
    if (!current.has(field)) {
      signals.push({
        name: '필드 결측',
        severity: 'CRITICAL',
        detail: `평소 뽑히던 ${field}가 이번엔 없다`,
      });
    }
  }

  const blocks = (outcome.values.body ?? []).length;
  if (observation.bodyBlocks > 0 && blocks < observation.bodyBlocks * SHRINK_FLOOR) {
    signals.push({
      name: '본문 급감',
      severity: 'WARNING',
      detail: `본문 ${blocks}블록 — 평소 ${observation.bodyBlocks}블록`,
    });
  }

  const chars = bodyCharsOf(outcome);
  if (observation.bodyChars > 0 && chars < observation.bodyChars * SHRINK_FLOOR) {
    signals.push({
      name: '본문 분량 급감',
      severity: 'WARNING',
      detail: `본문 ${chars}자 — 평소 ${observation.bodyChars}자`,
    });
  }

  const rows = (outcome.values.rows ?? []).length;
  if (observation.rows > 0) {
    if (rows < observation.rows * SHRINK_FLOOR) {
      signals.push({ name: '행 급감', severity: 'WARNING', detail: `${rows}행 — 평소 ${observation.rows}행` });
    } else if (rows > observation.rows * GROWTH_CEILING) {
      // 늘어난 것도 이상이다 — 추천·관련 목록까지 삼켰을 때 이렇게 된다.
      signals.push({ name: '행 급증', severity: 'WARNING', detail: `${rows}행 — 평소 ${observation.rows}행` });
    }
  }

  const critical = signals.some((signal) => signal.severity === 'CRITICAL');
  const warnings = signals.filter((signal) => signal.severity === 'WARNING').length;

  // 경고 하나는 흔들림일 수 있지만 둘이면 계획이 깨진 것으로 본다.
  return { healthy: !critical && warnings < 2, signals };
}

/**
 * 이번 실행을 관측에 반영한다.
 *
 * 이동평균으로 갱신한다 — 마지막 값만 쓰면 한 번의 이상치가 "평소"가 되어 **다음부터 열화를
 * 못 잡는다.** 전체 이력을 쌓지 않는 이유는 관측이 정답이 아니라 참고값이기 때문이다.
 */
export function observe(outcome: ExtractionOutcome, previous?: PlanObservation, now = new Date()): PlanObservation {
  const planId = outcome.planId ?? '(계획 없음)';
  const blocks = (outcome.values.body ?? []).length;
  const chars = bodyCharsOf(outcome);
  const rows = (outcome.values.rows ?? []).length;

  if (previous === undefined) {
    return {
      planId,
      runs: 1,
      bodyBlocks: blocks,
      bodyChars: chars,
      rows,
      fields: fieldsOf(outcome),
      updatedAt: now.toISOString(),
    };
  }

  const blend = (before: number, next: number): number => Math.round(before * 0.7 + next * 0.3);

  return {
    planId,
    runs: previous.runs + 1,
    bodyBlocks: blend(previous.bodyBlocks, blocks),
    bodyChars: blend(previous.bodyChars, chars),
    rows: blend(previous.rows, rows),
    // 필드는 교집합으로 좁힌다 — 한 번이라도 없었으면 "평소 있는 것"이 아니다.
    fields: previous.fields.filter((field) => fieldsOf(outcome).includes(field)),
    updatedAt: now.toISOString(),
  };
}
