/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isProfileLockedByLiveBrowser, readProfileLockOwner } from '../src/profile-lock.js';

describe('프로필 잠금 — 살아 있는 다른 Chrome이 쥔 프로필로 띄우면 20초 막힌다', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'profile-lock-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('잠금이 없으면 주인도 없고 잠긴 것도 아니다', () => {
    expect(readProfileLockOwner(dir)).toBeUndefined();
    expect(isProfileLockedByLiveBrowser(dir)).toBe(false);
  });

  it('SingletonLock 링크에서 호스트와 pid를 읽는다', () => {
    symlinkSync('win11-home-4242', join(dir, 'SingletonLock'));
    expect(readProfileLockOwner(dir)).toEqual({ host: 'win11-home', pid: 4242 });
  });

  it('주인이 살아 있고 같은 호스트일 때만 잠긴 것으로 본다', () => {
    symlinkSync('box-4242', join(dir, 'SingletonLock'));
    expect(isProfileLockedByLiveBrowser(dir, () => true, 'box')).toBe(true);
    // 죽은 프로세스의 잠금은 Chrome이 바로 넘긴다.
    expect(isProfileLockedByLiveBrowser(dir, () => false, 'box')).toBe(false);
    // 다른 호스트의 잠금은 pid를 확인할 수 없다.
    expect(isProfileLockedByLiveBrowser(dir, () => true, 'other')).toBe(false);
  });

  it('형식이 다른 링크는 무시한다', () => {
    symlinkSync('garbage', join(dir, 'SingletonLock'));
    expect(readProfileLockOwner(dir)).toBeUndefined();
  });
});
