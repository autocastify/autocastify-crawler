/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-15
 */
import { CORPUS_DIR_ENV, DEFAULT_CORPUS_DIR, resolveCorpusDir } from '../src/store/store-paths.js';

describe('코퍼스 루트 경로', () => {
  it('환경 변수가 없으면 기본값을 쓴다', () => {
    expect(resolveCorpusDir({})).toBe(DEFAULT_CORPUS_DIR);
    expect(resolveCorpusDir({ [CORPUS_DIR_ENV]: '' })).toBe(DEFAULT_CORPUS_DIR);
  });

  it('환경 변수가 있으면 그것을 쓴다', () => {
    expect(resolveCorpusDir({ [CORPUS_DIR_ENV]: '../../.extract-corpus' })).toBe('../../.extract-corpus');
  });

  it('🔴 확장되지 않은 `${VAR}` 리터럴은 조용히 받아들이지 않고 거절한다', () => {
    /**
     * `.mcp.json`의 env 치환이 안 될 때 실제로 벌어질 수 있는 결함이다(2026-09-15) — 리터럴이
     * 그대로 코퍼스 루트가 되면 존재하지 않는 경로라 계획을 하나도 못 찾고 `NO_PLAN`으로 조용히
     * 넘어간다. `@autocast/browser`의 `resolveUserDataDir()`와 같은 패턴의 방어다.
     */
    expect(() => resolveCorpusDir({ [CORPUS_DIR_ENV]: '${AUTOCAST_EXTRACT_CORPUS_DIR}' })).toThrow(
      /AUTOCAST_EXTRACT_CORPUS_DIR/,
    );
  });
});
