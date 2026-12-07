/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CorpusEntry } from '../src/corpus/golden.js';
import type { FieldPlan } from '../src/engine/extraction-plan.js';
import { toFingerprint } from '../src/engine/fingerprint.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';
import { readCandidateFields, runPlanGate } from '../src/harness/plan-gate.js';

const NOW = () => new Date('2026-09-05T10:00:00Z');

/** 문단 12개, 약 1,000자. 본문 후보 조건(300자 이상)을 넉넉히 넘긴다. */
const paragraphs = (seed: string): string[] =>
  Array.from({ length: 12 }, (_, index) => `${seed} 문단 ${index}. 이 문장은 본문 판정에 쓰이는 충분한 길이의 서술이다.`);

/** 두 표본의 DOM 골격을 같게 둔다 — 그래야 지문이 같아 한 계획이 둘 다에 붙는다. */
const html = (seed: string, promo: string): string => `<html><head>
<meta property="og:title" content="${seed} 제목">
<meta property="article:published_time" content="2026-09-01T09:00:00Z">
</head><body><div class="wrap"><div class="main">
<div class="article">${paragraphs(seed).map((text) => `<p>${text}</p>`).join('')}</div>
<div class="promo">${promo}</div>
</div></div></body></html>`;

const snapshot = (id: string, path: string, body: string): PageSnapshot => ({
  id,
  requestedUrl: `https://news.test${path}`,
  finalUrl: `https://news.test${path}`,
  statusCode: 200,
  redirectChain: [],
  html: body,
  capturedAt: '2026-09-05T00:00:00Z',
});

const entry = (id: string, seed: string): CorpusEntry => ({
  id,
  url: `https://news.test/article/${id}`,
  pageType: 'ARTICLE',
  expectation: 'EXTRACT',
  goldenSource: 'MANUAL',
  reviewed: true,
  golden: {
    title: `${seed} 제목`,
    publishedAt: '2026-09-01T09:00:00Z',
    body: paragraphs(seed).map((text) => ({ text })),
  },
});

/** 본문을 `.main`으로 잡는 후보. `.promo`가 비어 있는 표본에서는 정답과 같다. */
const candidateFields = (): FieldPlan[] => [
  {
    fieldType: 'TITLE',
    key: 'title',
    chosen: { strategy: 'STRUCTURAL_HEURISTIC', confidence: 0.95, rationale: '메타데이터', instruction: { source: 'metadata' } },
    alternatives: [],
    runtimeAi: false,
  },
  {
    fieldType: 'DATE',
    key: 'publishedAt',
    chosen: { strategy: 'STRUCTURAL_HEURISTIC', confidence: 0.95, rationale: '메타데이터', instruction: { source: 'metadata' } },
    alternatives: [],
    runtimeAi: false,
  },
  {
    fieldType: 'BODY',
    key: 'body',
    chosen: { strategy: 'SELECTOR', confidence: 0.9, rationale: '텍스트 밀도 최상', instruction: { selector: 'div.main' } },
    alternatives: [],
    runtimeAi: false,
  },
];

describe('readCandidateFields', () => {
  it('근거 없는 후보는 거절한다 — 신뢰도 숫자만으로는 사람이 대안을 고를 수 없다', () => {
    const fields = candidateFields().map((field, index) =>
      index === 2 ? { ...field, chosen: { ...field.chosen, rationale: '  ' } } : field,
    );

    expect(readCandidateFields({ fields })).toContain('rationale');
  });

  it('실행 경로 AI를 요구하는 후보는 거절한다 — 실행 토큰 0이 계약이다', () => {
    const fields = candidateFields().map((field) => ({ ...field, runtimeAi: true }));

    expect(readCandidateFields({ fields })).toContain('runtimeAi');
  });

  it('필드 배열만 넘겨도 읽는다 — 워커가 제안하는 것은 필드뿐이다', () => {
    expect(readCandidateFields(candidateFields())).toHaveLength(3);
  });
});

describe('runPlanGate', () => {
  let root: string;
  const good = entry('a', '가나');
  const other = entry('b', '다라');
  const goodSnapshot = snapshot('a', '/article/1', html('가나', ''));
  // 같은 골격인데 `.promo`에만 본문이 아닌 문단이 있다. `.main`을 잡으면 이 표본이 깨진다.
  const otherSnapshot = snapshot('b', '/article/2', html('다라', '<p>이 문단은 광고성 안내이며 본문이 아니다.</p>'));

  const snapshots = new Map([
    ['a', goodSnapshot],
    ['b', otherSnapshot],
  ]);

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'extract-gate-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('두 표본의 지문이 같다 — 이 전제가 깨지면 아래 회귀 시험이 의미를 잃는다', () => {
    expect(toFingerprint(goodSnapshot)).toBe(toFingerprint(otherSnapshot));
  });

  it('자기 표본만 보면 완벽한 계획이라도 다른 표본을 깨뜨리면 거절한다', async () => {
    const result = await runPlanGate({
      root,
      entry: good,
      snapshot: goodSnapshot,
      entries: [good, other],
      snapshots,
      candidate: { fields: candidateFields() },
      worker: 'test',
      now: NOW,
    });

    expect(result.accepted).toBe(false);
    expect(result.step).toBe('전수 회귀');
    expect(result.regressed).toEqual(['b']);
  });

  it('혼자 있는 표본이면 같은 계획이 통과한다 — 거절 사유가 회귀였음을 확인한다', async () => {
    const result = await runPlanGate({
      root,
      entry: good,
      snapshot: goodSnapshot,
      entries: [good],
      snapshots: new Map([['a', goodSnapshot]]),
      candidate: { fields: candidateFields() },
      worker: 'test',
      now: NOW,
    });

    expect(result.accepted).toBe(true);
    // 🔴 id·지문·다이제스트는 후보가 아니라 관문이 찍는다.
    expect(result.plan?.fingerprint).toBe(toFingerprint(goodSnapshot));
    expect(result.plan?.digest).toMatch(/^sha256:/u);
    expect(result.plan?.createdBy).toBe('test');
  });

  it('미검수 표본은 재시도해도 소용없으므로 사람에게 넘긴다', async () => {
    const result = await runPlanGate({
      root,
      entry: { ...good, reviewed: false },
      snapshot: goodSnapshot,
      entries: [{ ...good, reviewed: false }],
      snapshots: new Map([['a', goodSnapshot]]),
      candidate: { fields: candidateFields() },
      worker: 'test',
      now: NOW,
    });

    expect(result.accepted).toBe(false);
    expect(result.rejection).toBe('NEEDS_HUMAN');
  });
});
