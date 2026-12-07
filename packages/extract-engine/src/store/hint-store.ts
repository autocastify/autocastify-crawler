/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { StructureHint } from '../engine/structure-hint.js';
import { hintDir } from './store-paths.js';

function hintPath(root: string, entryId: string): string {
  return join(hintDir(root), `${entryId}.json`);
}

/**
 * 힌트를 저장한다.
 *
 * 🔴 **표본 id로 붙인다. 지문이 아니다.** 힌트는 사람이 그 스냅샷을 보고 찍은 것이라 스냅샷과
 * 같은 키를 써야 대응이 눈에 보인다 — 사이트가 개편돼 지문이 바뀌어도 같은 표본에 대한 힌트라는
 * 사실은 그대로다(계획이 지문에 붙는 것과 반대 이유다).
 */
export async function saveHint(root: string, hint: StructureHint): Promise<void> {
  await mkdir(hintDir(root), { recursive: true });
  await writeFile(hintPath(root, hint.entryId), `${JSON.stringify(hint, null, 2)}\n`, 'utf-8');
}

/** 힌트 하나를 읽는다. 없으면 `undefined`. */
export async function loadHint(root: string, entryId: string): Promise<StructureHint | undefined> {
  try {
    return JSON.parse(await readFile(hintPath(root, entryId), 'utf-8')) as StructureHint;
  } catch {
    return undefined;
  }
}

/** 힌트를 지운다. 지우면 그 표본은 다음 분석부터 엔진 자력으로 돌아간다. */
export async function removeHint(root: string, entryId: string): Promise<boolean> {
  try {
    await unlink(hintPath(root, entryId));
    return true;
  } catch {
    return false;
  }
}
