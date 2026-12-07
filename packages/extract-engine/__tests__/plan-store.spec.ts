/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { buildPlan } from '../src/engine/extraction-plan.js';
import type { FieldPlan } from '../src/engine/extraction-plan.js';
import { toFingerprint, toStructureTokens } from '../src/engine/fingerprint.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';
import { MIN_APPROXIMATE_TOKENS, findPlan, savePlan } from '../src/store/plan-store.js';

/**
 * 골격 토큰 `count`개를 만드는 문서. 골격이 되려면 각 class가 두 번 나와야 한다.
 *
 * ⚠️ **사람이 쓸 법한 이름을 쓴다.** `part-xxxx` 같은 이름은 모음이 없어 생성된 이름으로
 * 걸러지므로 픽스처가 조용히 비어 버린다(실제로 이 테스트를 쓰다 겪었다).
 */
const WORDS = [
  'header', 'footer', 'sidebar', 'content', 'article', 'summary', 'toolbar', 'caption',
  'gallery', 'listing', 'preview', 'wrapper', 'section', 'heading', 'metadata', 'navigate',
  'related', 'comment', 'profile', 'ranking', 'legend', 'notice', 'banner-free', 'tabbar',
];

function page(count: number, extra = ''): string {
  const blocks = WORDS.slice(0, count)
    .map((word) => `<div class="board-${word}"></div>`)
    .join('');
  return `<html><body>${blocks}${blocks}${extra}</body></html>`;
}

function snapshotOf(html: string, url = 'https://news.test/list'): PageSnapshot {
  return {
    id: 'entry',
    requestedUrl: url,
    finalUrl: url,
    statusCode: 200,
    redirectChain: [],
    html,
    capturedAt: new Date().toISOString(),
  };
}

const field: FieldPlan = {
  fieldType: 'ROW',
  key: 'rows',
  chosen: { strategy: 'SELECTOR', confidence: 0.9, rationale: '시험용', instruction: { selector: 'tr' } },
  alternatives: [],
  runtimeAi: false,
};

function planFor(snapshot: PageSnapshot) {
  return buildPlan({
    fingerprint: toFingerprint(snapshot),
    fields: [field],
    createdBy: 'test',
    now: new Date(),
    structureTokens: toStructureTokens(snapshot.html),
  });
}

describe('findPlan — 정확 일치가 빗나가도 골격이 남아 있으면 되찾는다', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'plan-store-'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('지문이 같으면 정확 일치로 찾는다', async () => {
    const dir = join(root, 'exact');
    const snapshot = snapshotOf(page(20));
    await savePlan(dir, planFor(snapshot));

    await expect(findPlan(dir, snapshot)).resolves.toMatchObject({ fingerprint: snapshot ? toFingerprint(snapshot) : '' });
  });

  it('🔴 페이지가 커져 지문이 달라져도 계획을 되찾는다 — 크롤러는 오토스크롤 뒤의 DOM을 넘긴다', async () => {
    const dir = join(root, 'grown');
    const stored = snapshotOf(page(20));
    await savePlan(dir, planFor(stored));

    // 오토스크롤로 지연 로딩된 블록이 붙은 상태. 계획의 골격은 그대로 있다.
    const grown = snapshotOf(page(20, '<div class="lazy-a"></div><div class="lazy-a"></div><div class="lazy-b"></div><div class="lazy-b"></div>'));

    expect(toFingerprint(grown)).not.toBe(toFingerprint(stored));
    await expect(findPlan(dir, grown)).resolves.toMatchObject({ fingerprint: toFingerprint(stored) });
  });

  it('🔴 골격이 무너지면 붙이지 않는다 — 사이트 개편에 옛 계획이 붙으면 조용히 틀린 값이 나간다', async () => {
    const dir = join(root, 'redesigned');
    await savePlan(dir, planFor(snapshotOf(page(20))));

    await expect(findPlan(dir, snapshotOf(page(20).replace(/board-/gu, 'panel-')))).resolves.toBeUndefined();
  });

  it('🔴 경로 템플릿이 다르면 아무리 비슷해도 붙이지 않는다', async () => {
    const dir = join(root, 'other-path');
    await savePlan(dir, planFor(snapshotOf(page(20), 'https://news.test/list')));

    await expect(findPlan(dir, snapshotOf(page(20), 'https://news.test/article'))).resolves.toBeUndefined();
  });

  it(`🔴 골격이 ${MIN_APPROXIMATE_TOKENS}개 미만인 계획은 근사 조회에 쓰지 않는다 — 아무 페이지에나 들어맞는다`, async () => {
    const dir = join(root, 'thin');
    await savePlan(dir, planFor(snapshotOf(page(3))));

    // 얇은 계획의 골격은 큰 페이지에 통째로 들어 있지만(포함도 1.000) 근거가 없다.
    await expect(findPlan(dir, snapshotOf(page(3, '<div class="more"></div><div class="more"></div>')))).resolves.toBeUndefined();
  });
});
