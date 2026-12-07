/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { PlanObservation } from '../monitor/self-check.js';

/** 계획 id를 파일 이름으로 쓸 수 있게 접는다. 지문에는 `/`·`@`가 들어간다. */
function toFileName(planId: string): string {
  return `${createHash('sha256').update(planId).digest('hex').slice(0, 16)}.json`;
}

function observationDir(root: string): string {
  return join(root, 'observations');
}

/** 계획별 관측을 저장한다. */
export async function saveObservation(root: string, observation: PlanObservation): Promise<void> {
  const dir = observationDir(root);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, toFileName(observation.planId)), `${JSON.stringify(observation, null, 2)}\n`, 'utf-8');
}

/** 계획별 관측을 읽는다. 없으면 `undefined` — 처음 보는 계획이라는 뜻이다. */
export async function loadObservation(root: string, planId: string): Promise<PlanObservation | undefined> {
  try {
    return JSON.parse(await readFile(join(observationDir(root), toFileName(planId)), 'utf-8')) as PlanObservation;
  } catch {
    return undefined;
  }
}
