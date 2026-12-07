/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */

/** 기사 페이지 템플릿 변형이다. */
export type ArticlePageVariant = 'DEFAULT' | 'AMP' | 'MOBILE';

/** redirect와 canonical 판정이 끝난 기사 URL 정보다. */
export interface ResolvedArticleUrl {
  finalUrl: string;
  canonicalUrl: string | null;
  structureFingerprint: string;
}

const TRACKING_QUERY_KEYS = new Set([
  'fbclid',
  'gclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'ref',
  'referrer',
]);

/** hostname 비교와 profile key에 사용할 정규화된 hostname을 반환한다. */
export function normalizeArticleHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, '').replace(/^(?:www|m|mobile|amp)\./, '');
}

/** 기본 포트, fragment와 알려진 추적 query를 제거해 URL을 정규화한다. */
export function normalizeArticleUrl(value: string): string {
  const url = new URL(value);
  url.hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  url.hash = '';
  if ((url.protocol === 'http:' && url.port === '80') || (url.protocol === 'https:' && url.port === '443')) {
    url.port = '';
  }
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith('utm_') || TRACKING_QUERY_KEYS.has(key.toLowerCase())) {
      url.searchParams.delete(key);
    }
  }
  url.searchParams.sort();
  return url.toString();
}

/** 최종 URL의 hostname, path와 query로 기사 템플릿 변형을 판정한다. */
export function classifyArticleVariant(value: string): ArticlePageVariant {
  const url = new URL(value);
  const hostname = url.hostname.toLowerCase();
  const segments = url.pathname.toLowerCase().split('/').filter(Boolean);
  const ampQuery = url.searchParams.get('amp')?.toLowerCase();
  const output = url.searchParams.get('output')?.toLowerCase();
  if (hostname.startsWith('amp.') || segments.includes('amp') || ampQuery === '1' || ampQuery === 'true' || output === 'amp') {
    return 'AMP';
  }
  if (hostname.startsWith('m.') || hostname.startsWith('mobile.') || segments.includes('mobile')) return 'MOBILE';
  return 'DEFAULT';
}
