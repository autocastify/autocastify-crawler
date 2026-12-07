/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReanalysisTask } from '../queue/reanalysis-task.js';
import { mergeTask } from '../queue/reanalysis-task.js';
import { queueDir } from './store-paths.js';

/**
 * 표본 하나가 파일 하나다.
 *
 * 코퍼스 표본 id를 그대로 파일 이름으로 쓴다 — 스냅샷 디렉터리와 같은 규칙이라 **사람과 워커가
 * 큐 파일과 스냅샷을 눈으로 대응시킬 수 있다.**
 */
function taskPath(root: string, entryId: string): string {
  return join(queueDir(root), `${entryId}.json`);
}

/** 큐 항목을 저장한다. */
export async function saveTask(root: string, task: ReanalysisTask): Promise<void> {
  await mkdir(queueDir(root), { recursive: true });
  await writeFile(taskPath(root, task.entryId), `${JSON.stringify(task, null, 2)}\n`, 'utf-8');
}

/** 큐 항목 하나를 읽는다. 없으면 `undefined`. */
export async function loadTask(root: string, entryId: string): Promise<ReanalysisTask | undefined> {
  try {
    return JSON.parse(await readFile(taskPath(root, entryId), 'utf-8')) as ReanalysisTask;
  } catch {
    return undefined;
  }
}

/** 큐 전체를 읽는다. 디렉터리가 없으면 빈 배열이다. */
export async function loadQueue(root: string): Promise<ReanalysisTask[]> {
  let files: string[];
  try {
    files = await readdir(queueDir(root));
  } catch {
    return [];
  }

  const tasks: ReanalysisTask[] = [];
  for (const file of files.filter((name) => name.endsWith('.json')).sort()) {
    tasks.push(JSON.parse(await readFile(join(queueDir(root), file), 'utf-8')) as ReanalysisTask);
  }

  return tasks;
}

/**
 * 항목을 넣되 이미 있으면 이력을 보존하며 갱신한다.
 *
 * 🔴 **덮어쓰지 않는다.** 자기 검증은 반복 실행되므로 덮어쓰면 시도 이력이 매번 초기화되어
 * 상한이 영원히 차지 않는다 — 무한 루프 방지 장치가 무력해진다.
 */
export async function enqueueTask(root: string, task: ReanalysisTask): Promise<ReanalysisTask> {
  const previous = await loadTask(root, task.entryId);
  const merged = previous === undefined ? task : mergeTask(previous, task);
  await saveTask(root, merged);
  return merged;
}

/** 큐에서 항목을 완전히 지운다. 해소 기록까지 지우므로 사람이 명시적으로 정리할 때만 쓴다. */
export async function removeTask(root: string, entryId: string): Promise<boolean> {
  try {
    await unlink(taskPath(root, entryId));
    return true;
  } catch {
    return false;
  }
}
