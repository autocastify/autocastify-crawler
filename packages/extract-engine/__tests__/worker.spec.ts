/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { CorpusEntry } from '../src/corpus/golden.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';
import { MAX_ATTEMPTS, openTask, recordAttempt } from '../src/queue/reanalysis-task.js';
import { loadTask, saveTask } from '../src/store/queue-store.js';
import { writeFile } from 'node:fs/promises';
import type { SessionDriver, SessionPhase } from '../src/worker/session-driver.js';
import { buildBriefing } from '../src/worker/briefing.js';
import { runWorkerCommand } from '../src/cli/worker-commands.js';

class Capture extends Writable {
  text = '';

  override _write(chunk: Buffer, _encoding: string, callback: () => void): void {
    this.text += chunk.toString();
    callback();
  }
}

const NOW = () => new Date('2026-09-05T10:00:00Z');

/** 목표 상태 판정이 요구하는 최소 분량(400자)을 넘긴다 — 그 아래면 껍데기로 보고 fail-closed 한다. */
const BODY_PARAGRAPHS = Array.from(
  { length: 16 },
  (_, index) => `본문 ${index}번째 문단이다. 목표 상태 판정을 통과할 만큼 충분히 긴 서술을 담는다.`,
);

const snapshot: PageSnapshot = {
  id: 'sample',
  requestedUrl: 'https://news.test/article/1',
  finalUrl: 'https://news.test/article/1',
  statusCode: 200,
  redirectChain: [],
  html: `<html><head><meta property="og:title" content="제목"></head><body>
<div class="main">${BODY_PARAGRAPHS.map((text) => `<p>${text}</p>`).join('')}</div>
<div class="junk"><p>이것은 본문이 아닌 안내 문구이며 정답에 들어가지 않는다.</p></div>
</body></html>`,
  capturedAt: '2026-09-05T00:00:00Z',
};

/** 관문을 통과하는 후보와 통과하지 못하는 후보. */
const candidate = (selector: string): unknown => ({
  fields: [
    {
      fieldType: 'TITLE',
      key: 'title',
      chosen: { strategy: 'STRUCTURAL_HEURISTIC', confidence: 0.95, rationale: '메타데이터', instruction: { source: 'metadata' } },
      alternatives: [],
      runtimeAi: false,
    },
    {
      fieldType: 'BODY',
      key: 'body',
      chosen: { strategy: 'SELECTOR', confidence: 0.9, rationale: '텍스트 밀도가 높다', instruction: { selector } },
      alternatives: [],
      runtimeAi: false,
    },
  ],
});

const entry: CorpusEntry = {
  id: 'sample',
  url: 'https://news.test/article/1',
  pageType: 'ARTICLE',
  expectation: 'EXTRACT',
  goldenSource: 'MANUAL',
  reviewed: true,
  golden: { title: '제목', body: BODY_PARAGRAPHS.map((text) => ({ text })) },
};

const task = () =>
  openTask({
    entryId: 'sample',
    fingerprint: 'news.test/article/#@abcd',
    observationKey: 'news.test/article/#',
    trigger: 'PLAN_NOT_STORED',
    reason: '계획을 저장하지 못했다',
    now: NOW(),
  });

describe('buildBriefing', () => {
  it('정답 블록 목록을 담지 않는다 — 무엇이 정답으로 채택됐는지 알면 채점이 무의미해진다', () => {
    const briefing = buildBriefing({ task: task(), entry, snapshot });

    // 구조 요약은 컨테이너를 알아볼 만큼의 미리보기만 보여준다. 본문 전문은 스냅샷에 있고
    // 워커가 읽을 수 있지만, **어느 블록이 정답으로 채택됐는지**는 알려주지 않는다.
    expect(briefing).not.toContain(BODY_PARAGRAPHS[BODY_PARAGRAPHS.length - 1]!);
    expect(briefing).toContain('정답을 찾아 읽지 않는다');
  });

  it('구조 요약을 담는다 — 원본 HTML을 훑게 두면 예산을 거기에 다 쓴다', () => {
    const briefing = buildBriefing({ task: task(), entry, snapshot });

    expect(briefing).toContain('페이지 구조 요약');
    expect(briefing).toContain('div.main');
    expect(briefing).toContain('링크비율');
  });

  it('엔진 코드 수정을 금지한다 — 엔진을 코퍼스에 맞추는 것이 과적합이다', () => {
    expect(buildBriefing({ task: task(), entry, snapshot })).toContain('엔진 코드를 고치지 않는다');
  });

  it('노이즈 제거 후 DOM에서 selector가 평가된다는 것을 알린다 — 모르면 위치 selector가 조용히 어긋난다', () => {
    const briefing = buildBriefing({ task: task(), entry, snapshot });

    expect(briefing).toContain('노이즈를 걷어낸 뒤의 DOM');
    expect(briefing).toContain('nav');
  });

  it('시도 이력을 그대로 보여준다 — 같은 실패를 반복하지 않게 한다', () => {
    const withHistory = recordAttempt(task(), {
      at: '2026-09-05T11:00:00Z',
      worker: 'claude-code',
      result: 'REJECTED',
      detail: '본문 selector가 관련기사를 삼켰다',
    });

    expect(buildBriefing({ task: withHistory, entry, snapshot })).toContain('본문 selector가 관련기사를 삼켰다');
  });
});

describe('runWorkerCommand', () => {
  let root: string;
  let stdout: Capture;

  /**
   * 세션을 흉내 낸다.
   *
   * `turns[n]`은 n번째 턴에 에이전트가 남기는 후보다. `undefined`면 아무것도 쓰지 않은 것이다.
   */
  const stubDriver = (
    turns: readonly (unknown | undefined)[],
    phase: SessionPhase = 'TURN_DONE',
  ): SessionDriver & { created: number; inputs: string[] } => {
    let round = 0;
    let workdir = '';
    const state = { created: 0, inputs: [] as string[] };

    return {
      ...state,
      async create(input) {
        workdir = input.workdir;
        state.created += 1;
        this.created = state.created;
      },
      async phase() {
        const next = turns[round];
        round += 1;
        if (next !== undefined) {
          await writeFile(join(workdir, 'candidate.json'), JSON.stringify(next), 'utf-8');
        }
        return { phase, sessionId: 'stub-session' };
      },
      async input(_label, text) {
        state.inputs.push(text);
        this.inputs = state.inputs;
      },
      async terminate() {
        // 아무것도 하지 않는다.
      },
      async cost() {
        return '$0.42';
      },
    } as SessionDriver & { created: number; inputs: string[] };
  };

  const context = (driver?: SessionDriver) => ({
    root,
    entries: [entry],
    snapshots: new Map([['sample', snapshot]]),
    now: NOW,
    sleep: async (): Promise<void> => undefined,
    ...(driver === undefined ? {} : { driver }),
  });

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'extract-worker-'));
    stdout = new Capture();
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('큐가 비어 있으면 세션을 띄우지 않는다 — 토큰은 소비할 대상이 있을 때만 쓴다', async () => {
    const driver = stubDriver([]);
    await runWorkerCommand('run', [], context(driver), stdout);

    expect(driver.created).toBe(0);
    expect(stdout.text).toContain('소비할 재분석 큐 항목이 없다');
  });

  it('--dry-run은 작업 공간만 만들고 세션을 띄우지 않는다', async () => {
    await saveTask(root, task());
    const driver = stubDriver([]);

    await runWorkerCommand('run', ['--dry-run'], context(driver), stdout);

    expect(driver.created).toBe(0);
    const briefing = await readFile(join(root, 'workspace', 'sample', 'BRIEFING.md'), 'utf-8');
    expect(briefing).toContain('PLAN_NOT_STORED');
    // 🔴 코퍼스 정답이 아니라 스냅샷 사본만 준다.
    await expect(readFile(join(root, 'workspace', 'sample', 'snapshot.html'), 'utf-8')).resolves.toContain('div class="main"');
  });

  it('작업 공간에 코퍼스 경로를 남기지 않는다 — 정답을 보고 계획을 짜면 채점이 무의미해진다', async () => {
    await saveTask(root, task());

    await runWorkerCommand('run', ['--dry-run'], context(stubDriver([])), stdout);

    const briefing = await readFile(join(root, 'workspace', 'sample', 'BRIEFING.md'), 'utf-8');
    expect(briefing).not.toContain(root);
  });

  it('사람 대기 건은 소비하지 않는다 — 토큰을 더 써도 나아지지 않는 지점이다', async () => {
    let current = task();
    for (let index = 0; index < MAX_ATTEMPTS; index += 1) {
      current = recordAttempt(current, { at: '2026-09-05T11:00:00Z', worker: 'claude-code', result: 'REJECTED', detail: '같은 실패' });
    }
    await saveTask(root, current);

    const driver = stubDriver([]);
    await runWorkerCommand('run', [], context(driver), stdout);

    expect(driver.created).toBe(0);
    expect(stdout.text).toContain('소비할 재분석 큐 항목이 없다');
  });

  it('후보를 하나도 쓰지 않은 세션도 시도로 기록한다 — 안 남기면 상한이 안 차 영원히 다시 부른다', async () => {
    await saveTask(root, task());

    await runWorkerCommand('run', [], context(stubDriver([])), stdout);

    const after = await loadTask(root, 'sample');
    expect(after?.attempts).toHaveLength(1);
    expect(after?.attempts[0]?.result).toBe('ERROR');
    expect(after?.attempts[0]?.cost).toBe('$0.42');
  });

  it('후보가 관문을 통과하면 계획이 저장되고 큐가 해소된다', async () => {
    await saveTask(root, task());

    await runWorkerCommand('run', [], context(stubDriver([candidate('div.main')])), stdout);

    const after = await loadTask(root, 'sample');
    expect(after?.status).toBe('RESOLVED');
    expect(after?.attempts[0]?.result).toBe('ACCEPTED');
    expect(stdout.text).toContain('채택 1건');
  });

  it('거절되면 심사 결과를 파일로 돌려주고 다시 시키며, 고쳐 오면 채택한다', async () => {
    await saveTask(root, task());
    const driver = stubDriver([candidate('div.junk'), candidate('div.main')]);

    await runWorkerCommand('run', [], context(driver), stdout);

    const verdict = await readFile(join(root, 'workspace', 'sample', 'VERDICT.md'), 'utf-8');
    expect(verdict).toContain('거절');
    expect(driver.inputs).toHaveLength(1);
    expect((await loadTask(root, 'sample'))?.status).toBe('RESOLVED');
  });

  it('권한 다이얼로그에 걸리면 그 사실을 남기고 끝낸다 — 워커는 권한 확인에 답할 수 없다', async () => {
    await saveTask(root, task());

    await runWorkerCommand('run', [], context(stubDriver([], 'BLOCKED')), stdout);

    expect(stdout.text).toContain('권한 다이얼로그에서 막혔다');
    expect((await loadTask(root, 'sample'))?.attempts[0]?.result).toBe('ERROR');
  });
});
