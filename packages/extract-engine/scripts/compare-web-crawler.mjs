/**
 * 기존 크롤러와 추출 엔진을 같은 스냅샷·같은 지표로 나란히 잰다.
 *
 * 🔴 라이브가 아니라 **저장된 스냅샷**으로 잰다. 라이브로 재면 "엔진이 좋아진 것"과 "사이트가
 * 바뀐 것"이 갈리지 않는다.
 *
 * 🔴 기존 크롤러는 `dist` 파일 경로로 직접 부른다 — **"브라우저 없이 HTML만으로 추출"이
 * 그 패키지의 공개 계약이 아니기 때문**이며, 그 사실 자체가 이 비교의 결과 중 하나다.
 *
 * 사용법: node scripts/compare-web-crawler.mjs
 */
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { load } from 'cheerio';

import { loadCorpus } from '../dist/store/corpus-store.js';
import { loadSnapshots } from '../dist/store/snapshot-store.js';
import { loadPlan } from '../dist/store/plan-store.js';
import { resolveCorpusDir } from '../dist/store/store-paths.js';
import { toFingerprint } from '../dist/engine/fingerprint.js';
import { StructuralExtractor } from '../dist/strategies/structural-extractor.js';
import { PlanExtractor } from '../dist/strategies/plan-extractor.js';
import { projectToWebCrawlerConfig } from '../dist/integration/web-crawler-projection.js';
import { toBlocks } from '../dist/strategies/blocks.js';
import { denoiseBlocks } from '../dist/strategies/block-noise.js';
import { scoreBlocks } from '../dist/metrics/field-metrics.js';

const CRAWLER_EXTRACTOR = resolve(
  '../web-crawler/dist/core/cheerio/cheerio-web-crawler-extractor.class.js',
);

const root = resolveCorpusDir(process.env);

/** 기존 크롤러가 요구하는 최소 페이지. `page.content()`만 쓴다. */
const stubPage = (html) => ({ content: async () => html });

/** HTML 조각을 엔진과 **같은 분할기**로 블록으로 만든다. 형식을 맞춰야 남는 차이가 컨테이너 선택이 된다. */
function toBlocksFromHtml(html) {
  const $ = load(`<div id="__wrap">${html}</div>`);
  const container = $('#__wrap').get(0);
  return container === undefined ? [] : toBlocks($, container);
}

function pct(value) {
  return `${(value * 100).toFixed(1)}%`;
}

async function main() {
  const { CheerioWebCrawlerExtractor } = await import(pathToFileURL(CRAWLER_EXTRACTOR).href);
  const crawler = new CheerioWebCrawlerExtractor();

  const entries = (await loadCorpus(root)).filter(
    (entry) => entry.reviewed && entry.expectation === 'EXTRACT' && entry.golden?.body !== undefined,
  );
  const snapshots = await loadSnapshots(root, entries.map((entry) => entry.id));

  const rows = [];
  const allLosses = new Map();

  for (const entry of entries) {
    const snapshot = snapshots.get(entry.id);
    if (snapshot === undefined) continue;

    // 엔진: 계획이 있으면 실행, 없으면 분석 — 실제 운영 경로와 같다.
    const stored = await loadPlan(root, toFingerprint(snapshot));
    const outcome = await (stored === undefined
      ? new StructuralExtractor().extract(snapshot)
      : new PlanExtractor(stored).extract(snapshot));
    const plan = stored ?? outcome.plan;
    if (plan === undefined) continue;

    const { config, losses } = projectToWebCrawlerConfig(plan, snapshot);
    // 같은 이유는 하나로 묶는다. `what`에는 신뢰도 값·다이제스트가 들어 있어 그대로 세면
    // 표본 수만큼 종류가 늘어난다.
    for (const loss of losses) {
      const previous = allLosses.get(loss.why);
      allLosses.set(loss.why, { why: loss.why, what: previous?.what ?? loss.what, count: (previous?.count ?? 0) + 1 });
    }

    const results = await crawler.process(stubPage(snapshot.html), config.collectionConfigs[0]);
    // 🔴 값 필드는 `value`가 아니라 `dataValue`다. 처음에 `value`를 읽어 전 표본이 0점으로
    // 나왔다 — 그대로 보고했으면 "기존 크롤러가 아무것도 못 뽑는다"는 거짓 결론이 됐다.
    const bodyHtml = results[0]?.find((result) => result.dataKey === 'body')?.dataValue ?? '';

    const raw = toBlocksFromHtml(String(bodyHtml));
    const golden = entry.golden.body;

    rows.push({
      id: entry.id,
      engine: scoreBlocks(outcome.values.body, golden).f1,
      crawlerRaw: scoreBlocks(raw, golden).f1,
      crawlerDenoised: scoreBlocks(denoiseBlocks(raw).kept, golden).f1,
      blocks: raw.length,
    });
  }

  const mean = (pick) => (rows.length === 0 ? 0 : rows.reduce((sum, row) => sum + pick(row), 0) / rows.length);

  console.log(`표본 ${rows.length}건 — 같은 스냅샷·같은 블록 분할기·같은 채점\n`);
  console.log(`${'표본'.padEnd(20)} ${'엔진'.padEnd(8)} ${'크롤러(원본)'.padEnd(14)} 크롤러(노이즈 제거)`);
  for (const row of rows.sort((a, b) => a.crawlerDenoised - b.crawlerDenoised)) {
    console.log(
      `${row.id.padEnd(20)} ${row.engine.toFixed(3).padEnd(8)} ${row.crawlerRaw.toFixed(3).padEnd(14)} ${row.crawlerDenoised.toFixed(3)}`,
    );
  }

  console.log(`\n본문 평균 F1`);
  console.log(`  엔진                 ${mean((row) => row.engine).toFixed(3)}`);
  console.log(`  기존 크롤러(원본)     ${mean((row) => row.crawlerRaw).toFixed(3)}`);
  console.log(`  기존 크롤러(노이즈 제거) ${mean((row) => row.crawlerDenoised).toFixed(3)}`);

  const perfect = (pick) => rows.filter((row) => pick(row) === 1).length;
  console.log(`\n완전 일치 건수 (F1 = 1.000)`);
  console.log(`  엔진                 ${perfect((row) => row.engine)}/${rows.length}  ${pct(perfect((row) => row.engine) / rows.length)}`);
  console.log(`  기존 크롤러(노이즈 제거) ${perfect((row) => row.crawlerDenoised)}/${rows.length}  ${pct(perfect((row) => row.crawlerDenoised) / rows.length)}`);

  console.log(`\n🔴 투영되지 않은 것 (${allLosses.size}종)`);
  for (const loss of [...allLosses.values()].sort((a, b) => b.count - a.count)) {
    console.log(`  ${String(loss.count).padStart(3)}건  ${loss.what}\n         ${loss.why}`);
  }
}

await main();
