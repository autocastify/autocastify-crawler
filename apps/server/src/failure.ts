/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { evaluateResultQuality, judgeCollections, type CollectionConfig, type CollectionResult, type NavigationObservation } from '@autocast/web-crawler';

/**
 * 실패의 까닭이다(하이브 동작 계약 v0의 `cause` 이름과 같다) — 호출자(사람·AI)가 다음에 무엇을 할지가 까닭마다 다르다.
 *  - `blocked`           사이트가 막았다(403·429·봇 차단) — 기다리거나 다른 길(사람 브라우저)로.
 *  - `captcha`           캡차·도전 화면이 떴다 — 사람이 풀어야 한다.
 *  - `login_required`    로그인이 필요하다 — 프로필로 로그인하거나 매크로로 푼다.
 *  - `structure_changed` 페이지 구조가 바뀌었다 — 선택자를 못 찾았거나 0행이거나 값 꼴이 견본과 다르다.
 *  - `timeout`           시간 초과다.
 *  - `error`             위에 안 드는 그 밖의 오류.
 */
export const FAILURE_KINDS = ['blocked', 'captcha', 'login_required', 'key_missing', 'structure_changed', 'timeout', 'error'] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

/** 값 꼴·0행 판정이 던지는 오류다 — 구조가 바뀐 것으로 본다. */
export class ShapeMismatchError extends Error {
  override readonly name = 'ShapeMismatchError';
  constructor(readonly problems: string[]) {
    super(`수집 결과가 성공이 아니다: ${problems.join(' / ')}`);
  }
}

/** 실패 까닭마다 호출자가 다음에 할 일 — 계약 오류의 `hint`다. */
export const FAILURE_HINTS: Record<string, string> = {
  structure_changed: '선택자·견본 값 꼴이 페이지와 맞는지 보고 설정을 고친다(시험 수집으로 다시 확인). 늘 비는 선택 칸이 있으면 shapeCheck:false로 끄거나 quality.requiredFields로 꼭 있어야 할 칸만 지정한다.',
  login_required: '설정에 login(키 이름)·loginUrlPattern을 적고 키 관리에 LOGIN_ 키를 넣거나(키가 없으면 하이브가 사람에게 청했다), 로그인 프로필로 로그인하거나 사람 브라우저 길(extract_script)로 간다.',
  key_missing: '키 관리에 요청 머리의 키(메시지의 이름)를 넣으면 된다 — 하이브가 사람에게 청했다. 넣은 뒤 다시 수집한다.',
  captcha: '사람이 캡차를 풀어야 한다 — 사람 브라우저 길(extract_script)로 간다.',
  blocked: '사이트가 이 네트워크·브라우저의 접속을 막았다(화면 글은 시험 결과의 pageText). 잠시 뒤 다시 하거나, 사람이 같은 사이트를 연 브라우저 길(extract_script)로 간다. 제한을 우회하려고 반복 요청하지 않는다.',
  timeout: '시간 제한을 늘리거나 제3자 요청 차단(browserOptions.blockThirdParty)을 확인한다.',
  cancelled: '취소한 작업이다 — 필요하면 다시 시작한다.',
  not_found: '이름·id를 find_config·config_get으로 다시 찾는다.',
  app_busy: '그 프로필을 쓰는 수집이 끝나길 기다리거나 열린 세션을 profile_close 한다.',
};

/**
 * 🔴 수집 결과가 성공인지 가린다 — 수집 작업과 시험 수집이 **같은 판정**을 쓴다. 문제가 없으면 빈 목록.
 * 0행 · 값 꼴 어긋남(`shapeCheck`) · 칸 전부 빔(선택자가 안 맞은 것 — `shapeCheck: false`면 돌지 않는다, 늘 비는 선택 칸을 위해) · 설정 `quality`의 `onViolation: 'fail'`을 어긴 것.
 */
export function judgeResults(results: CollectionResult[], configs: CollectionConfig[], shapeCheck = true): string[] {
  const problems = judgeCollections(results, configs, shapeCheck);
  for (const collection of results) {
    const label = collection.dataName || collection.dataKey;
    const rows = collection.extractions;
    if (!shapeCheck || rows.length === 0) continue;
    const seen = new Map<string, boolean>();
    for (const row of rows)
      for (const item of row) seen.set(item.dataKey, (seen.get(item.dataKey) ?? true) && (item.dataValue === null || item.dataValue === undefined || item.dataValue.trim() === ''));
    for (const [key, allEmpty] of seen) if (allEmpty) problems.push(`「${label}」${key} 칸이 ${rows.length}행 모두 비어 있다(선택자가 페이지와 맞는지 본다)`);
  }
  problems.push(...evaluateResultQuality(results, configs).violations);
  return [...new Set(problems)];
}

const CAPTCHA = /captcha|캡차|recaptcha|hcaptcha|turnstile|cf-mitigated|are you (a )?human|로봇이 아닙니다/i;
// 🔴 `LOGIN_KEY_MISSING`(로그인 키 없음)은 login_required다 — 그 안의 `KEY_MISSING`을 요청 머리 키 없음으로 읽지 않게 앞에 영문 대문자·밑줄이 없을 때만 맞춘다.
const KEY_MISSING = /(?<![A-Z_])KEY_MISSING|\bkey_missing/;
const LOGIN = /login[_ -]?required|로그인이? 필요|sign[ -]?in required|\b401\b|unauthorized/i;
const BLOCKED = /\b403\b|\b429\b|forbidden|access denied|ERR_BLOCKED|too many requests|차단|OUTBOUND_HOST_PAUSED|unsafe address|UNSAFE_REDIRECT|바깥 호스트 요청이 멈/i;
const STRUCTURE = /SELECTOR_NOT_FOUND|CollectionSelector(NotFound|Invalid)Error|selector.*(not found|못 찾)|행이 0건|값 꼴/i;
const TIMEOUT = /time(d)?[ -]?out|시간 ?초과|ETIMEDOUT|exceeded/i;
const LOGIN_URL = /(^|[/.?=&_-])(log-?in|sign-?in|signin|auth|sso|account\/login)([/.?=&_-]|$)/i;
const CHALLENGE_URL = /captcha|challenge|cdn-cgi/i;
/** 도달한 화면의 안내문 — 주소는 그대로인데 접속 제한·캡차 안내만 뜨는 사이트(예: 네이버 쇼핑 「접속이 일시적으로 제한」)를 가른다. */
const BLOCKED_PAGE = /접속이\s*(일시적으로\s*)?(제한|차단)|접근이\s*(일시적으로\s*)?(제한|차단)|비정상적인\s*(접근|트래픽|요청)|access (to this (page|site) )?(has been )?(denied|restricted|blocked)|unusual traffic|too many requests/i;
const CAPTCHA_PAGE = /captcha|캡차|자동\s*입력\s*방지|로봇이\s*아닙니다|are you (a )?human|verify you are human/i;

/**
 * 수집이 도달한 지점(`onNavigation`)으로 까닭을 가른다 — 로그인·캡차 화면으로 튕겼는데 추출이 0행이거나 선택자를 못 찾는 경우를 「구조 바뀜」으로 잘못 읽지 않으려는 것이다.
 * 단서가 없으면 `undefined`.
 */
export function classifyNavigation(observations: readonly NavigationObservation[]): FailureKind | undefined {
  for (const o of observations) {
    // 화면 글이 가장 직접적인 단서다 — 로그인 화면으로 튕긴 주소보다 먼저 본다(제한 화면이 로그인 화면으로 보일 수 있다).
    if (o.pageText !== undefined) {
      if (CAPTCHA_PAGE.test(o.pageText)) return 'captcha';
      if (BLOCKED_PAGE.test(o.pageText)) return 'blocked';
    }
    if (CHALLENGE_URL.test(o.finalUrl) && !CHALLENGE_URL.test(o.requestedUrl)) return 'captcha';
    if (o.statusCode === 401) return 'login_required';
    if (o.statusCode === 403 || o.statusCode === 429) return 'blocked';
    if (o.finalUrl !== o.requestedUrl && LOGIN_URL.test(safePath(o.finalUrl)) && !LOGIN_URL.test(safePath(o.requestedUrl))) return 'login_required';
  }
  return undefined;
}

function safePath(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

/** 오류와(있으면) 도달 지점으로 실패의 까닭을 가른다. */
export function classifyFailure(error: unknown, observations: readonly NavigationObservation[] = []): FailureKind {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  const code = (error as { code?: unknown } | null)?.code;
  const text = typeof code === 'string' ? `${code} ${message}` : message;
  // 도달 지점이 가장 믿을 만한 단서다 — 구조·시간 초과·일반 오류는 그것으로 덮는다. 오류 글이 이미 캡차·로그인·차단을 말하면 그 글이 이긴다.
  if (KEY_MISSING.test(text)) return 'key_missing';
  if (CAPTCHA.test(text)) return 'captcha';
  if (LOGIN.test(text)) return 'login_required';
  if (BLOCKED.test(text)) return 'blocked';
  const reached = classifyNavigation(observations);
  if (reached !== undefined) return reached;
  if (error instanceof ShapeMismatchError || STRUCTURE.test(text)) return 'structure_changed';
  if (TIMEOUT.test(text)) return 'timeout';
  return 'error';
}
