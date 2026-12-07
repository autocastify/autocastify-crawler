/**
 * @author Seok Kyun. Choi.
 * @since 2026-11-08
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isProfileLockedByLiveBrowser } from './profile-lock.js';

/** 이번 기동이 쓸 브라우저 프로필과, 끝난 뒤 지울 임시 폴더. */
export interface ProfileChoice {
  readonly userDataDir: string | undefined;
  /** 임시 프로필이면 그 폴더 — 기동한 쪽이 끝나면 `disposeProfile`로 지운다. */
  readonly temporaryDir?: string;
}

/**
 * 요청한 프로필을 쓰되, **살아 있는 다른 브라우저(크롤러 등)가 쥐고 있으면 임시 프로필로 비켜 뜬다.**
 *
 * 🔴 프로필이 비어 있을 때는 요청한 프로필 그대로다(로그인·캡차를 푼 세션 유지). 잠겨 있을 때만 빈 임시 프로필이라
 * 그 세션의 쿠키는 없다 — 기동 조건(UA·헤더·stealth)은 같다. 같은 프로필로 또 띄우면 20초 막힌 뒤 WS endpoint 시간 초과로 실패한다.
 */
export function chooseProfile(
  requestedDir: string | undefined,
  isLocked: (dir: string) => boolean = (dir) => isProfileLockedByLiveBrowser(dir),
): ProfileChoice {
  if (requestedDir === undefined || !isLocked(requestedDir)) return { userDataDir: requestedDir };
  const temporaryDir = mkdtempSync(join(tmpdir(), 'autocast-browser-profile-'));
  return { userDataDir: temporaryDir, temporaryDir };
}

/** 임시 프로필을 지운다. 실패해도 기동한 작업의 결과에는 영향이 없다. */
export function disposeProfile(choice: ProfileChoice): void {
  if (choice.temporaryDir === undefined) return;
  try {
    rmSync(choice.temporaryDir, { recursive: true, force: true });
  } catch {
    // 임시 폴더 정리 실패는 무시한다.
  }
}
