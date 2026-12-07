/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { GoldenAnswer } from '../corpus/golden.js';
import type { ExtractionPlan } from './extraction-plan.js';
import type { PageSnapshot } from './snapshot.js';

/** 스냅샷이 목표 페이지인지에 대한 판정. */
export type PageStateVerdict = 'ON_TARGET' | 'OFF_TARGET';

/**
 * 목표 상태 판정 결과.
 *
 * 🔴 **판정은 엔진 책임이다.** 대기열·차단·빈 페이지를 목표 페이지로 착각하고 "정확히
 * 분석해 성공을 반환"하는 것이 이 도메인의 최대 실패 모드다.
 */
export interface PageStateJudgement {
  readonly verdict: PageStateVerdict;
  /** 왜 그렇게 판정했는지. `OFF_TARGET`이면 사람이 읽고 조치할 수 있어야 한다. */
  readonly reason: string;
}

/** 엔진이 왜 fail-closed 했는가. */
export type FailClosedReason =
  /** 지문에 맞는 계획이 없고 새로 만들지도 못했다 */
  | 'NO_PLAN'
  /** 계획은 있으나 신뢰도가 임계에 못 미친다 */
  | 'LOW_CONFIDENCE'
  /** 목표 페이지가 아니다 */
  | 'OFF_TARGET';

/**
 * 엔진이 낸 결과.
 *
 * 🔴 **엔진은 정책을 소유하지 않는다.** 여기에는 `DISCARD`·`RETRY` 같은 처리 지시가 없다 —
 * 실패한 건을 버릴지·보류할지·사람에게 보낼지는 **호출자(크롤러·파이프라인)가 정한다.**
 * 같은 실패라도 단일 구조 수집에서는 결함이고 다중 출처 수집에서는 정상이기 때문이다.
 */
export interface ExtractionOutcome {
  /** 어떤 계획으로 나왔는가. 계획이 없었으면 `null`. */
  readonly planId: string | null;
  /**
   * 🔴 계획 내용의 해시. **결과에 반드시 찍는다** — 안 찍으면 무엇이 바뀌어 결과가 달라졌는지
   * 이을 수 없어 회귀 분석이 성립하지 않는다.
   */
  readonly planDigest: string | null;
  /**
   * 이번 실행이 만들었거나 사용한 계획.
   *
   * 🔴 **엔진의 1차 산출물이다.** 데이터는 이 계획을 실행한 부산물이며, 계획이 있어야
   * 재사용·수정·회귀 추적이 성립한다.
   */
  readonly plan?: ExtractionPlan;
  readonly pageState: PageStateJudgement;
  /** 자동 통과하지 않고 사람·재분석 경로로 넘겼는가 */
  readonly failClosed: boolean;
  readonly failClosedReason?: FailClosedReason;
  /** 뽑은 값. 정답과 같은 모양이라 그대로 채점된다. */
  readonly values: GoldenAnswer;
  /** 필드 키별 신뢰도 */
  readonly fieldConfidences: Readonly<Record<string, number>>;
  /**
   * 본문이 아니라고 판단해 버린 영역.
   *
   * 버리기만 하면 "본문에 섞였다"를 사후에 잡을 수 없다 — **무엇을 왜 버렸는지가 남아야**
   * 노이즈 제거 품질을 추적할 수 있다.
   */
  readonly noiseRegions: readonly string[];
  /** 이 실행에서 AI를 부른 횟수. 🔴 기대값은 0이다. */
  readonly runtimeAiCalls: number;
}

/**
 * 스냅샷에서 값을 뽑는 것.
 *
 * 전략(구조 휴리스틱·selector·레이아웃·LLM)이 이 자리에 꽂히고 신뢰도로 경쟁한다.
 */
export interface Extractor {
  readonly name: string;
  extract(snapshot: PageSnapshot): Promise<ExtractionOutcome>;
}

/**
 * 아무것도 뽑지 못하는 추출기.
 *
 * 전략을 하나도 붙이지 않은 상태의 **진짜 기준선**을 만드는 데 쓴다 — 모든 지표가 0인
 * 출발점이 있어야 이후 전략의 기여도를 잴 수 있다. 하네스가 끝까지 도는지 확인하는
 * 용도로도 쓴다.
 */
export class NullExtractor implements Extractor {
  readonly name = 'null';

  async extract(snapshot: PageSnapshot): Promise<ExtractionOutcome> {
    return {
      planId: null,
      planDigest: null,
      pageState: { verdict: 'ON_TARGET', reason: `판정 전략 없음 (${snapshot.finalUrl})` },
      failClosed: true,
      failClosedReason: 'NO_PLAN',
      values: {},
      fieldConfidences: {},
      noiseRegions: [],
      runtimeAiCalls: 0,
    };
  }
}
