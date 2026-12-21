/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { applyArgsToUrl } from '@autocast/crawler-kit/url-template';
import { analyzeSnapshot, toOnDemandEntryId } from '../analyze/analyze-url.js';
import { compareBaselines } from '../baseline/regression.js';
import type { CorpusEntry } from '../corpus/golden.js';
import type { CorpusExpectation, CorpusPageType, GoldenSource } from '../corpus/field-type.js';
import { runBaseline } from '../harness/evaluate.js';
import { loadBaseline, listBaselineIds, saveBaseline } from '../store/baseline-store.js';
import { loadCorpus, loadCorpusEntry, saveCorpusEntry } from '../store/corpus-store.js';
import { loadSnapshot, loadSnapshots, saveSnapshot } from '../store/snapshot-store.js';
import { resolveCorpusDir } from '../store/store-paths.js';
import { observe, selfCheck } from '../monitor/self-check.js';
import { toObservationKey } from '../engine/fingerprint.js';
import { accessPlanFileSchema, type AccessPlan } from '../engine/access-plan.js';
import { load } from 'cheerio';
import { judgePageState } from '../strategies/page-state.js';
import { createCorpusExtractor } from '../harness/corpus-extractor.js';
import { StructuralExtractor } from '../strategies/structural-extractor.js';
import { loadObservation, saveObservation } from '../store/observation-store.js';
import { MAX_ATTEMPTS } from '../queue/reanalysis-task.js';
import { QueueCommandError, enqueueForEntry, resolveIfHealthy, runQueueCommand, triggerForBaseline } from './queue-commands.js';
import { PlanCommandError, runPlanCommand } from './plan-commands.js';
import { WorkerCommandError, runWorkerCommand } from './worker-commands.js';

/** CLI 사용자 입력 오류. 실행 실패와 종료 코드를 구분한다. */
export class ExtractEngineCliUsageError extends Error {}

/** 테스트가 브라우저·파일시스템 없이 대체할 수 있도록 주입받는 의존성. */
export interface ExtractEngineCliDependencies {
  capture?: (input: {
    entryId: string;
    url: string;
    accessPlan?: Partial<import('../engine/access-plan.js').AccessPlan>;
  }) => Promise<import('../engine/snapshot.js').PageSnapshot>;
  stdout?: NodeJS.WritableStream;
  stderr?: NodeJS.WritableStream;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  /** `worker run`이 세션을 다루는 통로. 없으면 `--dry-run`만 된다. */
  driver?: import('../worker/session-driver.js').SessionDriver;
}

const PAGE_TYPES: readonly string[] = ['LIST', 'ARTICLE', 'MACRO_REQUIRED', 'FAILURE_CASE'];
const GOLDEN_SOURCES: readonly string[] = ['CRAWLER_REUSE', 'MANUAL', 'HUMAN_HINT', 'ENGINE_DRAFT'];

const USAGE = `사용법: autocast-extract <command>

  snapshot add --id <표본id> --url <주소> [--type <유형>] [--expect <기대>] [--source <정답출처>]
              [--access-plan <파일>] [--force]
      페이지를 렌더해 스냅샷을 뜨고 표본을 코퍼스에 등록한다. 정답은 비어 있고 미검수 상태다.
      --access-plan: 접근 계획 JSON(대기·뷰포트·UA·stealth·추가 헤더). 모르는 키는 거절한다.
      🔴 이미 있는 표본을 다시 뜨면 스냅샷만 갈고 정답·검수 상태는 보존한다.
         정답까지 지우려면 --force를 붙인다.

  analyze --url <주소> [--args <JSON>] [--access-plan <파일>] [--json]
      주소 하나를 구조 분석해 무엇이 뽑히는지 보여준다. 🔴 저장하지 않고 토큰이 들지 않는다.
      크롤러 설정을 짜며 "이 주소에서 무엇이 뽑히나"를 보는 자리이며, 크롤러의 온디맨드
      AI 분석을 대체한다. --args는 URL의 \${name} 템플릿을 채운다.
      🔴 코퍼스에 넣지도 계획을 저장하지도 않는다 — 그것은 snapshot add와 queue add의 일이다.

  corpus list
      코퍼스 표본과 검수 상태를 표로 출력한다.

  baseline run --id <회차id> [--extractor structural|null]
      코퍼스를 전수 재추출해 기준선을 만든다. 미검수 표본은 채점에서 빠진다.
      기본 전략은 structural(구조 휴리스틱), null은 아무것도 뽑지 않는 출발점이다.

  check [--id <표본id>]
      저장된 스냅샷에 추출을 돌려 평소와 다른지 본다(자기 검증). 정답이 필요 없고
      토큰이 들지 않는다 — 열화된 건을 재분석 큐에 넣는다.

  queue list | show --id <표본id> | add --entry <표본id> [--reason <사유>]
        | resolve --id <표본id> [--note <메모>] | unsupported --id <표본id> [--reason <사유>]
        | remove --id <표본id>
      재분석 큐를 다룬다. 분석 워커가 소비할 대상이며 시도 횟수와 이력이 남는다.
      상한(${MAX_ATTEMPTS}회)에 닿으면 사람 대기로 넘어가 워커가 더 소비하지 않는다.
      🔴 unsupported는 remove와 다르다 — 지우면 이력이 사라져 "왜 못 했나"가 없어진다.
      처리 불가는 그 이력을 버리는 결정의 근거 자료로 남기며, 엔진이 좋아져 기준선이
      정상으로 확인하면 자동으로 해소된다.

  plan show --entry <표본id>
      그 표본의 지문·스냅샷 경로와 저장된 계획을 보여준다. 계획 파일 이름이 지문 해시라
      직접 찾을 수 없으므로 워커는 여기서 시작한다.

  plan preview --entry <표본id> [--limit <개수>]
      저장된 계획을 그 표본 스냅샷에 그대로 돌려 원본에서 무엇을 집었는지 보여준다.
      🔴 selector만 봐서는 그것이 무엇을 집었는지 알 수 없다 — 값이 그럴듯한데 다른 것을
      집고 있는 것이 이 도메인의 최대 실패 모드다.

  plan schema --entry <표본id> [--file <스키마.json>] [--clear]
      계획이 내는 값의 이름 계약을 보거나 바꾼다. 🔴 값이 아니라 이름이 대체를 막는다 —
      소비 파이프라인은 symbol·change 같은 열 이름에 의존한다.
      인자 없이 부르면 지금 나오는 출처(title·link·field1..N)와 현재 계약을 보여준다.
      --file 형식: { "rationale": "...", "columns": [{ "key": "symbol", "from": "field1" }] }
      🔴 이름만 바꾸고 값은 그대로다 — Converter처럼 값을 쪼개지 않는다.
      바꿀 때도 관문(실행·채점·전수 회귀)을 그대로 탄다.

  plan propose --entry <표본id> --file <후보.json> [--worker <이름>]
      계획 후보를 관문에 낸다. 🔴 계획 저장소에 직접 쓰는 경로는 없다.
      스키마 → 지문 일치 → 실행 → 채점 → 전수 회귀를 통과해야 저장되며, 통과·거절 모두
      재분석 큐의 시도 이력에 남는다. 후보 파일은 fields 배열만 있으면 되고
      id·지문·다이제스트는 관문이 찍는다. 거절되면 종료 코드 3이다.

  worker run [--limit <건수>] [--entry <표본id>] [--dry-run] [--timeout <초>]
      재분석 큐를 소비한다. 🔴 여기서 처음으로 토큰을 쓴다 — 분석 경로이며 실행 경로가 아니다.
      태스크마다 격리된 작업 공간(스냅샷 사본 + 지시 + 제출 스크립트)을 만들고 Claude Code
      세션을 띄운다. 코퍼스 정답은 주지 않는다. --dry-run이면 작업 공간만 만들고 멈춘다.

  baseline list
      저장된 기준선 회차를 나열한다.

  baseline compare --base <회차id> --head <회차id>
      두 회차를 비교한다. 나빠진 건을 먼저 보여준다.

  유형: ${PAGE_TYPES.join(' | ')}
  기대: EXTRACT | FAIL_CLOSED   정답출처: ${GOLDEN_SOURCES.join(' | ')}
`;

function required(value: string | undefined, name: string): string {
  if (value === undefined || value.length === 0) {
    throw new ExtractEngineCliUsageError(`--${name}이(가) 필요합니다.`);
  }
  return value;
}

function toPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

async function addSnapshot(
  argv: string[],
  root: string,
  deps: Required<Pick<ExtractEngineCliDependencies, 'capture' | 'stdout'>>,
): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      id: { type: 'string' },
      url: { type: 'string' },
      type: { type: 'string' },
      expect: { type: 'string' },
      source: { type: 'string' },
      'access-plan': { type: 'string' },
      force: { type: 'boolean' },
    },
  });

  const id = required(values.id, 'id');
  const url = required(values.url, 'url');
  const pageType = (values.type ?? 'ARTICLE') as CorpusPageType;
  const expectation = (values.expect ?? 'EXTRACT') as CorpusExpectation;
  const goldenSource = (values.source ?? 'MANUAL') as GoldenSource;

  if (!PAGE_TYPES.includes(pageType)) {
    throw new ExtractEngineCliUsageError(`--type은 ${PAGE_TYPES.join(' | ')} 중 하나여야 합니다.`);
  }
  if (!GOLDEN_SOURCES.includes(goldenSource)) {
    throw new ExtractEngineCliUsageError(`--source는 ${GOLDEN_SOURCES.join(' | ')} 중 하나여야 합니다.`);
  }

  /**
   * 🔴 재캡처는 지난 접근 계획을 이어받는다.
   *
   * 계획을 안 물려주면 같은 표본을 다시 뜰 때마다 사람이 파일을 다시 챙겨야 하고, 한 번
   * 빠뜨리면 **다른 조건으로 뜬 스냅샷이 같은 표본 자리에 조용히 들어앉는다.**
   */
  const previous = await loadSnapshot(root, id);
  const accessPlan = (await readAccessPlanFile(values['access-plan'])) ?? previous?.accessPlan;

  /**
   * 🔴 이미 있는 표본의 정답·검수를 조용히 지우지 않는다.
   *
   * 코퍼스는 로컬에만 있고 되살릴 수 없는데, 접근 계획을 고쳐 가며 같은 표본을 다시 뜨는 것이
   * 정상 경로다 — 그때마다 정답이 사라지면 검수 노동이 통째로 날아간다.
   */
  const existing = await loadCorpusEntry(root, id);
  if (existing !== undefined && existing.golden !== undefined && values.force !== true) {
    deps.stdout.write(`기존 표본의 정답·검수 상태를 보존한다: ${id} (지우려면 --force)\n`);
  }

  const snapshot = await deps.capture({ entryId: id, url, accessPlan });

  /**
   * 🔴 실패한 캡처가 멀쩡한 스냅샷을 덮지 않는다.
   *
   * 접근 계획을 고쳐 가며 같은 표본을 다시 뜨는 것이 정상 경로인데, 그 사이 사이트가 잠깐
   * 차단하거나 대기열로 튕기면 **403 페이지가 표본 자리에 조용히 들어앉는다.** 실측에서
   * 그렇게 됐다(200·55행으로 뚫어 둔 스냅샷이 다음 시도의 403으로 덮였다).
   *
   * `FAIL_CLOSED` 기대 표본은 실패가 곧 정답이라 이 방어를 걸지 않는다.
   */
  if (expectation === 'EXTRACT' && values.force !== true && previous !== null) {
    const judged = judgePageState(load(snapshot.html), snapshot);
    const previousJudged = judgePageState(load(previous.html), previous);
    if (judged.verdict === 'OFF_TARGET' && previousJudged.verdict === 'ON_TARGET') {
      deps.stdout.write(`캡처가 목표 페이지가 아니라 기존 스냅샷을 지켰다: ${id}\n`);
      deps.stdout.write(`  이번 캡처: ${judged.reason}\n`);
      deps.stdout.write(`  기존 스냅샷: ${previousJudged.reason}\n`);
      deps.stdout.write('  🔴 덮어쓰려면 --force. 사이트가 정말 바뀐 것인지 먼저 확인한다.\n');
      return;
    }
  }

  await saveSnapshot(root, snapshot);

  const preserved = existing !== undefined && values.force !== true;
  const entry: CorpusEntry = preserved
    ? { ...existing, url, pageType, expectation, goldenSource }
    : { id, url, pageType, expectation, goldenSource, reviewed: false };
  await saveCorpusEntry(root, entry);

  deps.stdout.write(`스냅샷 저장: ${id}\n`);
  deps.stdout.write(`  최종 URL: ${snapshot.finalUrl}${snapshot.finalUrl === url ? '' : '  ⚠ 리다이렉트됨'}\n`);
  deps.stdout.write(`  상태 코드: ${snapshot.statusCode}\n`);
  const inherited = values['access-plan'] === undefined && previous?.accessPlan !== undefined;
  deps.stdout.write(
    `  접근 계획: stealth ${snapshot.accessPlan?.stealth === true ? '켬' : '끔'} · ` +
      `타임아웃 ${snapshot.accessPlan?.timeoutMs ?? 0}ms${inherited ? ' (지난 계획을 이어받음)' : ''}\n`,
  );
  if (entry.reviewed) {
    deps.stdout.write('  검수 상태를 유지했다. 스냅샷이 바뀌었으니 정답이 여전히 맞는지 다시 본다.\n');
  } else {
    deps.stdout.write('  🔴 정답이 비어 있고 미검수 상태다. 정답을 채우고 reviewed를 켜야 기준선에 들어간다.\n');
  }
}

/** 접근 계획 파일을 읽어 검증한다. 모르는 키는 거절한다. */
async function readAccessPlanFile(path: string | undefined): Promise<Partial<AccessPlan> | undefined> {
  if (path === undefined) return undefined;

  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(path, 'utf-8'));
  } catch (error) {
    throw new ExtractEngineCliUsageError(`--access-plan 파일을 읽을 수 없습니다: ${path} (${String(error)})`);
  }

  const parsed = accessPlanFileSchema.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((issue) => `${issue.path.join('.') || '(최상위)'}: ${issue.message}`);
    throw new ExtractEngineCliUsageError(`--access-plan 내용이 올바르지 않습니다:\n  ${detail.join('\n  ')}`);
  }
  return parsed.data as Partial<AccessPlan>;
}

/**
 * 주소 하나를 온디맨드로 구조 분석한다. **저장하지 않고 토큰이 들지 않는다.**
 *
 * 크롤러의 온디맨드 AI 분석(`autocast-crawler analyze-page`)을 대체하는 자리다. 코퍼스에
 * 넣지 않고 계획도 저장하지 않으므로 `snapshot add`와 다르다 — 설정을 짜는 사람이 "이 주소에서
 * 무엇이 뽑히나"만 보는 경로다.
 */
async function analyzeCommand(
  argv: string[],
  deps: Required<Pick<ExtractEngineCliDependencies, 'capture' | 'stdout'>>,
): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      url: { type: 'string' },
      args: { type: 'string' },
      'access-plan': { type: 'string' },
      json: { type: 'boolean' },
    },
  });

  const template = required(values.url, 'url');

  let templateArgs: Record<string, unknown> | undefined;
  if (values.args !== undefined) {
    try {
      templateArgs = JSON.parse(values.args) as Record<string, unknown>;
    } catch (error) {
      throw new ExtractEngineCliUsageError(`--args는 JSON 객체여야 합니다: ${String(error)}`);
    }
  }

  const url = applyArgsToUrl(template, templateArgs);
  const accessPlan = await readAccessPlanFile(values['access-plan']);

  const snapshot = await deps.capture({
    entryId: toOnDemandEntryId(url),
    url,
    ...(accessPlan === undefined ? {} : { accessPlan }),
  });
  const result = await analyzeSnapshot(snapshot);

  if (values.json === true) {
    deps.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  const { stdout } = deps;
  stdout.write(`주소: ${result.requestedUrl}\n`);
  if (result.finalUrl !== result.requestedUrl) {
    stdout.write(`도달: ${result.finalUrl}\n`);
  }
  stdout.write(`지문: ${result.fingerprint}\n`);
  stdout.write(`판정: ${result.pageState.verdict} — ${result.pageState.reason}\n`);
  // 🔴 이 숫자가 이 명령의 존재 이유다 — 크롤러의 AI 분석은 호출마다 AI를 1~2회 부른다.
  stdout.write(`AI 호출: ${result.runtimeAiCalls}회\n`);

  if (result.failClosed) {
    stdout.write(`\n🔴 fail-closed (${result.failClosedReason ?? '사유 없음'}) — 값을 내보내지 않는다.\n`);
  }

  if (result.fields.length > 0) {
    stdout.write('\n필드\n');
    for (const field of result.fields) {
      stdout.write(`  ${field.key} (${field.fieldType}) · ${toPercent(field.confidence)} · ${field.strategy}\n`);
      stdout.write(`    근거: ${field.rationale}\n`);
      if (field.selector !== undefined) stdout.write(`    selector: ${field.selector}\n`);
      for (const sample of field.sampleValues) stdout.write(`    값: ${sample}\n`);
    }
  }

  // 🔴 값이 잡혔는데 계획에 못 담긴 것이 곧 "왜 분석이 안 됐나"의 답이다 — 조용히 버리지 않는다.
  if (result.unplanned.length > 0) {
    stdout.write('\n🔴 값은 잡혔으나 계획에 담지 못한 필드 (selector를 만들지 못했다)\n');
    for (const field of result.unplanned) {
      stdout.write(`  ${field.key} · ${toPercent(field.confidence)}\n`);
      for (const sample of field.sampleValues) stdout.write(`    값: ${sample}\n`);
    }
  }

  if (result.rowPreview !== undefined) {
    const preview = result.rowPreview;
    stdout.write(`\n행 ${preview.totalRows}개 · 칸 ${preview.columns.join(' | ')}\n`);
    for (const row of preview.rows) {
      stdout.write(`  ${preview.columns.map((column) => row[column] ?? '(없음)').join(' | ')}\n`);
    }
  }

  if (!result.planComplete) {
    stdout.write('\n⚠ 계획을 만들지 못했다 — 필드 하나라도 selector가 없으면 불완전한 계획을 만들지 않는다.\n');
  }
  stdout.write('\n🔴 저장하지 않았다. 코퍼스에 넣으려면 `snapshot add`, 재분석을 맡기려면 `queue add`를 쓴다.\n');
}

async function listCorpus(root: string, stdout: NodeJS.WritableStream): Promise<void> {
  const entries = await loadCorpus(root);
  if (entries.length === 0) {
    stdout.write('코퍼스가 비어 있다. `snapshot add`로 표본을 추가한다.\n');
    return;
  }

  stdout.write(`${'표본'.padEnd(24)} ${'유형'.padEnd(16)} ${'정답출처'.padEnd(14)} 검수\n`);
  for (const entry of entries) {
    const reviewed = entry.reviewed ? '✅ 완료' : '⚠ 미검수 (기준선 제외)';
    stdout.write(`${entry.id.padEnd(24)} ${entry.pageType.padEnd(16)} ${entry.goldenSource.padEnd(14)} ${reviewed}\n`);
  }

  const pending = entries.filter((entry) => !entry.reviewed).length;
  stdout.write(`\n총 ${entries.length}건 / 검수 완료 ${entries.length - pending}건\n`);
}

async function runBaselineCommand(
  argv: string[],
  root: string,
  stdout: NodeJS.WritableStream,
  now: () => Date,
): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: { id: { type: 'string' }, extractor: { type: 'string' } },
  });
  const id = required(values.id, 'id');
  const extractorName = values.extractor ?? 'structural';
  if (extractorName !== 'structural' && extractorName !== 'null' && extractorName !== 'plan') {
    throw new ExtractEngineCliUsageError('--extractor는 structural | plan | null 중 하나여야 합니다.');
  }

  const entries = await loadCorpus(root);
  if (entries.length === 0) {
    throw new ExtractEngineCliUsageError('코퍼스가 비어 있어 기준선을 만들 수 없다.');
  }

  const snapshots = await loadSnapshots(root, entries.map((entry) => entry.id));

  // 🔴 **재사용이 정상 경로다.** 지문에 맞는 계획이 있으면 그것을 실행하고(탐색 없음, 토큰 0),
  // 없을 때만 분석해서 계획을 만들어 저장한다. 관문과 같은 경로를 써야 관문이 통과시킨 계획이
  // 기준선에서 다르게 동작하지 않는다.
  const { extractor, stats } = createCorpusExtractor({ root, mode: extractorName, persist: true });

  const { baseline, results, missingSnapshots } = await runBaseline({
    id,
    engineVersion: '0.1.0',
    corpusVersion: String(entries.length),
    entries,
    snapshots,
    extractor,
    now,
  });

  await saveBaseline(root, baseline);

  // 🔴 측정만 하고 끝내면 막힌 건이 어디에도 남지 않는다. 재분석 트리거 열거에 해당하는 것만
  // 큐에 넣는다 — fail-closed를 기대하는 실패 케이스 표본은 `enqueueForEntry`가 걸러 낸다.
  const queued: string[] = [];
  const cleared: string[] = [];
  for (const result of results) {
    const decision = triggerForBaseline(result.outcome, result.score.allCorrect);
    const entry = entries.find((candidate) => candidate.id === result.evaluation.entryId);
    const snapshot = snapshots.get(result.evaluation.entryId);

    if (decision === undefined) {
      // 🔴 고쳐진 건을 큐에서 내리지 않으면 워커가 이미 해결된 문제에 계속 토큰을 쓴다.
      // "막힌 것들" 화면도 거짓말이 된다 — 큐에 남았는데 실제로는 아무 문제가 없다.
      if (await resolveIfHealthy(root, result.evaluation.entryId, now())) {
        cleared.push(result.evaluation.entryId);
      }
      continue;
    }

    if (entry === undefined || snapshot === undefined) {
      continue;
    }

    const task = await enqueueForEntry({
      root,
      entry,
      snapshot,
      trigger: decision.trigger,
      reason: decision.reason,
      now: now(),
    });
    if (task !== undefined) {
      queued.push(`${task.entryId}(${task.trigger})`);
    }
  }

  const { summary } = baseline;
  stdout.write(`기준선 ${baseline.id} — 전략 ${extractor.name} · 표본 ${summary.total}건 (제외 ${baseline.excludedCount}건)\n\n`);
  stdout.write(`  계획 커버리지      ${toPercent(summary.planCoverage)}\n`);
  // 🔴 합계만 보고하지 않는다. 사람이 메운 것이 섞이면 엔진이 좋아졌는지 알 수 없고,
  // 사람 지정 비율이 오르는 것은 개선이 아니라 엔진이 못 따라가고 있다는 신호다.
  stdout.write(
    `    엔진 자력       ${toPercent(summary.planCoverageUnaided)}  ·  사람 지정 ${toPercent(summary.planCoverageHumanAssisted)}\n`,
  );
  stdout.write(`  자동 완료율        ${toPercent(summary.autoCompletionRate)}\n`);
  stdout.write(`  계획 적용 정확도   ${toPercent(summary.accuracyOnAutoCompleted)}  (목표 100%)\n`);
  stdout.write(`  조용한 실패율      ${toPercent(summary.silentFailureRate)}  (전체 대비)\n`);
  stdout.write(`  fail-closed 탐지율 ${toPercent(summary.failClosedDetectionRate)}\n`);
  stdout.write(`  계획 재사용률      ${toPercent(summary.total === 0 ? 0 : stats.reused / summary.total)}  (${stats.reused}/${summary.total})\n`);

  const fields = Object.entries(summary.meanFieldF1);
  if (fields.length > 0) {
    stdout.write('\n  자동 통과 건의 필드별 평균 F1 — 정확도가 0%여도 이 값이 오르면 개선이다\n');
    for (const [field, score] of fields) {
      stdout.write(`    ${field.padEnd(14)} ${score.toFixed(3)}\n`);
    }
  }

  if (queued.length > 0) {
    stdout.write(`\n재분석 큐에 넣은 건 ${queued.length}: ${queued.join(', ')}\n`);
  }
  if (cleared.length > 0) {
    stdout.write(`재분석 큐에서 해소된 건 ${cleared.length}: ${cleared.join(', ')}\n`);
  }

  if (missingSnapshots.length > 0) {
    stdout.write(`\n⚠ 스냅샷 없는 표본 ${missingSnapshots.length}건: ${missingSnapshots.join(', ')}\n`);
  }
  if (baseline.excludedCount > 0) {
    stdout.write(`⚠ 미검수라 채점에서 뺀 표본 ${baseline.excludedCount}건\n`);
  }

  /**
   * 🔴 **정답을 엔진 출력에서 뜬 표본은 채점이 순환에 가깝다.** 잘 맞는 것이 당연하므로
   * 그 건수를 함께 보고하지 않으면 "정확도 100%"를 잘못 읽는다 — 회귀 감시로는 여전히
   * 쓸모가 있지만 **엔진 실력의 증거는 아니다.**
   */
  const scored = new Set(results.map((result) => result.evaluation.entryId));
  const drafted = entries.filter((entry) => scored.has(entry.id) && entry.goldenSource === 'ENGINE_DRAFT');
  if (drafted.length > 0) {
    stdout.write(
      `⚠ 정답을 엔진 출력에서 뜬 표본 ${drafted.length}/${summary.total}건 — 이 표본의 채점은 회귀 감시이지 실력 증명이 아니다\n`,
    );
  }
}

/**
 * 자기 검증을 돌린다.
 *
 * 🔴 **매 실행이 무료 회귀 테스트다.** 정답 없이 "평소와 다른가"만 보므로 토큰이 들지 않고,
 * 사이트가 개편돼 계획이 깨지는 것을 사람이 발견하기 전에 잡는다.
 */
async function checkCommand(
  argv: string[],
  root: string,
  stdout: NodeJS.WritableStream,
  now: () => Date,
): Promise<void> {
  const { values } = parseArgs({ args: argv, options: { id: { type: 'string' } } });
  const entries = (await loadCorpus(root)).filter(
    (entry) => values.id === undefined || entry.id === values.id,
  );
  if (entries.length === 0) {
    throw new ExtractEngineCliUsageError('검사할 표본이 없다.');
  }

  const snapshots = await loadSnapshots(root, entries.map((entry) => entry.id));
  const extractor = new StructuralExtractor();
  const queued: string[] = [];

  for (const entry of entries) {
    const snapshot = snapshots.get(entry.id);
    if (snapshot === undefined) {
      continue;
    }

    const outcome = await extractor.extract(snapshot);
    // 🔴 관측은 지문이 아니라 감시 키에 붙인다. 지문에 붙이면 사이트 개편으로 지문이 바뀌는
    // 순간 "평소"를 잃어 열화를 못 잡는다 — 그것이 잡아야 할 사고 그 자체다.
    const key = toObservationKey(snapshot);
    const before = await loadObservation(root, key);
    const result = selfCheck(outcome, before);

    await saveObservation(root, { ...observe(outcome, before, now()), planId: key });

    if (result.signals.length === 0) {
      continue;
    }

    stdout.write(`${result.healthy ? '⚠' : '🔴'} ${entry.id}\n`);
    for (const signal of result.signals) {
      stdout.write(`    [${signal.severity}] ${signal.name} — ${signal.detail}\n`);
    }
    if (!result.healthy) {
      // 🔴 목록만 출력하고 끝내면 워커가 소비할 대상이 없다. 파일로 남겨야 시도 횟수가 세지고
      // 재분석 상한(무한 루프 방지)이 성립한다.
      const task = await enqueueForEntry({
        root,
        entry,
        snapshot,
        trigger: 'SELF_CHECK',
        reason: result.signals.map((signal) => `${signal.name}(${signal.severity})`).join(' · '),
        now: now(),
      });
      if (task !== undefined) {
        queued.push(entry.id);
      }
    }
  }

  stdout.write(`\n표본 ${entries.length}건 검사 — 재분석 큐에 넣은 건 ${queued.length}건\n`);
  if (queued.length > 0) {
    stdout.write(`  ${queued.join(', ')}\n`);
  }
}

async function compareCommand(argv: string[], root: string, stdout: NodeJS.WritableStream): Promise<void> {
  const { values } = parseArgs({ args: argv, options: { base: { type: 'string' }, head: { type: 'string' } } });
  const base = await loadBaseline(root, required(values.base, 'base'));
  const head = await loadBaseline(root, required(values.head, 'head'));

  if (base === null || head === null) {
    throw new ExtractEngineCliUsageError('기준선 회차를 찾을 수 없다. `baseline list`로 확인한다.');
  }

  const report = compareBaselines(base, head);

  stdout.write(`${report.baseId} → ${report.headId}\n\n`);
  stdout.write(`🔴 나빠진 건 ${report.regressed.length}\n`);
  for (const delta of report.regressed) {
    stdout.write(`  ${delta.entryId} (${delta.pageType})  ${delta.planDigestChange ?? '계획 동일'}\n`);
  }

  stdout.write(`\n좋아진 건 ${report.improved.length}\n`);
  for (const delta of report.improved) {
    stdout.write(`  ${delta.entryId} (${delta.pageType})\n`);
  }

  stdout.write('\n유형별 정확도\n');
  for (const delta of report.byPageType) {
    const before = delta.before === null ? '표본 없음' : toPercent(delta.before);
    const after = delta.after === null ? '표본 없음' : toPercent(delta.after);
    const arrow =
      delta.before === null || delta.after === null
        ? ' '
        : delta.after > delta.before
          ? '▲'
          : delta.after < delta.before
            ? '▼'
            : '=';
    stdout.write(`  ${delta.pageType.padEnd(16)} ${before} → ${after} ${arrow}\n`);
  }

  if (report.onlyInBase.length > 0 || report.onlyInHead.length > 0) {
    stdout.write(`\n⚠ 코퍼스가 바뀌었다 — 이전만: ${report.onlyInBase.length}건, 이번만: ${report.onlyInHead.length}건\n`);
  }
}

/** `autocast-extract` CLI를 실행하고 종료 코드를 반환한다. 성공 0, 사용자 오류 1, 실행 실패 2. */
export async function runExtractEngineCli(
  argv: string[],
  deps: ExtractEngineCliDependencies = {},
): Promise<number> {
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  const root = resolveCorpusDir(deps.env ?? process.env);
  const now = deps.now ?? (() => new Date());

  try {
    const [command, subcommand, ...rest] = argv;

    if (command === undefined || command === 'help' || command === '--help') {
      stdout.write(USAGE);
      return 0;
    }

    if (command === 'snapshot' && subcommand === 'add') {
      const doCapture = deps.capture ?? (await import('../capture/capture.js')).capture;
      await addSnapshot(rest, root, { capture: doCapture, stdout });
      return 0;
    }

    if (command === 'analyze') {
      const doCapture = deps.capture ?? (await import('../capture/capture.js')).capture;
      await analyzeCommand([subcommand, ...rest].filter((value): value is string => value !== undefined), {
        capture: doCapture,
        stdout,
      });
      return 0;
    }

    if (command === 'corpus' && subcommand === 'list') {
      await listCorpus(root, stdout);
      return 0;
    }

    if (command === 'baseline' && subcommand === 'run') {
      await runBaselineCommand(rest, root, stdout, now);
      return 0;
    }

    if (command === 'check') {
      await checkCommand([subcommand, ...rest].filter((value): value is string => value !== undefined), root, stdout, now);
      return 0;
    }

    if (command === 'plan') {
      const entries = await loadCorpus(root);
      // 🔴 `await` 없이 반환하면 이 try/catch를 빠져나가 사용자 오류가 스택 트레이스로 터진다.
      return await runPlanCommand(subcommand, rest, {
        root,
        entries,
        snapshots: await loadSnapshots(root, entries.map((entry) => entry.id)),
        now,
      }, stdout);
    }

    if (command === 'worker') {
      const entries = await loadCorpus(root);
      return await runWorkerCommand(subcommand, rest, {
        root,
        entries,
        snapshots: await loadSnapshots(root, entries.map((entry) => entry.id)),
        now,
        ...(deps.driver === undefined ? {} : { driver: deps.driver }),
      }, stdout);
    }

    if (command === 'queue') {
      await runQueueCommand(subcommand, rest, root, stdout, {
        entries: () => loadCorpus(root),
        snapshots: (entries) => loadSnapshots(root, entries.map((entry) => entry.id)),
        now,
      });
      return 0;
    }

    if (command === 'baseline' && subcommand === 'list') {
      const ids = await listBaselineIds(root);
      stdout.write(ids.length === 0 ? '기준선이 없다.\n' : `${ids.join('\n')}\n`);
      return 0;
    }

    if (command === 'baseline' && subcommand === 'compare') {
      await compareCommand(rest, root, stdout);
      return 0;
    }

    throw new ExtractEngineCliUsageError(`알 수 없는 명령: ${[command, subcommand].filter(Boolean).join(' ')}`);
  } catch (error) {
    if (
      error instanceof ExtractEngineCliUsageError ||
      error instanceof QueueCommandError ||
      error instanceof PlanCommandError ||
      error instanceof WorkerCommandError
    ) {
      stderr.write(`${error.message}\n\n${USAGE}`);
      return 1;
    }

    stderr.write(`실행 실패: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
}
