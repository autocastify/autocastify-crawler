/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import { closeSync, existsSync, openSync, readlinkSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';

/** Chrome이 프로필에 거는 잠금의 주인이다 — `SingletonLock` 심볼릭 링크는 `<호스트>-<pid>`를 가리킨다. */
export interface ProfileLockOwner {
  host: string;
  pid: number;
}

/** 프로필의 `SingletonLock`을 읽어 주인을 돌려준다. 잠금이 없거나 형식이 다르면 `undefined`. */
export function readProfileLockOwner(userDataDir: string): ProfileLockOwner | undefined {
  let target: string;
  try {
    target = readlinkSync(join(userDataDir, 'SingletonLock'));
  } catch {
    return undefined;
  }
  const match = /^(.+)-(\d+)$/.exec(target);
  return match ? { host: match[1], pid: Number(match[2]) } : undefined;
}

/** 파일이 있고 다른 프로세스가 배타로 쥐고 있어 열 수 없으면 `true`. 없거나 열리면(주인 없음) `false`. */
function isWindowsFileLocked(path: string): boolean {
  if (!existsSync(path)) return false;
  try {
    closeSync(openSync(path, 'r+'));
    return false;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // 권한이 없어 신호를 못 보내는 것(EPERM)은 프로세스가 살아 있다는 뜻이다.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * 지금 살아 있는 다른 Chrome이 이 프로필을 쥐고 있는가.
 *
 * 🔴 **쥔 브라우저가 있는데 같은 프로필로 또 띄우면 새 Chrome이 기존 것에 붙으려다 20초(Chrome의 프로세스 싱글턴 대기) 막히고,
 * 이어서 `Timed out after 30000 ms while waiting for the WS endpoint URL`로 실패한다**(2026-10-06 실측: 잠금이 살아 있을 때 첫 기동
 * 20.2초, 잠금이 없을 때 0.2초). 죽은 프로세스의 잠금은 Chrome이 바로 넘기므로 기다릴 이유가 없다 — 살아 있는 주인만 센다.
 */
export function isProfileLockedByLiveBrowser(
  userDataDir: string,
  isAlive: (pid: number) => boolean = isProcessAlive,
  currentHost: string = hostname(),
  platform: NodeJS.Platform = process.platform,
  isFileLocked: (path: string) => boolean = isWindowsFileLocked,
): boolean {
  // 윈도우 Chrome은 `SingletonLock` 링크 대신 프로필의 `lockfile`을 배타로 열어 쥔다 — 살아 있는 주인만 그것을 열지 못하게 한다.
  if (platform === 'win32') return isFileLocked(join(userDataDir, 'lockfile'));
  const owner = readProfileLockOwner(userDataDir);
  if (!owner || owner.host !== currentHost) return false;
  return isAlive(owner.pid);
}
