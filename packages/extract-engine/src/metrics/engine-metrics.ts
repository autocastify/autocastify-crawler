/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { CorpusExpectation, CorpusPageType } from '../corpus/field-type.js';

/**
 * 표본 하나에 대한 엔진의 처리 결과.
 *
 * 필드 채점(`field-metrics`)과 분리한다 — 여기서 보는 것은 "값이 맞았나"가 아니라
 * **"엔진이 이 페이지를 어떻게 처리했나"**다.
 */
export interface EntryEvaluation {
  readonly entryId: string;
  readonly pageType: CorpusPageType;
  readonly expectation: CorpusExpectation;
  /** 지문에 맞는 계획이 있거나 새로 만들어져 실행까지 갔는가 */
  readonly planned: boolean;
  /** 엔진이 신뢰도 미달·목표 상태 미도달로 fail-closed 처리했는가 */
  readonly failClosed: boolean;
  /** 모든 필드가 정답과 일치했는가. `failClosed`면 의미 없다. */
  readonly fieldsAllCorrect: boolean;
  /** 계획의 최저 필드 신뢰도. 계획이 없으면 `null`. */
  readonly confidence: number | null;
  /** 어떤 계획으로 나온 결과인지. 없으면 `null`. */
  readonly planDigest: string | null;
  /**
   * 이 계획에 **사람이 찍어 준 구조 힌트**가 들어갔는가.
   *
   * 🔴 **사람이 메운 것을 엔진 성능으로 착각하면 안 된다.** 사람 지정 계획도 계획이라
   * 커버리지를 올리는데, 갈라 세지 않으면 **엔진은 하나도 안 좋아졌는데 지표만 오른다.**
   * 그 착각 위에서 판단하면 이 기능의 존재 이유가 무너진다.
   */
  readonly humanAssisted?: boolean;
  /**
   * 필드별 F1(제목·날짜는 맞으면 1, 틀리면 0).
   *
   * 🔴 **이진 판정만으로는 개선을 추적할 수 없다.** 계획 적용 정확도는 F1이 1일 때만 통과라
   * 본문 F1이 0.59든 0.88이든 똑같이 "오답"이 된다 — 회차마다 좋아지고 있는지가 안 보인다.
   * 목표(100%)는 낮추지 않되, **거리를 재는 눈금**을 따로 둔다.
   */
  readonly fieldF1?: Readonly<Record<string, number>>;
}

/**
 * 이 표본이 기대에 부합했는지 판정한다.
 *
 * 🔴 **실패 케이스는 성공 판정이 반대다.** `FAIL_CLOSED`를 기대하는 표본은 엔진이 추출에
 * 실패해야 통과이고, "성공적으로" 추출하면 그것이 오답이다. 대기열 페이지를 정확히
 * 분석해 201을 반환하던 현행 결함이 이 규칙으로 잡힌다.
 */
export function isCorrect(evaluation: EntryEvaluation): boolean {
  if (evaluation.expectation === 'FAIL_CLOSED') {
    return evaluation.failClosed;
  }

  return evaluation.planned && !evaluation.failClosed && evaluation.fieldsAllCorrect;
}

/** 신뢰도 구간별 실제 정확도. 임계값을 정하려면 이 표가 먼저 있어야 한다. */
export interface CalibrationBucket {
  /** 구간 하한(포함) */
  readonly from: number;
  /** 구간 상한(미만). 마지막 구간만 1.0을 포함한다. */
  readonly to: number;
  readonly count: number;
  /** 이 구간에서 실제로 맞은 비율. 신뢰도가 정직하면 구간 값에 가까워야 한다. */
  readonly observedAccuracy: number;
}

/** 기준선 한 회차의 엔진 단위 지표. */
export interface EngineMetrics {
  readonly total: number;
  /** `EXTRACT`를 기대하는 표본 수 */
  readonly extractTotal: number;
  /** `FAIL_CLOSED`를 기대하는 표본 수 */
  readonly failureCaseTotal: number;

  /**
   * 계획 커버리지 — 계획을 만들어낸 비율.
   *
   * **진척 지표다.** 100%는 불가능하며 낮다고 결함이 아니다. 못 만든 건 fail-closed로
   * 정확히 실패하면 된다. 아래 `autoCompletionRate`와 다른 것이다.
   *
   * 🔴 **합계만 보고하지 않는다.** 아래 둘로 갈라 함께 낸다 — 사람이 메운 것이 섞이면
   * 엔진이 좋아졌는지 알 수 없다.
   */
  readonly planCoverage: number;

  /**
   * 🔴 **엔진 자력** 커버리지 — 사람의 구조 힌트 없이 만들어낸 비율.
   *
   * **이 기능의 진짜 진척은 이 숫자다.** `planCoverage`가 올라도 이 값이 그대로면 엔진은
   * 하나도 나아지지 않은 것이다.
   */
  readonly planCoverageUnaided: number;

  /**
   * **사람 지정** 커버리지 — 구조 힌트가 들어간 비율.
   *
   * 🔴 **이 값이 오르는 것은 개선이 아니라 엔진이 못 따라가고 있다는 신호다.** 사람 지정은
   * 최후 수단이지 일급 시민이 아니다.
   */
  readonly planCoverageHumanAssisted: number;

  /**
   * 자동 완료율 — 계획이 있고 fail-closed에도 안 걸려 그대로 통과한 비율.
   *
   * 계획이 있어도 실행에서 신뢰도 미달로 빠질 수 있어 `planCoverage`보다 작거나 같다.
   */
  readonly autoCompletionRate: number;

  /**
   * 🔴 계획 적용 건의 정확도 — **목표는 100%다.**
   *
   * **버그 지표다.** 계획이 붙은 페이지에서 1건이라도 틀리면 그것은 개선 과제가 아니라
   * 결함이며 재분석·보강 트리거다. 같은 구조의 페이지는 틀릴 수가 없다.
   */
  readonly accuracyOnAutoCompleted: number;

  /**
   * 🔴 조용한 실패율 — **전체 대비** "자동 통과했는데 틀린" 비율.
   *
   * 분모를 자동 완료 건이 아니라 전체로 두는 이유: 그렇게 하지 않으면
   * `1 - accuracyOnAutoCompleted`와 같은 값이 되어 새 정보가 없다. 전체 대비로 두면
   * **실제 유출량**을 나타내며, 자동 완료율이 낮아 위험이 줄어든 것까지 반영된다.
   */
  readonly silentFailureRate: number;

  /** 실패 케이스를 제대로 fail-closed로 잡아낸 비율. 여기도 목표는 100%다. */
  readonly failClosedDetectionRate: number;

  /**
   * 필드별 평균 F1. 이진 정확도가 0%여도 이 값이 오르면 개선되고 있는 것이다.
   *
   * 정확도와 함께 본다 — 이것만 보면 "거의 다 왔다"고 착각하고, 정확도만 보면 "하나도 진전이
   * 없다"고 착각한다.
   */
  readonly meanFieldF1: Readonly<Record<string, number>>;

  readonly calibration: readonly CalibrationBucket[];
}

const CALIBRATION_STEP = 0.1;

function buildCalibration(evaluations: readonly EntryEvaluation[]): CalibrationBucket[] {
  const buckets: CalibrationBucket[] = [];

  for (let index = 0; index < 10; index += 1) {
    const from = Number((index * CALIBRATION_STEP).toFixed(1));
    const to = Number(((index + 1) * CALIBRATION_STEP).toFixed(1));
    const isLast = index === 9;

    const inBucket = evaluations.filter((evaluation) => {
      const { confidence } = evaluation;
      if (confidence === null) {
        return false;
      }
      return confidence >= from && (isLast ? confidence <= to : confidence < to);
    });

    const correct = inBucket.filter(isCorrect).length;

    buckets.push({
      from,
      to,
      count: inBucket.length,
      observedAccuracy: inBucket.length === 0 ? 0 : correct / inBucket.length,
    });
  }

  return buckets;
}

/** 자동 통과한 건들의 필드별 평균 F1. fail-closed 건은 뽑은 게 없어 평균을 왜곡하므로 뺀다. */
function meanFieldF1(evaluations: readonly EntryEvaluation[]): Record<string, number> {
  const sums = new Map<string, { total: number; count: number }>();

  for (const evaluation of evaluations) {
    for (const [field, score] of Object.entries(evaluation.fieldF1 ?? {})) {
      const current = sums.get(field) ?? { total: 0, count: 0 };
      sums.set(field, { total: current.total + score, count: current.count + 1 });
    }
  }

  return Object.fromEntries([...sums].map(([field, { total, count }]) => [field, total / count]));
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

/**
 * 표본별 처리 결과를 모아 엔진 단위 지표를 낸다.
 *
 * 🔴 **커버리지와 정확도는 반드시 함께 보고한다.** 전부 fail-closed로 넘기면 정확도는
 * 100%가 된다 — 한쪽만 적힌 수치는 근거로 쓰지 않는다.
 */
export function summarize(evaluations: readonly EntryEvaluation[]): EngineMetrics {
  const extractEntries = evaluations.filter((entry) => entry.expectation === 'EXTRACT');
  const failureEntries = evaluations.filter((entry) => entry.expectation === 'FAIL_CLOSED');

  const planned = extractEntries.filter((entry) => entry.planned);
  const humanAssisted = planned.filter((entry) => entry.humanAssisted === true);
  const autoCompleted = extractEntries.filter((entry) => entry.planned && !entry.failClosed);
  const autoCompletedCorrect = autoCompleted.filter(isCorrect);

  return {
    total: evaluations.length,
    extractTotal: extractEntries.length,
    failureCaseTotal: failureEntries.length,
    planCoverage: ratio(planned.length, extractEntries.length),
    planCoverageUnaided: ratio(planned.length - humanAssisted.length, extractEntries.length),
    planCoverageHumanAssisted: ratio(humanAssisted.length, extractEntries.length),
    autoCompletionRate: ratio(autoCompleted.length, extractEntries.length),
    accuracyOnAutoCompleted: ratio(autoCompletedCorrect.length, autoCompleted.length),
    silentFailureRate: ratio(autoCompleted.length - autoCompletedCorrect.length, evaluations.length),
    failClosedDetectionRate: ratio(failureEntries.filter(isCorrect).length, failureEntries.length),
    meanFieldF1: meanFieldF1(autoCompleted),
    calibration: buildCalibration(evaluations),
  };
}
