/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Chrome 경로를 직접 주는 환경 변수 — 이 저장소 전용 이름이다. `PUPPETEER_EXECUTABLE_PATH`(puppeteer 표준)도 받는다. */
export const CHROME_PATH_ENV = 'CRAWLER_CHROME_PATH';

/** Chrome을 못 찾았을 때의 오류 — 호출부가 `hint`로 사람에게 되돌려준다. */
export class ChromeNotFoundError extends Error {
  readonly hint = `Chrome 경로를 ${CHROME_PATH_ENV} 환경 변수나 설정의 browserOptions.executablePath로 준다(또는 \`npx puppeteer browsers install chrome\`)`;

  constructor(readonly tried: string[]) {
    super(`Chrome을 찾지 못했다 — 시도한 곳: ${tried.join(', ') || '(없음)'}`);
    this.name = 'ChromeNotFoundError';
  }
}

/** OS 표준 설치 경로 후보. OS 전제를 박지 않고 `platform`·`env`로 고른다. */
export function standardChromePaths(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      ...(env.HOME ? [join(env.HOME, 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome')] : []),
    ];
  }
  if (platform === 'win32') {
    return [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]
      .filter((base): base is string => !!base)
      .map((base) => join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/opt/google/chrome/chrome'];
}

export interface ResolveChromeInput {
  /** 설정의 `executablePath` — 가장 우선한다. */
  executablePath?: string | undefined;
  env?: NodeJS.ProcessEnv;
  /** puppeteer가 받아 둔 Chrome 경로(없으면 빈 값). */
  bundledPath?: string | undefined;
  platform?: NodeJS.Platform;
  exists?: (path: string) => boolean;
}

/**
 * Chrome 실행 파일을 찾는다. 순서: 설정 executablePath > 환경 변수 > puppeteer가 받은 Chrome > OS 표준 설치 경로.
 * 🔴 설정·환경 변수로 **직접 준 경로가 없으면** 다른 후보로 넘어가지 않고 실패한다 — 준 값이 틀렸는데 조용히 다른 Chrome을 띄우면 원인을 못 찾는다.
 */
export function resolveChromePath(input: ResolveChromeInput = {}): string {
  const env = input.env ?? process.env;
  const exists = input.exists ?? existsSync;
  const given = input.executablePath || env[CHROME_PATH_ENV] || env.PUPPETEER_EXECUTABLE_PATH;
  if (given) {
    if (!exists(given)) throw new ChromeNotFoundError([`${given} (직접 준 경로 — 파일이 없다)`]);
    return given;
  }
  const candidates = [...(input.bundledPath ? [input.bundledPath] : []), ...standardChromePaths(input.platform, env)];
  const found = candidates.find((candidate) => exists(candidate));
  if (found === undefined) throw new ChromeNotFoundError(candidates);
  return found;
}
