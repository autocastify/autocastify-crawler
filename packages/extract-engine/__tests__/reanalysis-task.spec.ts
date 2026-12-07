/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { ReanalysisAttempt, ReanalysisTask } from '../src/queue/reanalysis-task.js';
import {
  MAX_ATTEMPTS,
  failedAttemptsSinceSuccess,
  isWorkerActionable,
  mergeTask,
  openTask,
  recordAttempt,
  workableTasks,
} from '../src/queue/reanalysis-task.js';

const NOW = new Date('2026-09-05T10:00:00Z');

const task = (over: Partial<ReanalysisTask> = {}): ReanalysisTask => ({
  ...openTask({
    entryId: 'yna',
    fingerprint: 'www.yna.co.kr/view/#@abcd',
    observationKey: 'www.yna.co.kr/view/#',
    trigger: 'LOW_CONFIDENCE',
    reason: '본문 신뢰도 0.41',
    now: NOW,
  }),
  ...over,
});

const attempt = (over: Partial<ReanalysisAttempt> = {}): ReanalysisAttempt => ({
  at: '2026-09-05T11:00:00Z',
  worker: 'claude-code',
  result: 'REJECTED',
  detail: '전수 회귀에서 나빠진 건이 있다',
  ...over,
});

describe('openTask', () => {
  it('워커가 뚫을 수 있는 트리거는 재분석 대기로 연다', () => {
    expect(task().status).toBe('PENDING');
  });

  it('OFF_TARGET은 접근 계층 문제라 곧바로 사람 대기다 — 워커에 보내면 토큰만 쓴다', () => {
    expect(task({ ...openTask({
      entryId: 'dhlottery',
      fingerprint: 'f',
      observationKey: 'o',
      trigger: 'OFF_TARGET',
      reason: '대기열로 리다이렉트됐다',
      now: NOW,
    }) }).status).toBe('HUMAN');
    expect(isWorkerActionable('OFF_TARGET')).toBe(false);
  });
});

describe('recordAttempt', () => {
  it('통과하면 해소로 넘긴다', () => {
    const after = recordAttempt(task(), attempt({ result: 'ACCEPTED', detail: '계획 채택' }));

    expect(after.status).toBe('RESOLVED');
  });

  it('상한에 닿으면 사람 대기로 넘긴다 — 토큰을 더 쓰지 않고 구조 힌트를 요청한다', () => {
    let current = task();
    for (let index = 0; index < MAX_ATTEMPTS; index += 1) {
      current = recordAttempt(current, attempt());
    }

    expect(current.status).toBe('HUMAN');
    expect(current.attempts).toHaveLength(MAX_ATTEMPTS);
  });

  it('상한 직전까지는 계속 재분석 대기다', () => {
    let current = task();
    for (let index = 0; index < MAX_ATTEMPTS - 1; index += 1) {
      current = recordAttempt(current, attempt());
    }

    expect(current.status).toBe('PENDING');
  });

  it('한 번 뚫린 뒤 다시 걸린 건은 상한을 처음부터 센다 — 과거 이력 때문에 첫 시도에서 사람에게 가면 안 된다', () => {
    let current = recordAttempt(task(), attempt({ result: 'REJECTED' }));
    current = recordAttempt(current, attempt({ result: 'REJECTED' }));
    current = recordAttempt(current, attempt({ result: 'ACCEPTED' }));
    current = recordAttempt(current, attempt({ result: 'REJECTED' }));

    expect(failedAttemptsSinceSuccess(current)).toBe(1);
    expect(current.status).toBe('PENDING');
  });
});

describe('mergeTask', () => {
  it('같은 표본이 다시 걸려도 시도 이력을 지우지 않는다 — 지우면 상한이 영원히 안 찬다', () => {
    const withHistory = recordAttempt(task(), attempt());
    const merged = mergeTask(withHistory, task({ reason: '본문 급감', updatedAt: '2026-09-06T00:00:00Z' }));

    expect(merged.attempts).toHaveLength(1);
    expect(merged.reason).toBe('본문 급감');
    expect(merged.firstSeenAt).toBe(withHistory.firstSeenAt);
  });

  it('사람 대기로 넘어간 건은 다시 워커로 돌아가지 않는다', () => {
    let current = task();
    for (let index = 0; index < MAX_ATTEMPTS; index += 1) {
      current = recordAttempt(current, attempt());
    }

    expect(mergeTask(current, task()).status).toBe('HUMAN');
  });
});

describe('workableTasks', () => {
  it('워커가 소비할 수 있는 것만 고른다', () => {
    const pending = task();
    const human = task({ status: 'HUMAN' });
    const resolved = task({ status: 'RESOLVED' });
    const offTarget = task({ trigger: 'OFF_TARGET', status: 'PENDING' });

    expect(workableTasks([pending, human, resolved, offTarget])).toEqual([pending]);
  });
});
