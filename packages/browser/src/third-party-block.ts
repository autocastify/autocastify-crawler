/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */

/**
 * 광고·추적 호스트 — 이 호스트와 그 하위 호스트로 가는 **하위 요청**(이미지·스크립트·XHR·iframe)을 막는다.
 * 수집에 필요 없는데 응답이 늦어 「페이지가 안 끝나」 시간 초과를 부르는 것들이다(세션 1895bd00 실측).
 * 🔴 최상위 문서 이동은 막지 않는다 — 사람이 정한 주소다. 목록은 작게 두고 설정(`blockThirdParty: false`)으로 끈다.
 */
export const THIRD_PARTY_BLOCK_HOSTS: readonly string[] = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'google-analytics.com',
  'googletagmanager.com',
  'googletagservices.com',
  'adservice.google.com',
  'facebook.net',
  'connect.facebook.net',
  'scorecardresearch.com',
  'quantserve.com',
  'adnxs.com',
  'criteo.com',
  'criteo.net',
  'taboola.com',
  'outbrain.com',
  'hotjar.com',
  'mixpanel.com',
  'segment.io',
  'amplitude.com',
  'clarity.ms',
  'adsrvr.org',
  'rubiconproject.com',
  'pubmatic.com',
  'openx.net',
  'moatads.com',
  'ad.daum.net',
  'adfit.kakao.com',
  'analytics.naver.com',
  'wcs.naver.net',
  'tivan.naver.com',
  'ssl.pstatic.net/adimg',
];

/** 추가 차단 호스트를 모은다. 시험이 시험 사이트 안의 「광고 호스트」를 끼워 넣는 자리이기도 하다. */
export function isThirdPartyTrackerUrl(url: string, extraHosts: readonly string[] = []): boolean {
  let host: string;
  let path = '';
  try {
    const parsed = new URL(url);
    host = parsed.hostname.toLowerCase();
    path = parsed.pathname;
  } catch {
    return false;
  }
  return [...THIRD_PARTY_BLOCK_HOSTS, ...extraHosts].some((entry) => {
    const slash = entry.indexOf('/');
    const entryHost = slash < 0 ? entry : entry.slice(0, slash);
    const entryPath = slash < 0 ? '' : entry.slice(slash);
    return (host === entryHost || host.endsWith(`.${entryHost}`)) && path.startsWith(entryPath);
  });
}
