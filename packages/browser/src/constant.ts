/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */

import { BROWSER_USER_AGENT } from '@autocast/crawler-kit/browser-identity';

/** 기본 뷰포트 너비. 브라우저 창 크기 인자에도 같은 값을 쓴다. */
export const DEFAULT_VIEWPORT_WIDTH = '1440';
/** 기본 뷰포트 높이. */
export const DEFAULT_VIEWPORT_HEIGHT = '900';

/** 페이지에 적용하는 기본 뷰포트다. */
export const DEFAULT_VIEWPORT = {
  width: Number(DEFAULT_VIEWPORT_WIDTH),
  height: Number(DEFAULT_VIEWPORT_HEIGHT),
};

/** 페이지 이동·요소 대기의 기본 상한(ms)이다. */
export const PAGE_DEFAULT_TIMEOUT = 30000;

/**
 * 기본 User-Agent. 정의는 `@autocast/crawler-kit/browser-identity`(파이프라인 앱도 같은 값을 쓴다)에 있다.
 *
 * 🔴 puppeteer 기본 UA는 `HeadlessChrome`을 그대로 노출해 곧바로 차단당한다.
 */
export const DEFAULT_USER_AGENT = BROWSER_USER_AGENT;

/**
 * 사람이 쓰는 브라우저가 늘 보내는 헤더.
 *
 * 🔴 **`Accept-Language`가 빠지면 지역·언어로 리다이렉트하는 사이트에서 다른 페이지를 받는다.**
 * 도달 실패는 아니지만 조용히 다른 문서를 분석하게 되므로 기본값으로 둔다.
 */
export const DEFAULT_HTTP_HEADERS: Readonly<Record<string, string>> = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
  'Accept-Language': 'ko-KR,ko;q=0.8,en-US;q=0.5,en;q=0.3',
  'Accept-Encoding': 'gzip, deflate, br',
  'Upgrade-Insecure-Requests': '1',
};

/**
 * 캡처가 스냅샷 HTML에 남기는 "화면에 보이지 않는 요소" 표시.
 *
 * 🔴 **정적 HTML만으로는 이것을 판별할 수 없다.** 숨김은 대부분 외부 CSS에 있고, 같은
 * 문구를 어떤 곳은 `.blind`로 어떤 곳은 해시 클래스(`fender-ui_0cb57fb2`)로 감싼다 —
 * 네이버 검색 결과에서 `새 창 열림`이 22회는 `.blind`, 87회는 해시 클래스였다(2026-09-06
 * 실측). 그래서 **계산된 스타일을 볼 수 있는 캡처 단계**가 표시하고, 추출은 그 표시만 읽는다.
 *
 * 층 경계: **브라우저는 "안 보인다"는 사실만 남기고, 그것을 버릴지는 추출이 정한다.**
 */
export const HIDDEN_ATTRIBUTE = 'data-extract-hidden';
