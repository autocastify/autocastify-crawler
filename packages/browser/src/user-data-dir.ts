/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-13
 */
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

/**
 * 설정이 없을 때 쓰는 브라우저 프로필 경로. **저장소 루트 기준 상대 경로**다.
 *
 * 🔴 **기본값이 코드에 없어서 크롤러가 죽고 있었다** — `PUPPETEER_USER_DATA_DIR`이 비면
 * `BrowserService`가 예외를 던졌고, 기본값은 추적되는 `.env`와 예시 yaml에만 있었다.
 * 설정에 있으면 그것을 쓰고 없으면 이 값을 쓴다.
 */
export const DEFAULT_USER_DATA_DIR = 'storage/puppeteer-data';

/** 저장소 루트를 찾을 때 보는 표식. pnpm 워크스페이스 루트가 곧 저장소 루트다. */
const ROOT_MARKERS = ['pnpm-workspace.yaml', 'pnpm-lock.yaml'] as const;

/**
 * 저장소(워크스페이스) 루트를 찾는다. 못 찾으면 `undefined`.
 *
 * 🔴 **시작점에서 `위로 올라가며` 찾는 것이 요점이다.** 경로를 `cwd` **기준으로 푸는 것**과는
 * 다르다 — 저장소 안 어디서 실행해도 **같은 루트**에 닿는다. 프로세스마다 `cwd`가 달라도 저장소
 * 안이면 같은 곳을 가리킨다.
 *
 * ⚠️ **저장소 밖에서 실행하면 못 찾는다.** 그때는 호출자가 절대 경로를 설정하면 된다.
 */
export function findWorkspaceRoot(startDir?: string): string | undefined {
  let current = startDir ?? process.cwd();

  // 루트(`/`)에 닿으면 `dirname`이 자기 자신을 돌려주므로 그것으로 멈춘다.
  for (;;) {
    if (ROOT_MARKERS.some((marker) => existsSync(resolve(current, marker)))) return current;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/**
 * 브라우저 프로필 경로를 **절대 경로**로 정한다.
 *
 * 🔴 **같은 문자열이 실행 위치에 따라 다른 폴더가 되는 것을 막는 것이 이 함수의 존재 이유다.**
 * 크롤러 API와 추출 엔진이 둘 다 `./storage/puppeteer-data`로 설정돼 있는데도 서로 다른 폴더를
 * 만들고 있었다 — `cwd`가 달라 서로 다른 폴더가 됐다. 그래서 **프로필 공유가 성립하지 않았다**(2026-09-13 실측: 534M과 12M 두 폴더).
 *
 * 순서는 **설정 → 코드 기본값**이고, 상대 경로는 저장소 루트 기준으로 푼다.
 *
 * ⚠️ 루트를 못 찾으면(저장소 밖에 설치된 경우) `cwd` 기준으로 되돌아간다 — 그때는 공유가
 * 성립하지 않지만, 경로를 지어내는 것보다 낫고 절대 경로를 설정하면 피할 수 있다.
 */
export function resolveUserDataDir(configured?: string, startDir?: string): string {
  // 빈 문자열·공백은 "설정 안 함"으로 본다 — 빈 경로로 기동하면 원인 모를 실패가 난다.
  const value = configured?.trim();
  const target = value === undefined || value === '' ? DEFAULT_USER_DATA_DIR : value;

  // 🔴 `${VAR}` 리터럴이 그대로 들어오면 조용히 그 이름의 폴더를 만들어 버린다 — `.mcp.json`의
  // env 치환이 안 됐을 때 실제로 벌어졌던 결함이다(2026-09-15). 설정 실수이지 사용자 의도가
  // 아니므로 폴더를 만들지 않고 무엇이 안 풀렸는지 이름 그대로 오류에 담아 거절한다.
  if (target.includes('${')) {
    throw new Error(`PUPPETEER_USER_DATA_DIR이 확장되지 않은 변수 형태입니다: ${target}`);
  }

  if (isAbsolute(target)) return target;

  const root = findWorkspaceRoot(startDir);
  return resolve(root ?? process.cwd(), target);
}
