/**
 * @author Seok Kyun. Choi.
 * @since 2026-11-08
 */
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserLauncher } from '../src/core/browser-port.js';
import { executePageExtraction } from '../src/web-crawler-runtime.js';

/** 띄우기 요청의 옵션만 기록하고 기동 실패로 끝나는 가짜 런처 — 프로필 선택만 본다. */
function recordingLauncher(): { launcher: BrowserLauncher; launched: Array<{ userDataDir?: string; existedAtLaunch: boolean }> } {
  const launched: Array<{ userDataDir?: string; existedAtLaunch: boolean }> = [];
  const launcher = {
    launch: async (options?: { userDataDir?: string }) => {
      launched.push({ userDataDir: options?.userDataDir, existedAtLaunch: options?.userDataDir !== undefined && existsSync(options.userDataDir) });
      throw new Error('Failed to launch the browser process');
    },
  } as unknown as BrowserLauncher;
  return { launcher, launched };
}

const run = (launcher: BrowserLauncher, userDataDir: string | undefined) =>
  executePageExtraction({ url: 'https://example.com', goal: 'g', aiClient: {} as never, launcher, ...(userDataDir === undefined ? {} : { browserOptions: { userDataDir } }) });

describe('크롤러의 브라우저 기동 — 프로필 잠금 대체', () => {
  let profile: string;
  beforeEach(() => {
    profile = mkdtempSync(join(tmpdir(), 'crawler-profile-test-'));
  });
  afterEach(() => rmSync(profile, { recursive: true, force: true }));

  it('잠금이 없으면 요청한 프로필 그대로 띄운다', async () => {
    const { launcher, launched } = recordingLauncher();
    await run(launcher, profile);
    expect(launched[0]?.userDataDir).toBe(profile);
  });

  it('살아 있는 브라우저가 프로필을 쥐고 있으면 임시 프로필로 띄우고 끝나면 지운다', async () => {
    symlinkSync(`${hostname()}-${process.pid}`, join(profile, 'SingletonLock'));
    const { launcher, launched } = recordingLauncher();
    const result = await run(launcher, profile);
    const used = launched[0]!;
    expect(used.userDataDir).not.toBe(profile);
    expect(used.existedAtLaunch).toBe(true);
    expect(existsSync(used.userDataDir!)).toBe(false);
    expect(result.status).toBe('launchFailed');
  });

  it('프로필을 정하지 않았으면 건드리지 않는다', async () => {
    const { launcher, launched } = recordingLauncher();
    await run(launcher, undefined);
    expect(launched[0]?.userDataDir).toBeUndefined();
  });
});
