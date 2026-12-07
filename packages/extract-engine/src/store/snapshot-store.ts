/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PageSnapshot } from '../engine/snapshot.js';
import { snapshotDir } from './store-paths.js';

const META_FILE = 'meta.json';
const HTML_FILE = 'page.html';

/**
 * 스냅샷을 저장한다. DOM은 별도 파일로 둔다.
 *
 * 메타와 HTML을 나누는 이유: HTML은 수백 KB라 메타만 읽고 싶은 경우(목록 표시, 지문 재계산
 * 없이 확인)에 통째로 읽지 않게 하려는 것이다.
 */
export async function saveSnapshot(root: string, snapshot: PageSnapshot): Promise<void> {
  const dir = snapshotDir(root, snapshot.id);
  await mkdir(dir, { recursive: true });

  const { html, ...meta } = snapshot;
  await writeFile(join(dir, META_FILE), `${JSON.stringify(meta, null, 2)}\n`, 'utf-8');
  await writeFile(join(dir, HTML_FILE), html, 'utf-8');
}

/** 스냅샷 하나를 읽는다. 없으면 `null`. */
export async function loadSnapshot(root: string, entryId: string): Promise<PageSnapshot | null> {
  const dir = snapshotDir(root, entryId);

  try {
    const meta = JSON.parse(await readFile(join(dir, META_FILE), 'utf-8')) as Omit<PageSnapshot, 'html'>;
    const html = await readFile(join(dir, HTML_FILE), 'utf-8');
    return { ...meta, html };
  } catch {
    return null;
  }
}

/**
 * 여러 표본의 스냅샷을 읽는다.
 *
 * 없는 것은 조용히 건너뛴다 — **없다는 사실은 하네스가 `missingSnapshots`로 보고한다.**
 * 여기서 예외를 던지면 표본 하나가 빠졌다고 전체 측정이 멈춘다.
 */
export async function loadSnapshots(root: string, entryIds: readonly string[]): Promise<Map<string, PageSnapshot>> {
  const snapshots = new Map<string, PageSnapshot>();

  for (const entryId of entryIds) {
    const snapshot = await loadSnapshot(root, entryId);
    if (snapshot !== null) {
      snapshots.set(entryId, snapshot);
    }
  }

  return snapshots;
}
