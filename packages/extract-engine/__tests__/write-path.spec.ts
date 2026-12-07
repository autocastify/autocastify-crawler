/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CorpusEntry } from '../src/corpus/golden.js';
import { loadCorpus, saveCorpusEntry, setCorpusReviewed } from '../src/store/corpus-store.js';
import { markTaskUnsupported, resolveTask } from '../src/queue/queue-actions.js';
import { mergeTask, openTask, recordAttempt } from '../src/queue/reanalysis-task.js';
import { loadTask, saveTask } from '../src/store/queue-store.js';

const NOW = new Date('2026-09-05T10:00:00Z');

const entry: CorpusEntry = {
  id: 'sample',
  url: 'https://news.test/article/1',
  pageType: 'ARTICLE',
  expectation: 'EXTRACT',
  goldenSource: 'CRAWLER_REUSE',
  reviewed: false,
  golden: { title: '제목', body: [{ text: '본문 한 블록.' }] },
};

const task = (entryId: string) =>
  openTask({
    entryId,
    fingerprint: `${entryId}/#@abcd`,
    observationKey: `${entryId}/#`,
    trigger: 'LOW_CONFIDENCE',
    reason: '본문 신뢰도 미달',
    now: NOW,
  });

describe('쓰기 경로 — 화면과 CLI가 공유하는 것', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'extract-write-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  describe('setCorpusReviewed', () => {
    it('🔴 되돌릴 수 있다 — 잘못 켠 검수를 못 끄면 틀린 정답이 기준선에 영구히 박힌다', async () => {
      await saveCorpusEntry(root, entry);

      expect((await setCorpusReviewed(root, 'sample', true))?.reviewed).toBe(true);
      expect((await setCorpusReviewed(root, 'sample', false))?.reviewed).toBe(false);
      expect((await loadCorpus(root))[0]!.reviewed).toBe(false);
    });

    it('🔴 정답 내용은 건드리지 않는다 — 정답 저작은 검수 절차가 소유한다', async () => {
      await saveCorpusEntry(root, entry);
      await setCorpusReviewed(root, 'sample', true);

      const stored = (await loadCorpus(root))[0]!;
      expect(stored.golden).toEqual(entry.golden);
      expect(stored.url).toBe(entry.url);
    });

    it('없는 표본이면 undefined다 — 새 파일을 만들지 않는다', async () => {
      expect(await setCorpusReviewed(root, 'nope', true)).toBeUndefined();
      expect(await loadCorpus(root)).toEqual([]);
    });
  });

  describe('markTaskUnsupported — 처리 불가', () => {
    it('🔴 큐에서 지우지 않는다 — 이력이 버리는 결정의 근거 자료다', async () => {
      await saveTask(root, task('sample'));

      const marked = await markTaskUnsupported({ root, entryId: 'sample', reason: '무한 스크롤이라 스냅샷에 본문이 없다', now: NOW });

      expect(marked?.status).toBe('UNSUPPORTED');
      const stored = await loadTask(root, 'sample');
      expect(stored).toBeDefined();
      expect(stored?.attempts.at(-1)?.detail).toContain('[처리 불가] 무한 스크롤');
    });

    it('🔴 사람 대기와 다른 상태다 — 뭉치면 사람 대기 숫자가 거짓말을 한다', async () => {
      await saveTask(root, task('sample'));
      await markTaskUnsupported({ root, entryId: 'sample', reason: '못 한다', now: NOW });

      expect((await loadTask(root, 'sample'))?.status).not.toBe('HUMAN');
    });

    it('워커에게 되돌아가지 않는다 — 실패한 시도가 붙어도 처리 불가로 남는다', async () => {
      await saveTask(root, task('sample'));
      await markTaskUnsupported({ root, entryId: 'sample', reason: '못 한다', now: NOW });

      const after = recordAttempt((await loadTask(root, 'sample'))!, {
        at: NOW.toISOString(),
        worker: 'claude-code',
        result: 'REJECTED',
        detail: '또 실패',
      });

      expect(after.status).toBe('UNSUPPORTED');
    });

    it('자기 검증이 다시 관측해도 처리 불가를 뒤집지 않는다', async () => {
      await saveTask(root, task('sample'));
      await markTaskUnsupported({ root, entryId: 'sample', reason: '못 한다', now: NOW });
      const stored = (await loadTask(root, 'sample'))!;

      expect(mergeTask(stored, task('sample')).status).toBe('UNSUPPORTED');
    });

    it('🔴 엔진이 좋아져 기준선이 정상으로 확인하면 해소된다 — 영구 딱지가 되면 안 된다', async () => {
      await saveTask(root, task('sample'));
      await markTaskUnsupported({ root, entryId: 'sample', reason: '못 한다', now: NOW });

      const resolved = await resolveTask({
        root,
        entryId: 'sample',
        worker: 'baseline',
        detail: '기준선 재측정에서 정상으로 확인됐다',
        now: NOW,
        skipIfResolved: true,
      });

      expect(resolved?.status).toBe('RESOLVED');
    });

    it('없는 항목이면 undefined다 — 새로 만들지 않는다', async () => {
      expect(await markTaskUnsupported({ root, entryId: 'nope', reason: '못 한다', now: NOW })).toBeUndefined();
    });
  });

  describe('resolveTask', () => {
    it('🔴 시도 이력에 남는다 — 안 남기면 어디서 처리했느냐에 따라 실패 횟수가 달라진다', async () => {
      await saveTask(root, task('sample'));

      const resolved = await resolveTask({ root, entryId: 'sample', worker: 'human', detail: '사람이 처리했다', now: NOW });

      expect(resolved?.status).toBe('RESOLVED');
      expect((await loadTask(root, 'sample'))?.attempts).toHaveLength(1);
      expect((await loadTask(root, 'sample'))?.attempts[0]).toMatchObject({ worker: 'human', result: 'ACCEPTED' });
    });

    it('없는 항목이면 undefined다', async () => {
      expect(await resolveTask({ root, entryId: 'nope', worker: 'human', detail: '', now: NOW })).toBeUndefined();
    });

    it('skipIfResolved는 이미 해소된 건을 건너뛴다 — 반복 실행되는 자동 경로가 이력을 잡음으로 채우지 않는다', async () => {
      await saveTask(
        root,
        recordAttempt(task('sample'), { at: NOW.toISOString(), worker: 'baseline', result: 'ACCEPTED', detail: '정상' }),
      );

      expect(
        await resolveTask({ root, entryId: 'sample', worker: 'baseline', detail: '정상', now: NOW, skipIfResolved: true }),
      ).toBeUndefined();
      expect((await loadTask(root, 'sample'))?.attempts).toHaveLength(1);
    });

    it('사람이 부르는 경로는 건너뛰지 않는다 — 실제 사람의 행동이므로 그대로 남긴다', async () => {
      await saveTask(
        root,
        recordAttempt(task('sample'), { at: NOW.toISOString(), worker: 'baseline', result: 'ACCEPTED', detail: '정상' }),
      );

      await resolveTask({ root, entryId: 'sample', worker: 'human', detail: '사람이 처리했다', now: NOW });

      expect((await loadTask(root, 'sample'))?.attempts).toHaveLength(2);
    });
  });
});
