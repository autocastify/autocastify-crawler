/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */

/**
 * 제로폭 문자와 BOM.
 *
 * 크롤한 HTML에 흔히 섞이며 **눈에 보이지 않아 비교만 틀어놓는다.** 소스에 문자를 직접
 * 쓰지 않고 이스케이프로 두는 이유도 같다 — 보이지 않는 문자는 읽는 사람이 못 알아본다.
 */
// 문자 클래스로 묶으면 ZWNJ+ZWJ가 결합 시퀀스로 오해되므로 교대(alternation)로 쓴다.
const INVISIBLE = /\u200B|\u200C|\u200D|\uFEFF/gu;

/** 공백류 전체. `\s`가 NBSP를 포함하지만 의도를 드러내려고 명시한다. */
const WHITESPACE = /[\s\u00A0]+/gu;

/**
 * 텍스트를 비교 가능한 형태로 정규화한다.
 *
 * 정규화하지 않으면 **실제 추출 오류가 아닌 차이가 오차로 잡힌다** — 같은 문단인데 NBSP
 * 하나 때문에 false positive가 되는 식이다. 대소문자는 접지 않는다: 한국어에는 의미가
 * 없고 영문 제목에서는 의미가 있다.
 */
export function normalizeText(value: string): string {
  return value.normalize('NFC').replace(INVISIBLE, '').replace(WHITESPACE, ' ').trim();
}

/**
 * 시각 문자열을 epoch 밀리초로 파싱한다. 파싱 불가면 `null`.
 *
 * 날짜는 **표기가 아니라 값으로 비교한다** — `2026-09-01T09:12:00+09:00`과
 * `2026-09-01T00:12:00Z`는 같은 시각이므로 정답이어야 한다.
 */
export function parseInstant(value: string): number | null {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}
