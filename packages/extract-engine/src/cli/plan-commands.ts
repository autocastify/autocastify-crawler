/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import type { CorpusEntry, GoldenAnswer } from '../corpus/golden.js';
import { toFingerprint } from '../engine/fingerprint.js';
import { producedKeys, resolveColumns } from '../engine/output-schema.js';
import type { PageSnapshot } from '../engine/snapshot.js';
import { proposePlan } from '../harness/propose-plan.js';
import { PlanExtractor } from '../strategies/plan-extractor.js';
import { findPlan } from '../store/plan-store.js';
import { snapshotDir } from '../store/store-paths.js';

/** 계획 명령이 쓰는 사용자 입력 오류. */
export class PlanCommandError extends Error {}

/** 관문이 후보를 거절했을 때의 종료 코드. 사용자 오류(1)·실행 실패(2)와 구분한다. */
export const PLAN_REJECTED_EXIT_CODE = 3;

interface PlanCommandContext {
  readonly root: string;
  readonly entries: readonly CorpusEntry[];
  readonly snapshots: ReadonlyMap<string, PageSnapshot>;
  readonly now: () => Date;
}

function requireEntry(context: PlanCommandContext, entryId: string | undefined): {
  readonly entry: CorpusEntry;
  readonly snapshot: PageSnapshot;
} {
  if (entryId === undefined) {
    throw new PlanCommandError('--entry가 필요합니다.');
  }

  const entry = context.entries.find((candidate) => candidate.id === entryId);
  if (entry === undefined) {
    throw new PlanCommandError(`코퍼스에 ${entryId}가 없다.`);
  }

  const snapshot = context.snapshots.get(entryId);
  if (snapshot === undefined) {
    throw new PlanCommandError(`${entryId}의 스냅샷이 없다. 계획은 스냅샷 위에서 판정한다.`);
  }

  return { entry, snapshot };
}

/**
 * 표본 하나의 현재 계획과 작업에 필요한 좌표를 보여준다.
 *
 * 워커가 가장 먼저 부르는 명령이다 — **계획 파일 이름이 지문 해시라 사람도 워커도 눈으로
 * 찾을 수 없다.**
 */
async function showPlan(argv: string[], context: PlanCommandContext, stdout: NodeJS.WritableStream): Promise<void> {
  const { values } = parseArgs({ args: argv, options: { entry: { type: 'string' } } });
  const { entry, snapshot } = requireEntry(context, values.entry);
  const fingerprint = toFingerprint(snapshot);

  stdout.write(`${entry.id} — ${entry.pageType} / ${entry.expectation}\n`);
  stdout.write(`  지문        ${fingerprint}\n`);
  stdout.write(`  스냅샷      ${join(snapshotDir(context.root, entry.id), 'page.html')}\n`);
  stdout.write(`  최종 URL    ${snapshot.finalUrl}\n`);
  stdout.write(`  정답 검수   ${entry.reviewed ? '완료' : '⚠ 미검수 — 이 상태로는 계획을 채택할 수 없다'}\n\n`);

  // 🔴 실행 경로와 같은 조회를 쓴다. 여기만 정확 일치로 두면 화면이 "계획 없음"인데 실제로는
  // 근사 조회로 붙는 계획이 돌아, 사람이 본 것과 도는 것이 갈린다.
  const plan = await findPlan(context.root, snapshot);
  if (plan === undefined) {
    stdout.write('저장된 계획 없음 — 매 실행이 분석 경로로 흐른다.\n');
    return;
  }
  if (plan.fingerprint !== fingerprint) {
    stdout.write(`  ⚠ 근사 조회로 붙은 계획이다 — 계획 지문 ${plan.fingerprint}\n`);
  }

  stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
}

/**
 * 계획이 원본에서 무엇을 집었는지 보여준다.
 *
 * 🔴 **selector만 봐서는 그것이 무엇을 집었는지 알 수 없다.** 값이 그럴듯한데 다른 것을 집고
 * 있는 것이 이 도메인의 최대 실패 모드다 — 콘솔 화면과 **같은 것을 CLI에서도 볼 수 있어야**
 * 표면마다 다른 판단을 하지 않는다.
 */
async function previewPlan(argv: string[], context: PlanCommandContext, stdout: NodeJS.WritableStream): Promise<void> {
  const { values } = parseArgs({ args: argv, options: { entry: { type: 'string' }, limit: { type: 'string' } } });
  const { entry, snapshot } = requireEntry(context, values.entry);
  const fingerprint = toFingerprint(snapshot);

  const plan = await findPlan(context.root, snapshot);
  if (plan === undefined) {
    throw new PlanCommandError(`저장된 계획이 없다: ${fingerprint}`);
  }

  const limit = Number(values.limit ?? '8');
  const outcome = await new PlanExtractor(plan).extract(snapshot);

  stdout.write(`${entry.id} — ${fingerprint}
`);
  stdout.write(`  요청 → 도달 ${snapshot.requestedUrl}
`);
  stdout.write(`               ${snapshot.finalUrl}`);
  stdout.write(snapshot.requestedUrl === snapshot.finalUrl ? '\n' : '  ⚠ 다른 곳에 도달했다\n');
  stdout.write(`  목표 상태   ${outcome.pageState.verdict} · ${outcome.pageState.reason}\n`);
  if (outcome.failClosed) {
    stdout.write(`  fail-closed ${outcome.failClosedReason ?? ''}\n`);
  }
  stdout.write('\n');

  for (const field of plan.fields) {
    const samples = previewSamples(outcome.values, field.fieldType);
    const instruction = field.chosen.instruction as { selector?: string } | undefined;
    stdout.write(`${field.fieldType} (${samples.length}개) ${instruction?.selector ?? '(메타데이터)'}\n`);
    if (samples.length === 0) {
      stdout.write('  🔴 아무것도 집지 못했다\n');
    }
    for (const sample of samples.slice(0, limit)) {
      stdout.write(`  ${sample.length > 160 ? `${sample.slice(0, 160)}…` : sample}\n`);
    }
    if (samples.length > limit) {
      stdout.write(`  … 앞 ${limit}개만 보여준다 (--limit으로 늘린다)\n`);
    }
    stdout.write('\n');
  }

  if (outcome.noiseRegions.length > 0) {
    stdout.write(`노이즈로 버린 영역 (${outcome.noiseRegions.length}): ${outcome.noiseRegions.join(' · ')}\n`);
  }
}

/** 필드가 실제로 집은 것을 사람이 읽을 수 있게 자른다. */
function previewSamples(values: GoldenAnswer, fieldType: string): string[] {
  const trim = (value: string): string => value.replace(/\s+/gu, ' ').trim();
  if (fieldType === 'TITLE') return values.title === undefined ? [] : [trim(values.title)];
  if (fieldType === 'DATE') return values.publishedAt === undefined ? [] : [trim(values.publishedAt)];
  if (fieldType === 'BODY') return (values.body ?? []).map((block) => trim(block.text));
  if (fieldType === 'ATTACHMENT') return [...(values.attachments ?? [])].map(trim);
  if (fieldType === 'LINK') return [...(values.links ?? [])].map(trim);
  if (fieldType === 'ROW') {
    return (values.rows ?? []).map((row) =>
      trim(
        Object.entries(row.fields)
          .map(([key, value]) => `${key}=${value ?? '(없음)'}`)
          .join(' · '),
      ),
    );
  }
  return [];
}

/**
 * 계획 후보를 관문에 낸다.
 *
 * 🔴 **저장소에 직접 쓰는 경로는 없다.** 후보는 반드시 여기를 통과해야 하며, 통과 여부와
 * 거절 사유는 재분석 큐의 시도 이력에 남는다.
 */
async function proposePlanCommand(
  argv: string[],
  context: PlanCommandContext,
  stdout: NodeJS.WritableStream,
): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { entry: { type: 'string' }, file: { type: 'string' }, worker: { type: 'string' } },
  });
  const { entry, snapshot } = requireEntry(context, values.entry);
  if (values.file === undefined) {
    throw new PlanCommandError('--file이 필요합니다. 후보 계획 JSON 경로를 넘긴다.');
  }

  let candidate: unknown;
  try {
    candidate = JSON.parse(await readFile(values.file, 'utf-8'));
  } catch (error) {
    throw new PlanCommandError(`후보 파일을 읽을 수 없다: ${error instanceof Error ? error.message : String(error)}`);
  }

  const worker = values.worker ?? 'human';
  // 관문 통과·거절과 시도 이력 기록·저장은 화면(HTTP)과 공유한다 — 경로마다 다르게 남으면
  // "몇 번 실패했는가"가 어디서 처리했느냐에 따라 달라진다.
  const result = await proposePlan({
    root: context.root,
    entry,
    snapshot,
    entries: context.entries,
    snapshots: context.snapshots,
    candidate,
    worker,
    now: context.now,
  });

  if (!result.accepted) {
    stdout.write(`거절 — [${result.step}] ${result.reason}\n`);
    if (result.rejection === 'NEEDS_HUMAN') {
      stdout.write('  다시 내도 결과가 같다. 사람이 먼저 처리해야 한다.\n');
    }
    return PLAN_REJECTED_EXIT_CODE;
  }

  stdout.write(`채택 — ${result.reason}\n`);
  stdout.write(`  계획 ${result.plan!.id}\n  다이제스트 ${result.plan!.digest}\n`);
  return 0;
}

/**
 * 계획이 내는 값의 **이름 계약**을 보거나 바꾼다.
 *
 * 🔴 **이것이 기존 크롤러 대체의 실제 관문이다.** 소비 파이프라인은 `symbol`·`change` 같은
 * 열 이름에 의존하므로, 엔진 값이 더 정확해도 이름이 다르면 갈아탈 수 없다.
 *
 * 🔴 **관문을 그대로 탄다.** 이름만 바꾸는 일이라도 계획을 고치는 것이므로 스키마 검사 →
 * 실행 → 채점 → 전수 회귀를 거친다 — 저장소에 직접 쓰는 경로를 만들지 않는다는 규칙에
 * 예외를 두면 그 예외가 곧 기본값이 된다.
 */
async function schemaCommand(
  argv: string[],
  context: PlanCommandContext,
  stdout: NodeJS.WritableStream,
): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { entry: { type: 'string' }, file: { type: 'string' }, clear: { type: 'boolean' } },
  });
  const { entry, snapshot } = requireEntry(context, values.entry);

  const plan = await findPlan(context.root, snapshot);
  if (plan === undefined) {
    throw new PlanCommandError(`저장된 계획이 없다 — 이름 계약은 계획에 붙는다: ${toFingerprint(snapshot)}`);
  }

  if (values.file === undefined && values.clear !== true) {
    const outcome = await new PlanExtractor(plan).extract(snapshot);
    const keys = producedKeys(outcome.values);
    const { columns, missing } = resolveColumns(keys, plan.outputSchema);

    stdout.write(`${entry.id} — 계획 ${plan.id}\n`);
    stdout.write(`  이름 계약   ${plan.outputSchema === undefined ? '없음 — 엔진 키가 그대로 나간다' : plan.outputSchema.rationale}\n`);
    stdout.write(`  나오는 출처 ${keys.length === 0 ? '(없음)' : keys.join(' · ')}\n\n`);
    for (const column of columns) {
      stdout.write(`  ${column.named ? '●' : '○'} ${column.key}${column.name === column.key ? '' : ` (${column.name})`} ← ${column.from}\n`);
    }
    if (missing.length > 0) {
      stdout.write(`\n  🔴 계약이 요구하는데 안 나온 출처: ${missing.join(', ')}\n`);
    }
    stdout.write('\n  ● 계약이 이름을 지어 준 열 · ○ 이름이 없어 엔진 키로 나가는 열\n');
    return 0;
  }

  let outputSchema: unknown;
  if (values.file !== undefined) {
    try {
      outputSchema = JSON.parse(await readFile(values.file, 'utf-8'));
    } catch (error) {
      throw new PlanCommandError(`스키마 파일을 읽을 수 없다: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // 필드는 그대로 두고 이름 계약만 갈아 끼운다 — 관문이 다시 실행·채점·전수 회귀를 돌린다.
  const candidate =
    values.clear === true ? { fields: plan.fields } : { fields: plan.fields, outputSchema };

  const result = await proposePlan({
    root: context.root,
    entry,
    snapshot,
    entries: context.entries,
    snapshots: context.snapshots,
    candidate,
    worker: 'human-schema',
    now: context.now,
  });

  if (!result.accepted) {
    stdout.write(`거절 — [${result.step}] ${result.reason}\n`);
    return PLAN_REJECTED_EXIT_CODE;
  }

  stdout.write(`${values.clear === true ? '이름 계약을 뗐다' : '이름 계약을 붙였다'} — ${result.reason}\n`);
  stdout.write(`  계획 ${result.plan!.id}\n  다이제스트 ${result.plan!.digest}\n`);
  return 0;
}

/** `autocast-extract plan <subcommand>`를 처리한다. 반환값은 종료 코드다. */
export async function runPlanCommand(
  subcommand: string | undefined,
  argv: string[],
  context: PlanCommandContext,
  stdout: NodeJS.WritableStream,
): Promise<number> {
  if (subcommand === 'show') {
    await showPlan(argv, context, stdout);
    return 0;
  }
  if (subcommand === 'preview') {
    await previewPlan(argv, context, stdout);
    return 0;
  }
  if (subcommand === 'propose') {
    return proposePlanCommand(argv, context, stdout);
  }
  if (subcommand === 'schema') {
    return schemaCommand(argv, context, stdout);
  }

  throw new PlanCommandError(`알 수 없는 plan 하위 명령: ${subcommand ?? '(없음)'}`);
}
