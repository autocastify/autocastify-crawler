/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */

/**
 * 사람이 찍어 준 구조 힌트.
 *
 * 🔴 **계획이 아니라 제약이다.** 사람은 "본문은 이 영역", "행은 이것" 한두 칸만 찍고 제목·날짜·
 * 노이즈 제거·신뢰도는 엔진이 그대로 채운다 — 사람이 열 칸을 다 채우는 순간 이 기능이
 * 없애려던 정적 방식으로 되돌아간다.
 *
 * 🔴 **제목·날짜는 받지 않는다.** 메타데이터(og·JSON-LD)에서 나오므로 화면에서 지목할 영역이
 * 없다. 지목할 것이 있는 필드만 받는다.
 */
export interface StructureHint {
  /** 어느 표본에 대한 힌트인가. 스냅샷이 있어야 힌트를 적용해 볼 수 있다. */
  readonly entryId: string;
  /**
   * 본문 컨테이너 selector.
   *
   * 🔴 **엔진이 낸 후보 중에서 고른 값이어야 한다.** 화면이 스스로 selector를 만들면 엔진의
   * `toSelectorPath`와 두 벌이 되어, 찍은 것이 분석 때 안 잡히는 조용한 어긋남이 생긴다.
   */
  readonly body?: string;
  /** 반복 행 그룹의 부모 selector. 목록형에서만 쓴다. */
  readonly rows?: string;
  /** 왜 이렇게 찍었는지. 다음 사람이 되돌릴지 판단하는 근거다. */
  readonly note?: string;
  readonly at: string;
}

/** 힌트에 실제로 지목된 것이 있는가. 빈 힌트는 저장해도 분석을 바꾸지 않는다. */
export function hasHint(hint: StructureHint | undefined): boolean {
  return hint !== undefined && (hint.body !== undefined || hint.rows !== undefined);
}
