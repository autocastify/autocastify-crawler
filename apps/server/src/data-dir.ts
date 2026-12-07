/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

/** 데이터 폴더 아래 이름이다. SQLite·Chrome 프로필·결과 파일은 전부 이 폴더 아래에만 둔다. */
export const DATA_LAYOUT = { db: 'crawler.db', profiles: 'profiles', results: 'results', downloads: 'downloads' } as const;

/**
 * 데이터 폴더를 정한다. 순서: `CRAWLER_DATA_DIR` → `HIVE_APP_DATA`(아래 `crawler`) → OS 사용자 데이터 폴더.
 * 환경 변수는 하나만 읽힌다 — 먼저 값이 있는 쪽이 이긴다.
 */
export function resolveDataDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const explicit = env.CRAWLER_DATA_DIR?.trim();
  if (explicit) return explicit;
  const hive = env.HIVE_APP_DATA?.trim();
  if (hive) return join(hive, 'crawler');
  if (platform === 'win32') return join(env.APPDATA?.trim() || join(home, 'AppData', 'Roaming'), 'autocastify-crawler');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'autocastify-crawler');
  return join(env.XDG_DATA_HOME?.trim() || join(home, '.local', 'share'), 'autocastify-crawler');
}

/**
 * 설정이 요청한 프로필 이름을 데이터 폴더 아래 프로필 폴더로 바꾼다.
 * 🔴 설정에 적힌 경로를 그대로 쓰지 않는다 — 마지막 이름만 취해 데이터 폴더 밖으로 못 나가게 한다.
 */
export function resolveProfileDir(dataDir: string, requested?: string | null): string {
  const raw = requested ? basename(requested.replace(/\\/g, '/')) : '';
  const name = raw.replace(/[^\w.-]/g, '_').replace(/^\.+/, '');
  return join(dataDir, DATA_LAYOUT.profiles, name || 'default');
}
