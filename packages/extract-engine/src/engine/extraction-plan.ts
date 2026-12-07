/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { createHash } from 'node:crypto';
import type { FieldType } from '../corpus/field-type.js';
import type { OutputSchema } from './output-schema.js';

/**
 * 값을 뽑는 방법의 종류.
 *
 * 🔴 `LLM`은 **분석 단계에서 규칙을 만들 때** 쓰는 전략이지 실행 때 값을 뽑는 수단이 아니다.
 * 실행 경로에서 LLM을 부르는 것은 {@link FieldPlan.runtimeAi}로 명시한 예외뿐이다.
 */
export type ExtractionStrategyKind =
  /** 텍스트 밀도·링크 비율 같은 구조 신호. 토큰이 들지 않아 1순위다. */
  | 'STRUCTURAL_HEURISTIC'
  /** CSS selector. 기존 크롤러와 같은 방식이지만 여러 전략 중 하나일 뿐이다. */
  | 'SELECTOR'
  /** 시각·레이아웃 신호 */
  | 'LAYOUT'
  /** 분석 단계에서 의미를 판정해 규칙을 만든 것 */
  | 'LLM'
  /** 사람이 찍어 준 구조 힌트에서 나온 것 */
  | 'HUMAN_HINT';

/**
 * 한 필드에 대한 후보 하나.
 *
 * 🔴 `rationale`이 비면 안 된다. 신뢰도 숫자만 보여 주면 **사람이 대안을 고를 수 없다** —
 * 왜 그렇게 판단했는지가 있어야 콘솔에서 교체 결정을 내린다.
 */
export interface FieldCandidate {
  readonly strategy: ExtractionStrategyKind;
  readonly confidence: number;
  /** 이 후보를 낸 근거. 예: `텍스트밀도 0.62, 링크비 0.08` */
  readonly rationale: string;
  /** 전략이 실행할 때 해석하는 지시. 전략마다 모양이 다르다. */
  readonly instruction: unknown;
}

/**
 * 계획의 필드 한 줄.
 *
 * 기존 `WebCrawlerConfig`에는 **전략·신뢰도·근거·대안 후보** 넷이 전부 없다 — 그래서 그
 * 구조를 그대로 쓸 수 없고 별도 계약을 둔다.
 */
export interface FieldPlan {
  readonly fieldType: FieldType;
  /** 이 페이지 안에서의 항목 식별자. `fieldType`은 처리 방식을, 이 키는 항목을 가른다. */
  readonly key: string;
  /** 현재 채택된 후보 */
  readonly chosen: FieldCandidate;
  /** 채택하지 않은 후보들. 콘솔에서 교체 대상으로 보여 준다. */
  readonly alternatives: readonly FieldCandidate[];
  /**
   * 🔴 실행할 때 AI를 부르는 예외 필드인가. **기본은 `false`이며 실행 경로 토큰은 0이다.**
   *
   * 규칙으로 표현할 수 없는 필드만 `true`로 두고 그 비용을 따로 집계한다 — 예외가 기본값이
   * 되지 않게 지표로 감시하기 위함이다.
   */
  readonly runtimeAi: boolean;
}

/**
 * 엔진의 1차 산출물.
 *
 * 🔴 **추출된 데이터가 아니라 이 계획이 엔진의 산출물이다.** 데이터는 계획을 실행한
 * 부산물이며, 계획을 산출물로 두어야 저장·비교·개선·회귀가 성립한다. 계획은 곧 컴파일된
 * 결과물이라 실행에는 토큰이 들지 않는다.
 */
export interface ExtractionPlan {
  readonly id: string;
  /**
   * 이 계획이 붙는 페이지 지문.
   *
   * 🔴 **URL이 아니다.** URL을 키로 삼으면 "주소별 설정 등록"이라는 폐기한 모델로 되돌아간다.
   */
  readonly fingerprint: string;
  /** 계획 내용의 해시. 결과에 함께 찍어 어떤 계획으로 나온 값인지 남긴다. */
  readonly digest: string;
  readonly createdAt: string;
  /** 어떤 워커가 만들었는지. 예: `claude-code`, `llm`, `human` */
  readonly createdBy: string;
  /** 이 계획을 만든 분석기의 판. 다르면 재사용하지 않는다. */
  readonly analyzerVersion?: number;
  /**
   * 이 계획을 만든 페이지의 레이아웃 골격 토큰.
   *
   * 🔴 **정확 일치가 빗나갔을 때 계획을 되찾는 유일한 단서다.** 지문은 토큰 하나만 달라도
   * 통째로 바뀌는데 페이지의 골격은 시점마다 몇 개씩 흔들린다 — 이것을 안 담으면 같은
   * 페이지인데 계획을 못 찾는 상황을 되돌릴 방법이 없다. 이 필드가 생기기 전 계획이 있어
   * 선택 항목이다(그런 계획은 정확 일치로만 찾힌다).
   */
  readonly structureTokens?: readonly string[];
  readonly fields: readonly FieldPlan[];
  /**
   * 이 계획이 내는 값의 **이름 계약**. 없으면 엔진 키(`title`·`field1..N`)가 그대로 나간다.
   *
   * 🔴 **값이 아니라 이름이 대체를 막는다.** 소비 파이프라인은 `symbol`·`change` 같은 열
   * 이름에 의존하므로, 엔진 값이 더 정확해도 이름이 다르면 갈아탈 수 없다. 계획에 두는
   * 이유는 계획이 **지문마다 하나뿐인 사이트별 산출물**이기 때문이다 — 엔진 코어에 두면
   * 사이트별 열 이름을 코드가 갖는 정적 방식으로 되돌아간다.
   */
  readonly outputSchema?: OutputSchema;
}

/**
 * 계획을 만든 분석기의 판(version).
 *
 * 🔴 **분석기를 고치면 이 값을 올린다.** 안 올리면 저장된 계획이 **옛 판단을 계속 실행해**
 * 엔진을 고쳐도 지표가 그대로다 — 실제로 본문 선택 로직을 고치고 측정했는데 재사용된 계획
 * 때문에 아무 변화가 없었다(2026-09-05). 계획은 캐시이고, **캐시는 만든 코드가 바뀌면
 * 무효**다.
 */
export const ANALYZER_VERSION = 22;

/**
 * 이 계획을 지금 분석기가 만든 것으로 볼 수 있나.
 *
 * 판이 다르면 재사용하지 않고 다시 분석한다. 판이 없는 옛 계획도 무효로 본다.
 */
export function isCurrentAnalyzer(plan: ExtractionPlan): boolean {
  return plan.analyzerVersion === ANALYZER_VERSION;
}

/**
 * 계획 내용의 다이제스트를 계산한다.
 *
 * 🔴 **계획을 만드는 곳마다 따로 계산하면 안 된다.** 다이제스트는 "무엇이 바뀌어 결과가
 * 달라졌는가"를 잇는 유일한 단서라, 계산식이 갈리는 순간 같은 계획이 다른 값으로 찍혀
 * 회귀 추적이 끊긴다.
 */
export function toPlanDigest(fields: readonly FieldPlan[], outputSchema?: OutputSchema): string {
  // 🔴 **스키마가 없으면 예전과 똑같은 값이 나와야 한다.** 이름 계약을 넣는다고 기존 계획의
  // 다이제스트가 통째로 달라지면 그 시점 이전과의 회귀 추적이 끊긴다.
  const payload = outputSchema === undefined ? JSON.stringify(fields) : JSON.stringify({ fields, outputSchema });
  return `sha256:${createHash('sha256').update(payload).digest('hex').slice(0, 16)}`;
}

/**
 * 필드 목록으로 계획을 만든다.
 *
 * 🔴 **id·지문·다이제스트는 만드는 쪽이 정하지 않는다.** 분석기든 사람이든 외부 워커든
 * **필드만 제안**하고 나머지는 여기서 찍는다 — 실제로 돌지 않은 값이 결과에 찍히는 것은
 * 아무것도 찍지 않는 것보다 나쁘다(id-privacy-ocr `docs/design.md` 9.4).
 */
export function buildPlan(input: {
  readonly fingerprint: string;
  readonly fields: readonly FieldPlan[];
  readonly createdBy: string;
  readonly now: Date;
  /** 이 계획을 만든 페이지의 골격 토큰. 근사 조회가 이것으로 계획을 되찾는다. */
  readonly structureTokens?: readonly string[];
  /** 소비 계약의 이름. 분석기는 만들지 않는다 — 사람·워커가 나중에 붙인다. */
  readonly outputSchema?: OutputSchema;
}): ExtractionPlan {
  return {
    id: input.fingerprint,
    fingerprint: input.fingerprint,
    digest: toPlanDigest(input.fields, input.outputSchema),
    createdAt: input.now.toISOString(),
    createdBy: input.createdBy,
    analyzerVersion: ANALYZER_VERSION,
    ...(input.structureTokens === undefined ? {} : { structureTokens: input.structureTokens }),
    fields: input.fields,
    ...(input.outputSchema === undefined ? {} : { outputSchema: input.outputSchema }),
  };
}

/** 계획에서 가장 낮은 필드 신뢰도. fail-closed 판정과 콘솔 표시에 쓴다. */
export function lowestConfidence(plan: ExtractionPlan): number | null {
  if (plan.fields.length === 0) {
    return null;
  }

  return Math.min(...plan.fields.map((field) => field.chosen.confidence));
}

/**
 * 실행 경로에서 AI를 부르는 필드 수.
 *
 * 🔴 **기대값은 0이다.** 0이 아니면 왜인지 설명할 수 있어야 한다.
 */
export function runtimeAiFieldCount(plan: ExtractionPlan): number {
  return plan.fields.filter((field) => field.runtimeAi).length;
}
