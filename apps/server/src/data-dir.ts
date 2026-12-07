/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

/** 데이터 폴더 아래 이름이다. SQLite·Chrome 프로필·결과 파일은 전부 이 폴더 아래에만 둔다. */
export const DATA_LAYOUT = { db: 'crawler.db', profiles: 'profiles', results: 'results', downloads: 'downloads', corpus: 'extract-corpus', outbound: 'outbound', tmp: 'tmp' } as const;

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
 * 흩어져 있던 기본 위치를 데이터 폴더 아래로 모은다 — 추출 계획 폴더(`AUTOCAST_EXTRACT_CORPUS_DIR`)와 외부 접속 관문 파일 둘
 * (`AUTOCAST_OUTBOUND_PAUSES_FILE`·`AUTOCAST_OUTBOUND_HOSTS_FILE`). 🔴 이미 값이 있으면 그것이 이긴다 — 쓰는 쪽이 따로 줄 수 있다.
 * 하위 패키지가 `process.env`를 직접 읽으므로 넘겨받은 `env`에 기본값을 채운다(운영에서는 `process.env`다).
 */
export function applyDataDirEnv(env: NodeJS.ProcessEnv, dataDir: string): void {
  const defaults: Record<string, string> = {
    AUTOCAST_EXTRACT_CORPUS_DIR: join(dataDir, DATA_LAYOUT.corpus),
    AUTOCAST_OUTBOUND_PAUSES_FILE: join(dataDir, DATA_LAYOUT.outbound, 'pauses.json'),
    AUTOCAST_OUTBOUND_HOSTS_FILE: join(dataDir, DATA_LAYOUT.outbound, 'hosts.json'),
  };
  for (const [name, value] of Object.entries(defaults)) if (!env[name]?.trim()) env[name] = value;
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
