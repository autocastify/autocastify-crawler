/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { hasDisplay, shouldForceHeadless } from '../src/display.js';
import { isProfileLockedByLiveBrowser } from '../src/profile-lock.js';

describe('OS별 전제 — 맥·윈도우는 화면이 있고, 프로필 잠금은 OS별로 판정한다', () => {
  it('맥·윈도우는 DISPLAY가 없어도 화면이 있는 것으로 본다', () => {
    expect(hasDisplay({}, () => false, 'darwin')).toBe(true);
    expect(hasDisplay({}, () => false, 'win32')).toBe(true);
    expect(hasDisplay({}, () => false, 'linux')).toBe(false);
  });

  it('창 모드 요청은 맥·윈도우에서 headless로 내리지 않는다', () => {
    expect(shouldForceHeadless(false, {}, () => false, 'win32')).toBe(false);
    expect(shouldForceHeadless(false, {}, () => false, 'linux')).toBe(true);
  });

  it('윈도우는 lockfile이 잠겨 있을 때만 잠긴 것으로 본다(SingletonLock은 보지 않는다)', () => {
    const seen: string[] = [];
    const locked = (path: string) => (seen.push(path), true);
    expect(isProfileLockedByLiveBrowser('C:/p', () => false, 'box', 'win32', locked)).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/lockfile$/);
    expect(isProfileLockedByLiveBrowser('C:/p', () => true, 'box', 'win32', () => false)).toBe(false);
  });
});
