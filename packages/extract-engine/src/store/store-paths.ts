/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { join } from 'node:path';

/** 코퍼스 루트를 지정하는 환경 변수. */
export const CORPUS_DIR_ENV = 'AUTOCAST_EXTRACT_CORPUS_DIR';

/**
 * 코퍼스 루트 기본값.
 *
 * 🔴 **스냅샷은 저장소에 커밋하지 않는다** — 용량과 저작권 문제가 있다. 이 경로는
 * `.gitignore`에 있으며, 저장소에는 목록·정답·측정 결과만 둔다.
 */
export const DEFAULT_CORPUS_DIR = '.extract-corpus';

/** 코퍼스 루트를 결정한다. 환경 변수가 있으면 그것을, 없으면 기본값을 쓴다. */
export function resolveCorpusDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env[CORPUS_DIR_ENV];
  if (configured === undefined || configured.length === 0) return DEFAULT_CORPUS_DIR;

  // 🔴 `${VAR}` 리터럴이 그대로 들어오면 존재하지 않는 경로를 코퍼스 루트로 조용히 받아들여
  // 계획을 하나도 못 찾고 `NO_PLAN`으로 넘어간다 — `.mcp.json`의 env 치환이 안 됐을 때
  // 실제로 벌어질 수 있는 결함이다(2026-09-15, `PUPPETEER_USER_DATA_DIR`와 같은 패턴).
  // 설정 실수이지 사용자 의도가 아니므로 조용히 넘어가지 않고 거절한다.
  if (configured.includes('${')) {
    throw new Error(`${CORPUS_DIR_ENV}이 확장되지 않은 변수 형태입니다: ${configured}`);
  }

  return configured;
}

/** 표본 정의(정답 포함)가 있는 디렉터리 */
export function corpusEntryDir(root: string): string {
  return join(root, 'corpus');
}

/** 표본 하나의 스냅샷 디렉터리 */
export function snapshotDir(root: string, entryId: string): string {
  return join(root, 'snapshots', entryId);
}

/** 기준선 회차가 쌓이는 디렉터리 */
export function baselineDir(root: string): string {
  return join(root, 'baselines');
}

/**
 * 재분석 큐가 쌓이는 디렉터리.
 *
 * 🔴 **큐는 파일로 남는다.** 실행 중 메모리에만 있으면 분석 워커가 소비할 대상이 없고,
 * "몇 번 실패했는가"도 셀 수 없어 재분석 상한이 성립하지 않는다.
 */
export function queueDir(root: string): string {
  return join(root, 'queue');
}

/**
 * 사람이 찍어 준 구조 힌트가 쌓이는 디렉터리.
 *
 * 계획(`plans/`)과 따로 두는 이유: 계획은 지문에 붙는 **산출물**이고 힌트는 표본에 붙는
 * **입력**이다. 섞으면 "엔진이 만든 것"과 "사람이 준 것"이 구분되지 않아, 사람이 메운 것을
 * 엔진 성능으로 착각하게 된다.
 */
export function hintDir(root: string): string {
  return join(root, 'hints');
}
