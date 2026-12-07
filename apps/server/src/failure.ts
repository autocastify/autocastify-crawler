/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import type { NavigationObservation } from '@autocast/web-crawler';

/**
 * 실패의 까닭이다(하이브 동작 계약 v0의 `cause` 이름과 같다) — 호출자(사람·AI)가 다음에 무엇을 할지가 까닭마다 다르다.
 *  - `blocked`           사이트가 막았다(403·429·봇 차단) — 기다리거나 다른 길(사람 브라우저)로.
 *  - `captcha`           캡차·도전 화면이 떴다 — 사람이 풀어야 한다.
 *  - `login_required`    로그인이 필요하다 — 프로필로 로그인하거나 매크로로 푼다.
 *  - `structure_changed` 페이지 구조가 바뀌었다 — 선택자를 못 찾았거나 0행이거나 값 꼴이 견본과 다르다.
 *  - `timeout`           시간 초과다.
 *  - `error`             위에 안 드는 그 밖의 오류.
 */
export const FAILURE_KINDS = ['blocked', 'captcha', 'login_required', 'structure_changed', 'timeout', 'error'] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];

/** 값 꼴·0행 판정이 던지는 오류다 — 구조가 바뀐 것으로 본다. */
export class ShapeMismatchError extends Error {
  override readonly name = 'ShapeMismatchError';
  constructor(readonly problems: string[]) {
    super(`수집 결과가 성공이 아니다: ${problems.join(' / ')}`);
  }
}

const CAPTCHA = /captcha|캡차|recaptcha|hcaptcha|turnstile|cf-mitigated|are you (a )?human|로봇이 아닙니다/i;
const LOGIN = /login[_ -]?required|로그인이? 필요|sign[ -]?in required|\b401\b|unauthorized/i;
const BLOCKED = /\b403\b|\b429\b|forbidden|access denied|ERR_BLOCKED|too many requests|차단|OUTBOUND_HOST_PAUSED|unsafe address|UNSAFE_REDIRECT|바깥 호스트 요청이 멈/i;
const STRUCTURE = /SELECTOR_NOT_FOUND|CollectionSelector(NotFound|Invalid)Error|selector.*(not found|못 찾)|행이 0건|값 꼴/i;
const TIMEOUT = /time(d)?[ -]?out|시간 ?초과|ETIMEDOUT|exceeded/i;
const LOGIN_URL = /(^|[/.?=&_-])(log-?in|sign-?in|signin|auth|sso|account\/login)([/.?=&_-]|$)/i;
const CHALLENGE_URL = /captcha|challenge|cdn-cgi/i;

/**
 * 수집이 도달한 지점(`onNavigation`)으로 까닭을 가른다 — 로그인·캡차 화면으로 튕겼는데 추출이 0행이거나 선택자를 못 찾는 경우를 「구조 바뀜」으로 잘못 읽지 않으려는 것이다.
 * 단서가 없으면 `undefined`.
 */
export function classifyNavigation(observations: readonly NavigationObservation[]): FailureKind | undefined {
  for (const o of observations) {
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
  if (CAPTCHA.test(text)) return 'captcha';
  if (LOGIN.test(text)) return 'login_required';
  if (BLOCKED.test(text)) return 'blocked';
  const reached = classifyNavigation(observations);
  if (reached !== undefined) return reached;
  if (error instanceof ShapeMismatchError || STRUCTURE.test(text)) return 'structure_changed';
  if (TIMEOUT.test(text)) return 'timeout';
  return 'error';
}
