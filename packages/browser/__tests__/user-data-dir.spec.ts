/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-13
 */
import { isAbsolute, resolve } from 'node:path';
import { DEFAULT_USER_DATA_DIR, findWorkspaceRoot, resolveUserDataDir } from '../src/user-data-dir.js';

describe('브라우저 프로필 경로 — 크롤러와 엔진이 같은 폴더를 봐야 한다', () => {
  const root = findWorkspaceRoot();

  it('저장소 루트를 찾는다', () => {
    expect(root).toBeDefined();
    // 워크스페이스 표식이 있는 곳이다.
    expect(isAbsolute(root!)).toBe(true);
  });

  it('설정이 없으면 코드 기본 경로를 쓴다 — 예전에는 여기서 크롤러가 죽었다', () => {
    expect(resolveUserDataDir()).toBe(resolve(root!, DEFAULT_USER_DATA_DIR));
    // 빈 문자열·공백도 "설정 안 함"이다 — 빈 경로로 기동하면 원인 모를 실패가 난다.
    expect(resolveUserDataDir('')).toBe(resolve(root!, DEFAULT_USER_DATA_DIR));
    expect(resolveUserDataDir('   ')).toBe(resolve(root!, DEFAULT_USER_DATA_DIR));
  });

  it('설정이 있으면 그것을 쓴다', () => {
    expect(resolveUserDataDir('./tmp/other-profile')).toBe(resolve(root!, 'tmp/other-profile'));
  });

  it('🔴 상대 경로가 실행 위치와 무관하게 같은 절대 경로로 풀린다', () => {
    /**
     * 이 테스트가 이 파일의 존재 이유다. `cwd`가 앱 폴더인 프로세스와 저장소 루트인 프로세스가 **둘 다 `./storage/puppeteer-data`로 설정돼 있는데 서로 다른
     * 폴더를 만들고 있었다**(2026-09-13 실측: 534M과 12M). 그래서 프로필 공유가 성립하지 않았다.
     */
    const fromRoot = resolveUserDataDir('./storage/puppeteer-data', root);
    const fromApp = resolveUserDataDir('./storage/puppeteer-data', resolve(root!, 'apps/server'));

    expect(fromApp).toBe(fromRoot);
    expect(fromRoot).toBe(resolve(root!, 'storage/puppeteer-data'));
  });

  it('절대 경로는 그대로 둔다', () => {
    expect(resolveUserDataDir('/tmp/absolute-profile')).toBe('/tmp/absolute-profile');
  });

  it('🔴 확장되지 않은 `${VAR}` 리터럴은 폴더로 만들지 않고 거절한다', () => {
    /**
     * `.mcp.json`의 env 치환이 안 될 때 실제로 벌어졌던 결함이다(2026-09-15) — 리터럴
     * `${PUPPETEER_USER_DATA_DIR}`가 그대로 들어와 저장소 루트에 그 이름의 폴더가 생겼다.
     * 설정 실수이지 사용자 의도가 아니므로 조용히 폴더를 만들지 않고 거절해야 한다.
     */
    expect(() => resolveUserDataDir('${PUPPETEER_USER_DATA_DIR}')).toThrow(/PUPPETEER_USER_DATA_DIR/);
    expect(() => resolveUserDataDir('./storage/${SOMETHING}/profile')).toThrow(/\$\{SOMETHING\}/);
  });
});
