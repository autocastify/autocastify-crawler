/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CorpusEntry } from '../corpus/golden.js';
import { corpusEntryDir } from './store-paths.js';

/**
 * 표본 하나를 파일 하나로 둔다.
 *
 * 한 파일에 몰아넣지 않는 이유: 정답은 사람이 검수하며 고치는 대상이라 **diff가 읽혀야
 * 한다.** 한 덩어리 JSON이면 한 표본을 고쳐도 전체가 바뀐 것처럼 보인다.
 */
export async function saveCorpusEntry(root: string, entry: CorpusEntry): Promise<void> {
  const dir = corpusEntryDir(root);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${entry.id}.json`), `${JSON.stringify(entry, null, 2)}\n`, 'utf-8');
}

/** 표본 하나를 읽는다. 없으면 `undefined`. */
export async function loadCorpusEntry(root: string, entryId: string): Promise<CorpusEntry | undefined> {
  try {
    return JSON.parse(await readFile(join(corpusEntryDir(root), `${entryId}.json`), 'utf-8')) as CorpusEntry;
  } catch {
    return undefined;
  }
}

/**
 * 검수 완료 표시를 켜거나 끈다. 없는 표본이면 `undefined`.
 *
 * 🔴 **되돌릴 수 있어야 한다.** 이 값은 그 표본이 기준선 계산에 들어가는지를 가르므로
 * ({@link selectScorable}) 잘못 켠 것을 못 끄면 틀린 정답이 이후 모든 회귀 비교의 기준으로
 * 굳는다. 그래서 "완료 처리"가 아니라 양방향 토글이다.
 *
 * 🔴 **정답 내용은 여기서 바꾸지 않는다.** 블록을 지우거나 고치는 것은 기준선을 직접 바꾸는
 * 일이라 쓰는 쪽의 정답 저작 도구와 검수 절차가 소유한다 — 두 경로가 갈리면
 * 어느 쪽이 정본인지 알 수 없게 된다.
 */
export async function setCorpusReviewed(
  root: string,
  entryId: string,
  reviewed: boolean,
): Promise<CorpusEntry | undefined> {
  const entry = await loadCorpusEntry(root, entryId);
  if (entry === undefined) {
    return undefined;
  }

  const updated: CorpusEntry = { ...entry, reviewed };
  await saveCorpusEntry(root, updated);
  return updated;
}

/** 코퍼스 전체를 읽는다. 디렉터리가 없으면 빈 배열. */
export async function loadCorpus(root: string): Promise<CorpusEntry[]> {
  const dir = corpusEntryDir(root);

  let files: string[];
  try {
    files = await readdir(dir);
  } catch {
    return [];
  }

  const entries: CorpusEntry[] = [];
  for (const file of files.filter((name) => name.endsWith('.json')).sort()) {
    entries.push(JSON.parse(await readFile(join(dir, file), 'utf-8')) as CorpusEntry);
  }

  return entries;
}
