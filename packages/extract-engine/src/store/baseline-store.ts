/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Baseline } from '../baseline/regression.js';
import { baselineDir } from './store-paths.js';

/** 기준선 회차를 저장한다. 회차는 덮어쓰지 않고 쌓는다 — 과거 수치를 잃으면 회귀를 못 쫓는다. */
export async function saveBaseline(root: string, baseline: Baseline): Promise<void> {
  const dir = baselineDir(root);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${baseline.id}.json`), `${JSON.stringify(baseline, null, 2)}\n`, 'utf-8');
}

/** 기준선 회차 하나를 읽는다. 없으면 `null`. */
export async function loadBaseline(root: string, id: string): Promise<Baseline | null> {
  try {
    return JSON.parse(await readFile(join(baselineDir(root), `${id}.json`), 'utf-8')) as Baseline;
  } catch {
    return null;
  }
}

/** 저장된 기준선 회차 id를 오래된 순으로 돌려준다. */
export async function listBaselineIds(root: string): Promise<string[]> {
  try {
    const files = await readdir(baselineDir(root));
    return files.filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort();
  } catch {
    return [];
  }
}
