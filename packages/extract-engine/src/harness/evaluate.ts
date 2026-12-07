/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { Baseline } from '../baseline/regression.js';
import type { CorpusEntry } from '../corpus/golden.js';
import { selectScorable } from '../corpus/golden.js';
import type { Extractor, ExtractionOutcome } from '../engine/outcome.js';
import type { PageSnapshot } from '../engine/snapshot.js';
import type { PrecisionRecall, RowScore } from '../metrics/field-metrics.js';
import { scoreBlocks, scoreDate, scoreExact, scoreRows, scoreSet } from '../metrics/field-metrics.js';
import type { EntryEvaluation } from '../metrics/engine-metrics.js';
import { summarize } from '../metrics/engine-metrics.js';

/**
 * 표본 하나의 필드별 채점 결과.
 *
 * 정답에 없는 필드는 `undefined`로 남는다 — **그 페이지에 없는 필드까지 채점하면** 첨부가
 * 없는 정상 페이지가 매번 감점된다.
 */
export interface EntryScore {
  readonly entryId: string;
  readonly title?: boolean;
  readonly date?: boolean;
  readonly body?: PrecisionRecall;
  readonly attachments?: PrecisionRecall;
  readonly links?: PrecisionRecall;
  readonly rows?: RowScore;
  /**
   * 정답에 있는 모든 필드가 완전히 맞았는가.
   *
   * 🔴 부분 점수를 인정하지 않는다. **계획이 붙은 페이지의 목표 정확도는 100%**이며, 같은
   * 구조의 페이지는 틀릴 수가 없다 — 하나라도 어긋나면 계획이 깨진 것이다.
   */
  readonly allCorrect: boolean;
}

/** P/R/F1 필드는 F1이 1일 때만 통과다. 부분 점수를 "맞음"으로 세지 않는다. */
function isPerfect(score: PrecisionRecall | undefined): boolean {
  return score === undefined || score.f1 === 1;
}

/** 정답과 추출값을 필드별로 채점한다. */
export function scoreEntry(entry: CorpusEntry, outcome: ExtractionOutcome): EntryScore {
  const golden = entry.golden ?? {};
  const values = outcome.values;

  const title = golden.title === undefined ? undefined : scoreExact(values.title, golden.title);
  const date = golden.publishedAt === undefined ? undefined : scoreDate(values.publishedAt, golden.publishedAt);
  const body = golden.body === undefined ? undefined : scoreBlocks(values.body, golden.body);
  const attachments =
    golden.attachments === undefined ? undefined : scoreSet(values.attachments, golden.attachments);
  const links = golden.links === undefined ? undefined : scoreSet(values.links, golden.links);
  const rows = golden.rows === undefined ? undefined : scoreRows(values.rows, golden.rows);

  const allCorrect =
    (title ?? true) &&
    (date ?? true) &&
    isPerfect(body) &&
    isPerfect(attachments) &&
    isPerfect(links) &&
    (rows === undefined || (rows.countMatches && rows.fieldScore.f1 === 1));

  return { entryId: entry.id, title, date, body, attachments, links, rows, allCorrect };
}

/** 표본 하나에 대한 하네스 실행 결과. */
export interface EntryResult {
  readonly evaluation: EntryEvaluation;
  readonly score: EntryScore;
  readonly outcome: ExtractionOutcome;
}

/** 엔진 결과와 채점을 합쳐 표본 하나의 평가를 만든다. */
export function evaluateEntry(entry: CorpusEntry, outcome: ExtractionOutcome): EntryResult {
  const score = scoreEntry(entry, outcome);

  return {
    evaluation: {
      entryId: entry.id,
      pageType: entry.pageType,
      expectation: entry.expectation,
      planned: outcome.planId !== null,
      failClosed: outcome.failClosed,
      fieldsAllCorrect: score.allCorrect,
      confidence: lowestOf(outcome.fieldConfidences),
      planDigest: outcome.planDigest,
      // 🔴 사람이 찍어 준 힌트가 들어간 계획인지 남긴다. 안 남기면 커버리지를 엔진 자력과
      // 사람 지정으로 가를 수 없고, **사람이 메운 것이 엔진 성능으로 집계된다.**
      humanAssisted: outcome.plan?.fields.some((field) => field.chosen.strategy === 'HUMAN_HINT') === true,
      fieldF1: toFieldF1(score),
    },
    score,
    outcome,
  };
}

/** 채점 결과를 필드별 F1로 편다. 이진 필드(제목·날짜)는 맞으면 1, 틀리면 0이다. */
function toFieldF1(score: EntryScore): Record<string, number> {
  const fieldF1: Record<string, number> = {};

  if (score.title !== undefined) fieldF1['title'] = score.title ? 1 : 0;
  if (score.date !== undefined) fieldF1['publishedAt'] = score.date ? 1 : 0;
  if (score.body !== undefined) fieldF1['body'] = score.body.f1;
  if (score.attachments !== undefined) fieldF1['attachments'] = score.attachments.f1;
  if (score.links !== undefined) fieldF1['links'] = score.links.f1;
  if (score.rows !== undefined) fieldF1['rows'] = score.rows.fieldScore.f1;

  return fieldF1;
}

function lowestOf(confidences: Readonly<Record<string, number>>): number | null {
  const values = Object.values(confidences);
  return values.length === 0 ? null : Math.min(...values);
}

/** 기준선 한 회차를 돌리는 데 필요한 것. */
export interface BaselineRunInput {
  readonly id: string;
  readonly engineVersion: string;
  readonly corpusVersion: string;
  readonly entries: readonly CorpusEntry[];
  /** 표본 id → 저장된 스냅샷 */
  readonly snapshots: ReadonlyMap<string, PageSnapshot>;
  readonly extractor: Extractor;
  /** 시각 주입. 테스트에서 고정하기 위함이다. */
  readonly now?: () => Date;
}

/** 스냅샷이 없는 표본. 채점 대상에서 빠지므로 조용히 넘기지 않고 함께 돌려준다. */
export interface BaselineRunResult {
  readonly baseline: Baseline;
  readonly results: readonly EntryResult[];
  readonly missingSnapshots: readonly string[];
}

/**
 * 코퍼스를 전수 재추출해 기준선 한 회차를 만든다.
 *
 * 🔴 **미검수 정답은 채점하지 않는다.** 기존 크롤러 결과를 초안으로 재활용하는 이상, 검수되지
 * 않은 정답이 섞이면 그 오류가 이후 모든 회귀 비교의 기준이 된다. 제외된 건수는
 * `Baseline.excludedCount`로 함께 남긴다 — 조용히 빼면 표본이 줄어든 것을 아무도 모른다.
 */
export async function runBaseline(input: BaselineRunInput): Promise<BaselineRunResult> {
  const { scorable, excluded } = selectScorable(input.entries);
  const results: EntryResult[] = [];
  const missingSnapshots: string[] = [];

  for (const entry of scorable) {
    const snapshot = input.snapshots.get(entry.id);
    if (snapshot === undefined) {
      missingSnapshots.push(entry.id);
      continue;
    }

    results.push(evaluateEntry(entry, await input.extractor.extract(snapshot)));
  }

  const evaluations = results.map((result) => result.evaluation);
  const now = input.now ?? (() => new Date());

  return {
    baseline: {
      id: input.id,
      runAt: now().toISOString(),
      engineVersion: input.engineVersion,
      corpusVersion: input.corpusVersion,
      excludedCount: excluded.length,
      evaluations,
      summary: summarize(evaluations),
    },
    results,
    missingSnapshots,
  };
}
