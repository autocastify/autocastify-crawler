/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { CheerioAPI } from 'cheerio';
import type { PageStateJudgement } from '../engine/outcome.js';
import type { PageSnapshot } from '../engine/snapshot.js';

/** 대기열·차단·오류 페이지가 최종 URL에 남기는 흔적. */
const OFF_TARGET_PATH = /error|denied|blocked|waiting|queue|maintenance|forbidden/iu;

/** 같은 것이 제목에도 나타난다. 한국어 사이트는 URL이 멀쩡해도 제목에서 드러나는 경우가 많다. */
const OFF_TARGET_TITLE =
  /대기\s*중|접속\s*대기|잠시\s*후|오류|에러|차단|점검\s*중|찾을 수 없|not found|forbidden|access denied|error/iu;

/**
 * 로그인·인증 벽이 최종 URL에 남기는 흔적.
 *
 * 🔴 **`auth`를 헐겁게 잡으면 `/author/...`가 걸린다.** 앞뒤 경계를 요구해 `nidlogin.login`
 * 처럼 점으로 이어 붙인 것은 잡고 기사 경로는 안 잡는다.
 */
const LOGIN_PATH = /(^|[/.\-_])(login|signin|sign-in|log-in|sso|oauth|auth)(?=$|[/.\-_?])/iu;

/** 로그인 벽이 제목에 남기는 흔적. 비밀번호 칸과 함께 있을 때만 근거로 쓴다. */
const LOGIN_TITLE = /로그인|로그아웃\s*되|세션이?\s*만료|sign\s?in|log\s?in|authentication required/iu;

/** 본문이라 부를 수 있는 최소 분량. 이보다 적으면 껍데기만 받은 것이다. */
const MIN_PAGE_TEXT = 400;

/**
 * 자동 접근을 막는 캡차·챌린지 페이지의 흔적.
 *
 * 🔴 **`HTTP 405`만 보여 주면 사람이 무엇을 해야 할지 모른다.** 네이버 쇼핑이 실제로 그렇다 —
 * 상태 405에 `<head title="captcha">`와 `wtm_captcha_v2.js`를 실어 보낸다(2026-09-13 실측,
 * `curl`도 같은 응답이라 브라우저 지문 문제가 아니다). 캡차는 **사람이 풀어야 하는 것**이라
 * 접근 계획을 아무리 고쳐도 안 뚫린다 — 그 사실을 판정이 말해 줘야 헛수고를 안 한다.
 */
const CAPTCHA = /captcha|recaptcha|hcaptcha|보안\s*문자|자동\s*입력\s*방지|로봇이?\s*아닙/iu;

/**
 * 이 문서가 캡차 챌린지인가.
 *
 * ⚠️ **본문 글자로는 판정하지 않는다.** 캡차 페이지는 대개 빈 껍데기(`<div id="app">`)이고,
 * 반대로 "캡차"라는 낱말이 본문에 나오는 멀쩡한 글이 있다 — 제목과 스크립트 주소처럼 **문서가
 * 스스로 선언한 자리**만 본다.
 */
function looksLikeCaptcha($: CheerioAPI): boolean {
  if (CAPTCHA.test($('title').first().text())) return true;
  // 네이버는 `<head title="captcha">`라는 비표준 자리에 적는다.
  if (CAPTCHA.test($('head').attr('title') ?? '')) return true;
  return $('script[src]')
    .toArray()
    .some((element) => CAPTCHA.test($(element).attr('src') ?? ''));
}

/**
 * 스냅샷이 목표 페이지인지 판정한다.
 *
 * 🔴 **이 판정이 이 엔진에서 가장 중요한 방어선이다.** 대기열 페이지를 "정확히 분석해" 성공을
 * 반환하는 것이 이 도메인의 최대 실패 모드다 — 호출자는 실패한 줄 모른다.
 *
 * 🔴 **HTTP 상태 코드만으로는 못 잡는다.** 동행복권은 `/errorPage`로 리다이렉트되면서도
 * **상태 코드가 200**이었다(2026-09-05 실측). 그래서 최종 URL·제목·본문 분량을 함께 본다.
 */
export function judgePageState($: CheerioAPI, snapshot: PageSnapshot): PageStateJudgement {
  if (snapshot.statusCode >= 400) {
    // 🔴 판정은 그대로 OFF_TARGET이고 **근거만 구체적으로** 만든다 — 사람이 다음에 무엇을
    // 할지가 "접근 계획을 고친다"와 "여기는 못 뚫는다"로 완전히 갈린다.
    return {
      verdict: 'OFF_TARGET',
      reason: looksLikeCaptcha($)
        ? `HTTP ${snapshot.statusCode} · 캡차로 자동 접근을 막는 페이지다 — 사람이 풀어야 하므로 접근 계획으로는 뚫리지 않는다`
        : `HTTP ${snapshot.statusCode}`,
    };
  }

  // 상태가 200이어도 캡차를 실어 보내는 곳이 있다. 그때 아래로 내려가면 "껍데기만 받았다"로
  // 뭉개져 원인이 사라진다 — 캡차 페이지는 대개 빈 `<div id="app">` 하나다.
  if (looksLikeCaptcha($)) {
    return {
      verdict: 'OFF_TARGET',
      reason: '캡차로 자동 접근을 막는 페이지다 — 사람이 풀어야 하므로 접근 계획으로는 뚫리지 않는다',
    };
  }

  const requested = safePath(snapshot.requestedUrl);
  const final = safePath(snapshot.finalUrl);

  if (final !== requested && OFF_TARGET_PATH.test(final)) {
    return { verdict: 'OFF_TARGET', reason: `리다이렉트됨 → ${snapshot.finalUrl}` };
  }

  /**
   * 🔴 특정 페이지를 요청했는데 루트로 돌아왔다 — 튕긴 것이다.
   *
   * 오류 키워드가 없으면 앞의 검사를 그대로 통과한다. 실측에서 코인마켓 설정이 정확히 그렇게
   * 됐다: `/ko/?type=coins&tableRankBy=trending_24h`가 `/`로 튕겼는데 **selector가 그대로 맞아
   * 크롤러는 성공으로 끝났고, 실제로는 다른 순위를 수집하고 있었다.** 조용한 성공이 이 도메인의
   * 최대 실패 모드다.
   *
   * 🔴 **"경로가 다르면 실패"로 넓히지 않는다.** 실측에서 MDN(사이트 개편으로 경로가 바뀜)과
   * 위키백과(퍼센트 인코딩)가 잘못 걸렸다 — 그 둘은 내용이 맞는 페이지다. 루트로 축소된
   * 경우만 잡는다.
   */
  if (trimPath(final) === '' && trimPath(requested) !== '') {
    return { verdict: 'OFF_TARGET', reason: `요청한 페이지가 아니라 홈으로 돌아왔다 → ${snapshot.finalUrl}` };
  }

  /**
   * 🔴 **프로필 세션이 만료되면 조용히 로그아웃 페이지를 수집한다.**
   *
   * 크롤러는 브라우저 프로필(`PUPPETEER_USER_DATA_DIR`)을 재사용하므로 사람이 한 번 로그인해
   * 둔 세션이 사실상의 인증 수단이 된다 — 그것이 만료되는 순간 목록이 텅 비거나 로그인 폼이
   * 수집된다. **만료를 알려 주는 것이 아무것도 없었다**(2026-09-06 지적).
   *
   * 로그인 경로로 보내진 것은 그 자체로 강한 신호라 경로만으로 판정한다. 요청한 곳이 원래
   * 로그인 페이지인 경우는 제외한다.
   */
  if (final !== requested && LOGIN_PATH.test(final)) {
    return {
      verdict: 'OFF_TARGET',
      reason: `로그인 페이지로 보내졌다 — 브라우저 프로필 세션이 만료됐을 수 있다 → ${snapshot.finalUrl}`,
    };
  }

  const title = $('title').first().text().trim();

  /**
   * 주소는 그대로인데 안에서 로그인 벽을 세우는 서식. 🔴 **비밀번호 칸만으로는 못 가른다** —
   * 포털은 머리글에 로그인 상자를 늘 달고 있다. 제목까지 로그인을 가리킬 때만 벽으로 본다.
   */
  if (title.length > 0 && LOGIN_TITLE.test(title) && $('input[type="password"]').length > 0) {
    return { verdict: 'OFF_TARGET', reason: `로그인 벽이다 — 제목·비밀번호 입력 칸 (${title})` };
  }

  if (title.length > 0 && OFF_TARGET_TITLE.test(title)) {
    return { verdict: 'OFF_TARGET', reason: `제목이 오류·대기 페이지를 가리킨다: ${title}` };
  }

  const bodyText = $('body').text().replace(/\s+/gu, ' ').trim();
  if (bodyText.length < MIN_PAGE_TEXT) {
    return { verdict: 'OFF_TARGET', reason: `본문이 ${bodyText.length}자뿐 — 껍데기만 받았다` };
  }

  return { verdict: 'ON_TARGET', reason: `${snapshot.statusCode} · ${bodyText.length}자` };
}

/** 끝 슬래시를 떼어 루트(`/`)를 빈 문자열로 만든다. `/ko/`와 `/ko`를 같게 본다. */
function trimPath(pathname: string): string {
  return pathname.replace(/\/+$/u, '');
}

function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}
