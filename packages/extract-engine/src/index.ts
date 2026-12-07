/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
export type {
  CorpusExpectation,
  CorpusPageType,
  FieldType,
  GoldenSource,
} from './corpus/field-type.js';
export type { CorpusEntry, GoldenAnswer, GoldenRow, TextBlock } from './corpus/golden.js';
export { selectScorable } from './corpus/golden.js';
export { normalizeText, parseInstant } from './metrics/normalize.js';
export type { PrecisionRecall, RowScore } from './metrics/field-metrics.js';
export {
  scoreBlocks,
  scoreDate,
  scoreExact,
  scoreRows,
  scoreSet,
} from './metrics/field-metrics.js';
export type {
  CalibrationBucket,
  EngineMetrics,
  EntryEvaluation,
} from './metrics/engine-metrics.js';
export { isCorrect, summarize } from './metrics/engine-metrics.js';
export type {
  Baseline,
  EntryDelta,
  PageTypeDelta,
  RegressionReport,
} from './baseline/regression.js';
export { compareBaselines } from './baseline/regression.js';
export type { PageSnapshot } from './engine/snapshot.js';
export type {
  ExtractionPlan,
  ExtractionStrategyKind,
  FieldCandidate,
  FieldPlan,
} from './engine/extraction-plan.js';
export { ANALYZER_VERSION, isCurrentAnalyzer, lowestConfidence, runtimeAiFieldCount } from './engine/extraction-plan.js';
export type { OutputColumn, OutputSchema, ResolvedColumn, ResolvedOutput } from './engine/output-schema.js';
export { ROLE_FIELDS, producedKeys, readOutputSchema, resolveColumns } from './engine/output-schema.js';
export type {
  ExtractionOutcome,
  Extractor,
  FailClosedReason,
  PageStateJudgement,
  PageStateVerdict,
} from './engine/outcome.js';
export { NullExtractor } from './engine/outcome.js';
export {
  structureCoverage,
  toFingerprint,
  toObservationKey,
  toPathTemplate,
  toStructureSignature,
  toStructureTokens,
} from './engine/fingerprint.js';
export type { StructureHint } from './engine/structure-hint.js';
export { hasHint } from './engine/structure-hint.js';
export { loadHint, removeHint, saveHint } from './store/hint-store.js';
export { hintDir } from './store/store-paths.js';
export type { BaselineRunInput, BaselineRunResult, EntryResult, EntryScore } from './harness/evaluate.js';
export { evaluateEntry, runBaseline, scoreEntry } from './harness/evaluate.js';
export type { CaptureInput } from './capture/capture.js';
export type { AccessPlan } from './engine/access-plan.js';
export {
  DEFAULT_ACCESS_PLAN,
  accessPlanFileSchema,
  parseAccessPlan,
  resolveAccessPlan,
} from './engine/access-plan.js';
export { capture } from './capture/capture.js';
export { CORPUS_DIR_ENV, DEFAULT_CORPUS_DIR, resolveCorpusDir } from './store/store-paths.js';
export { loadCorpus, loadCorpusEntry, saveCorpusEntry, setCorpusReviewed } from './store/corpus-store.js';
export { loadSnapshot, loadSnapshots, saveSnapshot } from './store/snapshot-store.js';
export { listBaselineIds, loadBaseline, saveBaseline } from './store/baseline-store.js';
export { ExtractEngineCliUsageError, runExtractEngineCli } from './cli/extract-engine-cli.js';
export { toBlocks } from './strategies/blocks.js';
export { judgePageState } from './strategies/page-state.js';
export { MAYBE_NOISE, NEVER_TEXT, StructuralExtractor } from './strategies/structural-extractor.js';
export type { RowGroup, RowsResult } from './strategies/rows.js';
export { extractRows, findRowGroup } from './strategies/rows.js';
export { denoiseBlocks } from './strategies/block-noise.js';
export type { PlanObservation, SelfCheckResult, SelfCheckSignal } from './monitor/self-check.js';
export { observe, selfCheck } from './monitor/self-check.js';
export { loadObservation, saveObservation } from './store/observation-store.js';
export { PlanExtractor } from './strategies/plan-extractor.js';
export { rowsFromSelector } from './strategies/rows.js';
export { resolvesTo, toSelectorPath } from './strategies/selector-path.js';
export {
  MIN_APPROXIMATE_TOKENS,
  PLAN_MATCH_THRESHOLD,
  countPlans,
  findPlan,
  listPlans,
  loadPlan,
  savePlan,
} from './store/plan-store.js';
export type {
  AttemptResult,
  ReanalysisAttempt,
  ReanalysisStatus,
  ReanalysisTask,
  ReanalysisTrigger,
} from './queue/reanalysis-task.js';
export {
  MAX_ATTEMPTS,
  failedAttemptsSinceSuccess,
  isWorkerActionable,
  markUnsupported,
  mergeTask,
  openTask,
  recordAttempt,
  workableTasks,
} from './queue/reanalysis-task.js';
export {
  enqueueTask,
  loadQueue,
  loadTask,
  removeTask,
  saveTask,
} from './store/queue-store.js';
export { queueDir } from './store/store-paths.js';
export { enqueueForEntry, resolveIfHealthy, triggerFor, triggerForBaseline } from './cli/queue-commands.js';
export { markTaskUnsupported, resolveTask } from './queue/queue-actions.js';
export { escalateToHuman } from './queue/reanalysis-task.js';
export { buildPlan, toPlanDigest } from './engine/extraction-plan.js';
export type { CorpusExtractorMode, CorpusExtractorOptions, CorpusExtractorStats } from './harness/corpus-extractor.js';
export { createCorpusExtractor } from './harness/corpus-extractor.js';
export type { PlanGateResult, RejectionKind } from './harness/plan-gate.js';
export { readCandidateFields, runPlanGate } from './harness/plan-gate.js';
export { proposeFromHint, proposePlan } from './harness/propose-plan.js';
export { PLAN_REJECTED_EXIT_CODE, PlanCommandError, runPlanCommand } from './cli/plan-commands.js';
export type { BriefingInput } from './worker/briefing.js';
export { buildBriefing } from './worker/briefing.js';
export type { ContainerRow, RowGroupRow, StructureDigest } from './worker/structure-digest.js';
export { digestSnapshot, renderStructureDigest } from './worker/structure-digest.js';
export type { SessionDriver, SessionPhase } from './worker/hive-worker.js';
export { hiveDriver } from './worker/hive-worker.js';
export type { WorkerCommandContext } from './cli/worker-commands.js';
export { WorkerCommandError, runWorkerCommand } from './cli/worker-commands.js';
export type {
  ProjectedCollectionConfig,
  ProjectedExtractionSpec,
  ProjectedWebCrawlerConfig,
  ProjectionLoss,
  ProjectionResult,
} from './integration/web-crawler-projection.js';
export { projectToWebCrawlerConfig } from './integration/web-crawler-projection.js';
export type {
  AnalyzeUrlInput,
  AnalyzeUrlResult,
  AnalyzedCandidate,
  AnalyzedField,
  AnalyzedRowPreview,
  UnplannedField,
} from './analyze/analyze-url.js';
export { analyzeSnapshot, analyzeUrl, toOnDemandEntryId } from './analyze/analyze-url.js';
