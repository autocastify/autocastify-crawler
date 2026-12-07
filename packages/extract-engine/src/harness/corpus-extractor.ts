/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { ExtractionPlan } from '../engine/extraction-plan.js';
import { toFingerprint } from '../engine/fingerprint.js';
import type { Extractor } from '../engine/outcome.js';
import { NullExtractor } from '../engine/outcome.js';
import type { PageSnapshot } from '../engine/snapshot.js';
import { PlanExtractor } from '../strategies/plan-extractor.js';
import { StructuralExtractor } from '../strategies/structural-extractor.js';
import { findPlan, savePlan } from '../store/plan-store.js';

/** 코퍼스 실행에 쓰는 전략 모드. */
export type CorpusExtractorMode =
  /** 계획이 있으면 실행하고 없으면 분석한다. 실제 운영 경로와 같다. */
  | 'structural'
  /** 저장된 계획만 쓴다. 계획이 없으면 fail-closed라 재사용률이 그대로 드러난다. */
  | 'plan'
  /** 아무것도 뽑지 않는다. 전략 없는 출발점. */
  | 'null';

/** 실행하며 세는 값. */
export interface CorpusExtractorStats {
  /** 저장된 계획으로 처리한 건수. 낮으면 매 실행이 분석으로 흘러 토큰이 샌다. */
  reused: number;
}

export interface CorpusExtractorOptions {
  readonly root: string;
  readonly mode: CorpusExtractorMode;
  /**
   * 지문이 같으면 저장소 대신 이 계획을 실행한다.
   *
   * 관문이 후보를 **저장하기 전에** 코퍼스 전수로 시험하는 데 쓴다.
   */
  readonly candidate?: ExtractionPlan;
  /**
   * 분석으로 만든 계획을 저장할지.
   *
   * 🔴 **관문의 시험 실행에서는 반드시 `false`다.** 아직 통과하지 않은 계획이 저장소에 남으면
   * 다음 실행이 그것을 재사용해 관문 자체가 무의미해진다.
   */
  readonly persist: boolean;
}

/**
 * 코퍼스 실행용 추출기를 만든다.
 *
 * 기준선 실행과 계획 관문이 **같은 경로로 돌아야 한다** — 갈라 두면 관문이 통과시킨 계획이
 * 기준선에서 다르게 동작한다.
 */
export function createCorpusExtractor(options: CorpusExtractorOptions): {
  readonly extractor: Extractor;
  readonly stats: CorpusExtractorStats;
} {
  const stats: CorpusExtractorStats = { reused: 0 };

  if (options.mode === 'null') {
    return { extractor: new NullExtractor(), stats };
  }

  const extractor: Extractor = {
    name: options.mode,
    extract: async (snapshot: PageSnapshot) => {
      const fingerprint = toFingerprint(snapshot);

      if (options.candidate !== undefined && options.candidate.fingerprint === fingerprint) {
        stats.reused += 1;
        return new PlanExtractor(options.candidate).extract(snapshot);
      }

      // 🔴 분석기 판이 다른 계획은 재사용하지 않는다. 캐시는 만든 코드가 바뀌면 무효다.
      // 🔴 정확 일치가 빗나가도 골격 유사도로 되찾는다 — 지문은 토큰 하나에 통째로 바뀐다.
      const stored = await findPlan(options.root, snapshot);
      if (stored !== undefined) {
        stats.reused += 1;
        return new PlanExtractor(stored).extract(snapshot);
      }

      if (options.mode === 'plan') {
        return new NullExtractor().extract(snapshot);
      }

      const outcome = await new StructuralExtractor().extract(snapshot);
      if (options.persist && outcome.plan !== undefined && outcome.plan.fields.length > 0) {
        await savePlan(options.root, outcome.plan);
      }
      return outcome;
    },
  };

  return { extractor, stats };
}
