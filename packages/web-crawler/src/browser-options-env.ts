/**
 * @author Seok Kyun. Choi.
 * @since 2026-08-31
 */
import { toBoolean } from '@autocast/crawler-kit';
import type { BrowserOptions } from './types/web-crawler.type.js';

/**
 * `PUPPETEER_*` 환경변수(HTTP 앱의 `BrowserService`와 같은 이름)를 읽어 브라우저 기본 옵션을 만든다.
 * 값이 없는 키는 결과 객체에 포함하지 않는다 — 호출부가 더 우선순위 높은 값으로 덮어쓸 수 있게 한다.
 */
export function resolveEnvBrowserOptions(env: NodeJS.ProcessEnv = process.env): BrowserOptions {
  const options: BrowserOptions = {};
  if (env.PUPPETEER_HEADLESS !== undefined) options.headless = toBoolean(env.PUPPETEER_HEADLESS, true);
  if (env.PUPPETEER_USER_DATA_DIR) options.userDataDir = env.PUPPETEER_USER_DATA_DIR;
  if (env.PUPPETEER_USE_STEALTH !== undefined) options.useStealth = toBoolean(env.PUPPETEER_USE_STEALTH, false);
  if (env.PUPPETEER_EXECUTABLE_PATH) options.executablePath = env.PUPPETEER_EXECUTABLE_PATH;
  return options;
}
