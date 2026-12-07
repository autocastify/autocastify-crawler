/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_ATTEMPTS, openTask, recordAttempt } from '../src/queue/reanalysis-task.js';
import { enqueueTask, loadQueue, loadTask, removeTask, saveTask } from '../src/store/queue-store.js';

const NOW = new Date('2026-09-05T10:00:00Z');

const task = (entryId: string) =>
  openTask({
    entryId,
    fingerprint: `${entryId}/#@abcd`,
    observationKey: `${entryId}/#`,
    trigger: 'NO_PLAN',
    reason: '계획 생성 실패',
    now: NOW,
  });

describe('queue-store', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'extract-queue-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('큐 디렉터리가 없으면 빈 배열이다 — 처음 도는 저장소에서 예외를 던지지 않는다', async () => {
    expect(await loadQueue(root)).toEqual([]);
  });

  it('저장한 항목을 그대로 읽는다', async () => {
    await saveTask(root, task('yna'));

    expect((await loadTask(root, 'yna'))?.trigger).toBe('NO_PLAN');
  });

  it('🔴 다시 넣어도 시도 이력을 덮어쓰지 않는다 — 덮어쓰면 상한이 영원히 안 차 무한 루프가 된다', async () => {
    const withHistory = recordAttempt(task('yna'), {
      at: '2026-09-05T11:00:00Z',
      worker: 'claude-code',
      result: 'REJECTED',
      detail: '전수 회귀에서 나빠진 건이 있다',
    });
    await saveTask(root, withHistory);

    const merged = await enqueueTask(root, task('yna'));

    expect(merged.attempts).toHaveLength(1);
    expect((await loadTask(root, 'yna'))?.attempts).toHaveLength(1);
  });

  it('상한에 닿아 사람 대기가 된 건은 다시 넣어도 재분석 대기로 돌아오지 않는다', async () => {
    let current = task('yna');
    for (let index = 0; index < MAX_ATTEMPTS; index += 1) {
      current = recordAttempt(current, {
        at: '2026-09-05T11:00:00Z',
        worker: 'claude-code',
        result: 'REJECTED',
        detail: '같은 실패',
      });
    }
    await saveTask(root, current);

    expect((await enqueueTask(root, task('yna'))).status).toBe('HUMAN');
  });

  it('지우면 목록에서 빠지고, 없는 것을 지우면 false다', async () => {
    await saveTask(root, task('yna'));

    expect(await removeTask(root, 'yna')).toBe(true);
    expect(await loadQueue(root)).toEqual([]);
    expect(await removeTask(root, 'yna')).toBe(false);
  });
});
