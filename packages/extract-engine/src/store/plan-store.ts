/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { ExtractionPlan } from '../engine/extraction-plan.js';
import { isCurrentAnalyzer } from '../engine/extraction-plan.js';
import { structureCoverage, toFingerprint, toStructureTokens } from '../engine/fingerprint.js';
import type { PageSnapshot } from '../engine/snapshot.js';

/** 지문에는 `/`·`@`가 들어가 파일 이름으로 못 쓴다. */
function toFileName(fingerprint: string): string {
  return `${createHash('sha256').update(fingerprint).digest('hex').slice(0, 16)}.json`;
}

function planDir(root: string): string {
  return join(root, 'plans');
}

/** 계획을 지문 기준으로 저장한다. */
export async function savePlan(root: string, plan: ExtractionPlan): Promise<void> {
  const dir = planDir(root);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, toFileName(plan.fingerprint)), `${JSON.stringify(plan, null, 2)}\n`, 'utf-8');
}

/**
 * 지문에 맞는 계획을 찾는다. 없으면 `undefined` — 분석이 필요하다는 뜻이다.
 *
 * 🔴 **재사용이 정상 경로다.** 계획 재사용률이 낮으면 매 실행이 분석으로 흘러 토큰이 샌다.
 */
export async function loadPlan(root: string, fingerprint: string): Promise<ExtractionPlan | undefined> {
  try {
    return JSON.parse(await readFile(join(planDir(root), toFileName(fingerprint)), 'utf-8')) as ExtractionPlan;
  } catch {
    return undefined;
  }
}

/**
 * 저장된 계획을 전부 읽는다.
 *
 * 파일 이름이 지문 해시라 **사람도 도구도 눈으로 찾을 수 없다** — 목록이 필요한 곳은 이걸 쓴다.
 */
export async function listPlans(root: string): Promise<ExtractionPlan[]> {
  let files: string[];
  try {
    files = await readdir(planDir(root));
  } catch {
    return [];
  }

  const plans: ExtractionPlan[] = [];
  for (const file of files.filter((name) => name.endsWith('.json')).sort()) {
    try {
      plans.push(JSON.parse(await readFile(join(planDir(root), file), 'utf-8')) as ExtractionPlan);
    } catch {
      // 깨진 파일 하나가 목록 전체를 막지 않는다.
    }
  }

  return plans;
}

/** 저장된 계획 수. 콘솔·보고용이다. */
export async function countPlans(root: string): Promise<number> {
  try {
    return (await readdir(planDir(root))).filter((name) => name.endsWith('.json')).length;
  } catch {
    return 0;
  }
}

/**
 * 근사 조회가 계획을 인정하는 최소 골격 포함도.
 *
 * 🔴 **실측으로 정했다**(2026-09-06, 코퍼스 28건 전수 + 라이브 재캡처 + 크롤러 실행 DOM):
 *
 * | | 포함도 |
 * |---|---|
 * | 같은 페이지, 엔진 재캡처 | **0.954 ~ 1.000** |
 * | 같은 페이지, **크롤러 DOM(오토스크롤 후)** | **0.985** |
 * | 같은 템플릿, 다른 질의(네이버 뉴스 검색 2건) | **0.990** |
 *
 * 0.8이면 여유가 크다. 올리면 같은 페이지를 놓치고, 내리면 다른 구조에 계획이 붙어 **조용히
 * 틀린 값**을 낸다 — 이 도메인의 최대 실패 모드라 내리는 쪽이 훨씬 위험하다.
 */
export const PLAN_MATCH_THRESHOLD = 0.8;

/**
 * 근사 조회를 허용할 최소 계획 토큰 수.
 *
 * 🔴 **골격이 빈약한 계획은 아무 페이지에나 들어맞는다.** 코퍼스에서 토큰이 1개(`div.cont`)인
 * 404 표본의 계획은 다른 언론사 기사 페이지에 **포함도 1.000**으로 붙었다 — 호스트가 달라
 * 실제로 비교되지는 않지만, 근거가 없는 매칭을 구조적으로 막아 둔다. 이 아래는 정확 일치만
 * 쓴다(2026-09-06 실측: 토큰 수 최소 1 · 중간값 46).
 */
export const MIN_APPROXIMATE_TOKENS = 10;

/** 지문에서 구조 해시를 뗀 부분. `호스트 + 경로 템플릿`이다. */
function templateOf(fingerprint: string): string {
  return fingerprint.slice(0, fingerprint.lastIndexOf('@'));
}

/**
 * 이 스냅샷에 쓸 계획을 찾는다. 정확 일치가 빠른 경로이고, 빗나가면 골격 유사도로 되찾는다.
 *
 * 🔴 **정확 일치만으로는 재사용이 성립하지 않는다.** 안정 토큰만 남겨도 페이지 골격은
 * 시점마다 몇 개씩 흔들리고, 토큰 하나가 달라지면 지문이 통째로 바뀐다 — 실측에서 인베스팅은
 * 컨테이너 토큰 **599개 중 598개가 같은데도** 계획을 못 찾았다(2026-09-06).
 *
 * 🔴 **묻는 것은 "같은 페이지인가"가 아니라 "계획의 골격이 아직 있는가"다.** 크롤러는 매크로가
 * 끝난 뒤의 DOM을 넘기므로 코퍼스 스냅샷보다 크다 — 대칭 비교로는 그 차이만으로 놓친다.
 *
 * 🔴 **다른 경로 템플릿의 계획은 절대 붙이지 않는다.** 유사도가 아무리 높아도 `호스트 + 경로
 * 템플릿`이 다르면 다른 대상이다 — 목록 페이지의 계획이 기사 페이지에 붙는 것을 막는 경계다.
 *
 * ⚠️ **근사로 찾았는지는 호출자가 알 수 있다.** 돌려준 계획의 `fingerprint`가 이 스냅샷의
 * 지문과 다르면 근사 조회로 붙은 것이다.
 */
export async function findPlan(root: string, snapshot: PageSnapshot): Promise<ExtractionPlan | undefined> {
  const fingerprint = toFingerprint(snapshot);

  const exact = await loadPlan(root, fingerprint);
  if (exact !== undefined && isCurrentAnalyzer(exact)) {
    return exact;
  }

  const tokens = toStructureTokens(snapshot.html);
  const template = templateOf(fingerprint);

  let best: ExtractionPlan | undefined;
  let bestScore = PLAN_MATCH_THRESHOLD;

  for (const plan of await listPlans(root)) {
    if (!isCurrentAnalyzer(plan) || plan.structureTokens === undefined) {
      continue;
    }
    if (plan.structureTokens.length < MIN_APPROXIMATE_TOKENS) {
      continue;
    }
    if (templateOf(plan.fingerprint) !== template) {
      continue;
    }

    const score = structureCoverage(plan.structureTokens, tokens);
    if (score >= bestScore) {
      best = plan;
      bestScore = score;
    }
  }

  return best;
}
