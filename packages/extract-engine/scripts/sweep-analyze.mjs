/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-12
 *
 * 온디맨드 구조 분석을 코퍼스 전수에 돌려 설정 저작 화면이 무엇을 받게 되는지 잰다.
 *
 * 🔴 **저장된 스냅샷으로만 돈다.** 네트워크·토큰이 0이고 결정적이다 — 라이브로 재면 엔진이
 * 좋아진 건지 사이트가 바뀐 건지 갈리지 않는다(엔진 원칙).
 *
 * 🔴 **채점이 아니다.** `baseline run`은 정답 대비 정확도를 재고, 이것은 *"화면이 무엇을
 * 보여줄 수 있는가"* 를 잰다 — 필드마다 selector가 있는지, 값이 실리는지, 근거가 비지 않는지.
 * 두 질문이 다르므로 기준선으로 갈음하지 않는다.
 *
 * 사용법:
 *   node scripts/sweep-analyze.mjs            # 요약
 *   node scripts/sweep-analyze.mjs --json     # 표본별 원자료
 */
import { analyzeSnapshot, loadCorpus, loadSnapshots, resolveCorpusDir } from '../dist/index.js';

const asJson = process.argv.includes('--json');
const root = resolveCorpusDir(process.env);
const entries = await loadCorpus(root);
const snapshots = await loadSnapshots(
  root,
  entries.map((entry) => entry.id),
);

const rows = [];
/** 필드 키별 집계. selector가 있는 필드와 없는 필드를 가르는 것이 이 측정의 핵심이다. */
const byKey = new Map();

for (const entry of entries) {
  const snapshot = snapshots.get(entry.id);
  if (snapshot === undefined) continue;

  const result = await analyzeSnapshot(snapshot);

  for (const field of result.fields) {
    const stat = byKey.get(field.key) ?? { total: 0, withSelector: 0, withConfigSelector: 0, strategies: {} };
    stat.total += 1;
    if (field.selector !== undefined) stat.withSelector += 1;
    if (field.configSelector !== undefined) stat.withConfigSelector = (stat.withConfigSelector ?? 0) + 1;
    stat.strategies[field.strategy] = (stat.strategies[field.strategy] ?? 0) + 1;
    byKey.set(field.key, stat);
  }

  rows.push({
    id: entry.id,
    pageType: entry.pageType,
    expectation: entry.expectation,
    verdict: result.pageState.verdict,
    failClosed: result.failClosed,
    failClosedReason: result.failClosedReason ?? '',
    planComplete: result.planComplete,
    fields: result.fields.map((field) => field.key),
    unplanned: result.unplanned.map((field) => field.key),
    rowCount: result.rowPreview?.totalRows ?? 0,
    runtimeAiCalls: result.runtimeAiCalls,
    fieldsWithoutRationale: result.fields.filter((field) => field.rationale.trim() === '').length,
    fieldsWithoutSelector: result.fields.filter((field) => field.selector === undefined).length,
    fieldsWithoutSamples: result.fields.filter((field) => field.sampleValues.length === 0).length,
  });
}

if (asJson) {
  console.log(JSON.stringify(rows, null, 2));
  process.exit(0);
}

const n = rows.length;
const count = (predicate) => rows.filter(predicate).length;
const share = (value) => `${value}/${n} (${Math.round((value / n) * 100)}%)`;

console.log(`표본 ${n}건`);
// 🔴 이 숫자가 대체의 근거다. 현행 AI 분석은 표본마다 AI를 1~2회 부른다.
console.log(`AI 호출 총합: ${rows.reduce((sum, row) => sum + row.runtimeAiCalls, 0)}`);
console.log(`계획 완성: ${share(count((row) => row.planComplete))}`);
console.log(`fail-closed: ${share(count((row) => row.failClosed))}`);
console.log(`근거 빈 필드가 있는 표본: ${share(count((row) => row.fieldsWithoutRationale > 0))}`);
console.log(`값이 안 실린 필드가 있는 표본: ${share(count((row) => row.fieldsWithoutSamples > 0))}`);
console.log(`selector 없는 필드가 있는 표본: ${share(count((row) => row.fieldsWithoutSelector > 0))}`);

const expectFailClosed = rows.filter((row) => row.expectation === 'FAIL_CLOSED');
console.log(
  `\n기대가 FAIL_CLOSED인 표본이 실제로 막히는가: ` +
    `${expectFailClosed.filter((row) => row.failClosed).length}/${expectFailClosed.length}`,
);

console.log('\n필드별 — 🔴 selector가 있는 필드와 메타데이터에서 나오는 필드가 갈린다');
for (const [key, stat] of [...byKey.entries()].sort((a, b) => b[1].total - a[1].total)) {
  const strategies = Object.entries(stat.strategies)
    .map(([name, value]) => `${name} ${value}`)
    .join(' · ');
  console.log(
    `  ${key.padEnd(12)} ${String(stat.total).padStart(3)}건  selector ${stat.withSelector}건  ` +
      `설정용 후보 ${stat.withConfigSelector ?? 0}건  ${strategies}`,
  );
}

const unplanned = rows.filter((row) => row.unplanned.length > 0);
if (unplanned.length > 0) {
  console.log('\n값은 잡혔으나 계획에 못 담은 필드');
  for (const row of unplanned) {
    console.log(`  ${row.id.padEnd(32)} 계획=${row.fields.join('+') || '(없음)'}  못담음=${row.unplanned.join('+')}`);
  }
}
