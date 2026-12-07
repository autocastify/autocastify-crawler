/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */

/**
 * 재분석을 일으킨 원인.
 *
 * 🔴 **열거로 제한한다.** 여기에 없는 이유로는 재분석하지 않고 계획을 그대로 쓴다 — 트리거가
 * 열려 있으면 "혹시 몰라서" 재분석이 늘어 분석 경로로 토큰이 샌다.
 */
export type ReanalysisTrigger =
  /** 자기 검증이 열화로 판정했다 */
  | 'SELF_CHECK'
  /** 계획을 만들지 못했다 — selector 생성 실패 등 */
  | 'NO_PLAN'
  /** 신뢰도가 임계에 못 미쳐 fail-closed 됐다 */
  | 'LOW_CONFIDENCE'
  /**
   * 추출은 됐는데 **계획을 저장할 수 없었다** — selector를 만들지 못한 경우다.
   *
   * 🔴 fail-closed가 아니라 값은 정확히 나온다. 그래서 눈에 띄지 않는데, **매 실행이 분석
   * 경로로 흘러 토큰이 샌다.** 계획 재사용률이 낮으면 그 자체가 결함이라는 규칙이 여기에
   * 걸린다.
   */
  | 'PLAN_NOT_STORED'
  /**
   * 자동 통과했는데 정답과 다르다 — **조용한 실패**다.
   *
   * 🔴 **코퍼스에서만 판정할 수 있는 트리거다.** 운영에는 정답이 없어 이 신호가 나오지 않는다
   * (거기서는 자기 검증이 대신한다). 계획이 붙은 건의 목표 정확도가 100%이므로 1건이라도
   * 틀리면 개선 과제가 아니라 결함이다.
   */
  | 'SCORED_WRONG'
  /** 목표 페이지가 아니다 — 대기열·차단 */
  | 'OFF_TARGET'
  /**
   * 설정 방식 크롤이 **수집 selector를 그 페이지에서 못 찾았다.**
   *
   * 🔴 **엔진 밖에서 들어오는 유일한 트리거다.** 사람이 등록한 selector가 페이지 변경으로 안
   * 맞게 된 것이고, 그 페이지에 계획이 있으면 설정 없이도 뽑을 수 있다 — *"실패는 종착점이
   * 아니라 분석으로 되돌리는 트리거"* 가 그대로 적용된다.
   *
   * ⚠️ **selector 문법 오류는 여기 오지 않는다.** 그것은 페이지가 아니라 설정 문자열이 틀린
   * 것이라 다시 분석해도 안 풀린다 — 워커가 영원히 못 푸는 건을 큐에 쌓지 않는다.
   */
  | 'SELECTOR_NOT_FOUND'
  /** 사람이 재분석을 요청했다 */
  | 'HUMAN_REQUEST';

/**
 * 큐 항목의 상태.
 *
 * `HUMAN`은 실패가 아니라 **경로 전환**이다 — 토큰을 더 써도 나아지지 않는 지점에서 사람에게
 * 넘긴다.
 *
 * 🔴 **`UNSUPPORTED`는 `HUMAN`과 다르다.** 사람 대기는 "사람이 처리하면 된다"이고, 처리 불가는
 * **사람이 보고 나서 "지금 구조로는 못 한다"고 판정한 것**이다. 둘을 한 상태로 뭉치면 사람
 * 대기 목록에 영원히 처리되지 않을 건이 쌓여 그 숫자가 거짓말을 한다.
 *
 * 🔴 **처리 불가도 큐에서 지우지 않는다.** 이력이 곧 **다중 출처 수집에서 버리는 결정의 근거
 * 자료**다 — 지우면 "왜 못 했나"가 사라져 그 판단을 다음 사람이 처음부터 다시 한다.
 */
export type ReanalysisStatus = 'PENDING' | 'HUMAN' | 'UNSUPPORTED' | 'RESOLVED';

/** 한 번의 재분석 시도가 어떻게 끝났는가. */
export type AttemptResult = 'ACCEPTED' | 'REJECTED' | 'ERROR';

/**
 * 재분석 시도 하나의 기록.
 *
 * 🔴 **거절 사유(`detail`)가 남아야 같은 실패의 반복이 보인다.** 반복이 보이지 않으면 상한에
 * 닿을 때까지 같은 시도를 되풀이하고, 사람은 무엇이 막혔는지 모른 채 넘겨받는다.
 */
export interface ReanalysisAttempt {
  readonly at: string;
  /** 누가 시도했는가. 예: `claude-code`, `structural`, `human` */
  readonly worker: string;
  readonly result: AttemptResult;
  readonly detail: string;
  /**
   * 이 시도에 든 비용.
   *
   * 🔴 **정확도와 같은 자리에 남긴다.** 정확도만 올리고 비용이 폭증하면 개선이 아니다.
   */
  readonly cost?: string;
}

/**
 * 재분석 큐 항목 하나.
 *
 * 🔴 **큐는 파일로 남아야 한다.** 실행할 때만 메모리에 있으면 워커가 소비할 대상이 없고,
 * 와이어프레임의 "재분석 3회 실패" 같은 표시도 성립하지 않는다.
 */
export interface ReanalysisTask {
  /** 코퍼스 표본 id. **스냅샷이 있어야 워커가 일할 수 있어** 이것을 1차 키로 둔다. */
  readonly entryId: string;
  /** 계획이 붙는 키. 구조 해시를 포함한다. */
  readonly fingerprint: string;
  /**
   * 감시 키. 구조 해시를 **뺀** 키다.
   *
   * 지문과 따로 남기는 이유는 사이트 개편으로 지문이 바뀌어도 같은 대상임을 알기 위함이다 —
   * 지문만 남기면 개편 전후가 서로 다른 건으로 보인다.
   */
  readonly observationKey: string;
  readonly trigger: ReanalysisTrigger;
  readonly status: ReanalysisStatus;
  /** 무엇이 막혔는지. 사람이 읽고 판단할 수 있어야 한다. */
  readonly reason: string;
  readonly attempts: readonly ReanalysisAttempt[];
  readonly firstSeenAt: string;
  readonly updatedAt: string;
}

/**
 * 이 횟수만큼 실패하면 사람에게 넘긴다.
 *
 * 🔴 **예산 장치가 아니라 무한 루프 방지 장치다.** 분석 단계 토큰은 감수하기로 했으므로 상한의
 * 목적은 비용이 아니라 **"같은 페이지를 반복 재분석 = 개선이 안 되고 있다"는 신호를 잡는 것**
 * 이다. AI를 또 부르는 것은 같은 실패를 반복할 뿐이다.
 */
export const MAX_ATTEMPTS = 3;

/**
 * 워커가 토큰을 써서 뚫을 수 있는 트리거인가.
 *
 * `OFF_TARGET`은 **접근 계층 문제**다 — 로그인·매크로·대기열은 추출 계획을 아무리 잘 만들어도
 * 달라지지 않는다. 워커에 보내면 토큰만 쓰고 같은 결론에 닿으므로 바로 사람에게 넘긴다.
 */
export function isWorkerActionable(trigger: ReanalysisTrigger): boolean {
  return trigger !== 'OFF_TARGET';
}

/**
 * 마지막 성공 이후 실패한 횟수.
 *
 * 전체 시도 수를 세지 않는 이유: 한 번 뚫린 뒤 사이트가 다시 바뀌어 재등록된 건은 **새 사고**라
 * 상한을 처음부터 센다. 전체로 세면 과거에 이미 해결된 이력 때문에 첫 시도에서 곧바로 사람
 * 대기로 넘어간다.
 */
export function failedAttemptsSinceSuccess(task: ReanalysisTask): number {
  let failed = 0;

  for (let index = task.attempts.length - 1; index >= 0; index -= 1) {
    if (task.attempts[index]!.result === 'ACCEPTED') {
      break;
    }
    failed += 1;
  }

  return failed;
}

/** 큐 항목을 새로 연다. */
export function openTask(input: {
  readonly entryId: string;
  readonly fingerprint: string;
  readonly observationKey: string;
  readonly trigger: ReanalysisTrigger;
  readonly reason: string;
  readonly now: Date;
}): ReanalysisTask {
  const at = input.now.toISOString();

  return {
    entryId: input.entryId,
    fingerprint: input.fingerprint,
    observationKey: input.observationKey,
    trigger: input.trigger,
    // 워커가 못 뚫는 것은 큐에 넣는 순간 사람 대기다. 워커를 거치게 하면 토큰만 쓴다.
    status: isWorkerActionable(input.trigger) ? 'PENDING' : 'HUMAN',
    reason: input.reason,
    attempts: [],
    firstSeenAt: at,
    updatedAt: at,
  };
}

/**
 * 이미 있는 항목에 새 관측을 반영한다.
 *
 * 🔴 **시도 이력을 지우지 않는다.** 같은 표본이 다시 걸렸을 때 이력이 사라지면 상한이 영원히
 * 차지 않아 무한 루프 방지 장치가 무력해진다. 사람 대기로 넘어간 건은 사람이 처리하기 전까지
 * 다시 워커로 돌리지 않는다.
 */
export function mergeTask(previous: ReanalysisTask, next: ReanalysisTask): ReanalysisTask {
  // 사람이 내린 판정(사람 대기·처리 불가)은 자기 검증이 다시 관측해도 뒤집지 않는다.
  const status: ReanalysisStatus =
    previous.status === 'HUMAN' || previous.status === 'UNSUPPORTED'
      ? previous.status
      : isWorkerActionable(next.trigger)
        ? 'PENDING'
        : 'HUMAN';

  return {
    ...previous,
    fingerprint: next.fingerprint,
    observationKey: next.observationKey,
    trigger: next.trigger,
    reason: next.reason,
    status,
    updatedAt: next.updatedAt,
  };
}

/**
 * 시도 결과를 기록하고 상태를 옮긴다.
 *
 * 상한에 닿으면 `HUMAN`으로 넘긴다 — **토큰을 더 쓰지 말고 사람에게 구조 힌트를 요청한다.**
 */
export function recordAttempt(task: ReanalysisTask, attempt: ReanalysisAttempt): ReanalysisTask {
  const attempts = [...task.attempts, attempt];
  const merged: ReanalysisTask = { ...task, attempts, updatedAt: attempt.at };

  if (attempt.result === 'ACCEPTED') {
    return { ...merged, status: 'RESOLVED' };
  }

  // 🔴 **실패했는데 해소 상태로 남으면 안 된다.** 이 엔진이 막으려는 "조용한 성공"이 큐에서
  // 재현되는 것이다 — 한 번 뚫린 뒤 다시 깨진 건이 해소로 표시되면 아무도 다시 보지 않는다.
  //
  // 사람이 이미 판정을 내린 건(사람 대기·처리 불가)은 워커로 돌려보내지 않는다. 그 판정을
  // 뒤집는 것은 사람이거나, 엔진이 좋아져 기준선이 정상으로 확인하는 경우뿐이다.
  if (task.status === 'HUMAN' || task.status === 'UNSUPPORTED') {
    return { ...merged, status: task.status };
  }

  return { ...merged, status: failedAttemptsSinceSuccess(merged) >= MAX_ATTEMPTS ? 'HUMAN' : 'PENDING' };
}

/**
 * 지금 구조로는 처리할 수 없다고 표시한다.
 *
 * 🔴 **큐에서 지우는 것과 다르다.** 지우면 시도 이력이 사라져 "왜 못 했나"를 다음 사람이
 * 알 수 없다 — 이 상태의 존재 이유가 그 이력을 **버리는 결정의 근거 자료**로 남기는 것이다.
 * 버리는 행위 자체는 엔진이 아니라 호출자가 한다.
 *
 * 🔴 **되돌릴 수 있어야 한다.** 엔진이 좋아져 기준선이 이 표본을 정상으로 확인하면 해소로
 * 넘어간다 — 그 순간이 "엔진이 따라잡았다"는 신호이며 놓치면 처리 불가가 영구 딱지가 된다.
 */
export function markUnsupported(task: ReanalysisTask, reason: string, at: string): ReanalysisTask {
  return {
    ...task,
    status: 'UNSUPPORTED',
    reason,
    attempts: [...task.attempts, { at, worker: 'human', result: 'REJECTED', detail: `[처리 불가] ${reason}` }],
    updatedAt: at,
  };
}

/**
 * 상한과 무관하게 사람에게 넘긴다.
 *
 * 재시도해도 결과가 같은 거절(미검수 정답, fail-closed 기대 표본)에 쓴다 — **다시 시도하게
 * 두면 상한을 채울 때까지 같은 거절을 반복하며 토큰만 쓴다.**
 */
export function escalateToHuman(task: ReanalysisTask, at: string): ReanalysisTask {
  return { ...task, status: 'HUMAN', updatedAt: at };
}

/** 워커가 소비할 수 있는 항목만 고른다. */
export function workableTasks(tasks: readonly ReanalysisTask[]): ReanalysisTask[] {
  return tasks.filter((task) => task.status === 'PENDING' && isWorkerActionable(task.trigger));
}
