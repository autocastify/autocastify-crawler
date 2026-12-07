/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { CorpusPageType } from '../corpus/field-type.js';
import type { EngineMetrics, EntryEvaluation } from '../metrics/engine-metrics.js';
import { isCorrect } from '../metrics/engine-metrics.js';

/** 기준선 한 회차. 이 회차가 무엇으로 돌았는지가 결과와 같이 남아야 회귀를 추적할 수 있다. */
export interface Baseline {
  readonly id: string;
  readonly runAt: string;
  /** 어떤 엔진으로 돌았는가 */
  readonly engineVersion: string;
  /** 어떤 코퍼스로 돌았는가 — 표본이 바뀌면 수치를 그대로 비교할 수 없다 */
  readonly corpusVersion: string;
  /** 미검수라서 채점에서 뺀 표본 수. 🔴 조용히 빼면 표본이 줄어든 것을 아무도 모른다. */
  readonly excludedCount: number;
  readonly evaluations: readonly EntryEvaluation[];
  readonly summary: EngineMetrics;
}

/** 한 표본이 두 회차 사이에 어떻게 변했는가. */
export interface EntryDelta {
  readonly entryId: string;
  readonly pageType: CorpusPageType;
  readonly before: boolean;
  readonly after: boolean;
  /** 계획이 바뀌었으면 `이전 → 이후`. 무엇 때문에 결과가 달라졌는지를 잇는 단서다. */
  readonly planDigestChange: string | null;
}

/** 두 기준선의 비교 결과. */
export interface RegressionReport {
  readonly baseId: string;
  readonly headId: string;
  /**
   * 🔴 나빠진 건. **보고에서 항상 먼저 보여준다** — 전체 평균이 올라도 특정 표본·유형이
   * 무너질 수 있고, 평균만 보면 그것을 놓친다.
   */
  readonly regressed: readonly EntryDelta[];
  readonly improved: readonly EntryDelta[];
  /** 한쪽 회차에만 있는 표본. 코퍼스가 바뀌었다는 뜻이라 수치 비교 시 감안해야 한다. */
  readonly onlyInBase: readonly string[];
  readonly onlyInHead: readonly string[];
  /** 유형별 정확도 변화 — 평균 뒤에 가려지는 붕괴를 잡는다. */
  readonly byPageType: readonly PageTypeDelta[];
}

/**
 * 유형별 정확도 변화.
 *
 * 🔴 **표본이 없으면 정확도가 `null`이다.** 0으로 두면 "이 유형은 다 틀린다"로 읽히는데
 * 실제로는 "잰 적이 없다"이다 — 미검수라 채점에서 빠진 유형이 정확히 그 경우이며, 없는 값을
 * 0%로 그리는 것은 이 저장소가 커버리지 분리에서 이미 겪은 거짓말이다.
 */
export interface PageTypeDelta {
  readonly pageType: CorpusPageType;
  readonly before: number | null;
  readonly after: number | null;
  /** 채점에 들어간 표본 수. 0이면 정확도가 `null`이다. */
  readonly beforeCount: number;
  readonly afterCount: number;
}

function toMap(evaluations: readonly EntryEvaluation[]): Map<string, EntryEvaluation> {
  return new Map(evaluations.map((evaluation) => [evaluation.entryId, evaluation]));
}

function accuracyByPageType(
  evaluations: readonly EntryEvaluation[],
  pageType: CorpusPageType,
): { accuracy: number | null; count: number } {
  const scoped = evaluations.filter((evaluation) => evaluation.pageType === pageType);
  if (scoped.length === 0) {
    return { accuracy: null, count: 0 };
  }

  return { accuracy: scoped.filter(isCorrect).length / scoped.length, count: scoped.length };
}

const PAGE_TYPES: readonly CorpusPageType[] = ['LIST', 'ARTICLE', 'MACRO_REQUIRED', 'FAILURE_CASE'];

/**
 * 두 기준선을 비교한다.
 *
 * 전체 평균만 내지 않는 이유: 평균이 올라도 특정 유형이 무너질 수 있다. 건 단위 목록과
 * 유형별 변화를 함께 낸다.
 */
export function compareBaselines(base: Baseline, head: Baseline): RegressionReport {
  const baseMap = toMap(base.evaluations);
  const headMap = toMap(head.evaluations);

  const regressed: EntryDelta[] = [];
  const improved: EntryDelta[] = [];

  for (const [entryId, headEvaluation] of headMap) {
    const baseEvaluation = baseMap.get(entryId);
    if (baseEvaluation === undefined) {
      continue;
    }

    const before = isCorrect(baseEvaluation);
    const after = isCorrect(headEvaluation);
    if (before === after) {
      continue;
    }

    const delta: EntryDelta = {
      entryId,
      pageType: headEvaluation.pageType,
      before,
      after,
      planDigestChange:
        baseEvaluation.planDigest === headEvaluation.planDigest
          ? null
          : `${baseEvaluation.planDigest ?? '(없음)'} → ${headEvaluation.planDigest ?? '(없음)'}`,
    };

    if (before && !after) {
      regressed.push(delta);
    } else {
      improved.push(delta);
    }
  }

  return {
    baseId: base.id,
    headId: head.id,
    regressed,
    improved,
    onlyInBase: [...baseMap.keys()].filter((id) => !headMap.has(id)),
    onlyInHead: [...headMap.keys()].filter((id) => !baseMap.has(id)),
    byPageType: PAGE_TYPES.map((pageType) => {
      const before = accuracyByPageType(base.evaluations, pageType);
      const after = accuracyByPageType(head.evaluations, pageType);
      return {
        pageType,
        before: before.accuracy,
        after: after.accuracy,
        beforeCount: before.count,
        afterCount: after.count,
      };
      // 어느 쪽에도 표본이 없는 유형은 아래에서 걸러낸다 — 없는 것을 그리면 화면이 거짓말을 한다.
    }).filter((delta) => delta.beforeCount > 0 || delta.afterCount > 0),
  };
}
