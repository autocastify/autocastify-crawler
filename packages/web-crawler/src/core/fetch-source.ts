/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-04
 */
import { OutboundHostPausedError, outboundFetch } from '@autocast/crawler-kit';
import { isSafeCrawlUrl } from './content-analysis/url-safety.js';
import { BROWSER_USER_AGENT } from '@autocast/crawler-kit/browser-identity';

/** 브라우저 없이 가져오는 소스 응답. */
export interface FetchedSource {
  text: string;
  status: number;
  finalUrl: string;
}

export interface FetchSourceOptions {
  url: string;
  headers?: Record<string, string>;
  /**
   * 하이브 키로 채운 요청 머리 — ALLOWED_HEADERS에 막히지 않는다(host·content-length 같은 연결 머리는 그래도 버린다).
   * 🔴 처음 주소와 같은 출처에만 보낸다 — 리다이렉트로 다른 출처에 닿으면 뺀다.
   */
  secretHeaders?: Record<string, string>;
  timeoutMs: number;
  /** 일시 오류(네트워크·408·429·5xx)의 재시도 횟수. 기본 2. */
  retries?: number;
  /** 재시도 사이 기다림(ms). 기본 500 — 시도마다 배로 늘린다. */
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
}

/** 소스를 받지 못했을 때의 오류 — 4xx 같은 영구 오류와 일시 오류가 소진된 경우 모두. */
export class SourceFetchError extends Error {
  override readonly name = 'SOURCE_FETCH_FAILED';
  readonly code = 'SOURCE_FETCH_FAILED';

  constructor(
    readonly url: string,
    readonly status: number | null,
    detail: string,
    /** 다시 해도 같은 실패(안전하지 않은 주소 등)면 true — 재시도하지 않는다. */
    readonly permanent = false,
  ) {
    super(`소스를 받지 못했습니다: ${url} (${detail})`);
  }
}

const MAX_REDIRECTS = 5;
const DEFAULT_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,application/rss+xml;q=0.9,*/*;q=0.8';
const DEFAULT_USER_AGENT = BROWSER_USER_AGENT;

const isTransientStatus = (status: number): boolean => status === 408 || status === 429 || status >= 500;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 설정이 보낼 수 있는 요청 헤더. Cookie·Authorization·Host 같은 것은 버린다. */
const ALLOWED_HEADERS = new Set(['user-agent', 'accept', 'accept-language']);

const pickAllowedHeaders = (headers: Record<string, string> | undefined): Record<string, string> => {
  const picked: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (ALLOWED_HEADERS.has(name.toLowerCase())) picked[name.toLowerCase()] = value;
  }
  return picked;
};

/** 키로 채워도 보내지 않는 연결 머리다. */
const FORBIDDEN_SECRET_HEADERS = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'upgrade']);

const pickSecretHeaders = (headers: Record<string, string> | undefined): Record<string, string> => {
  const picked: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (!FORBIDDEN_SECRET_HEADERS.has(name.toLowerCase())) picked[name.toLowerCase()] = value;
  }
  return picked;
};

/** 한 번 가져온다. 최상위 주소와 리다이렉트 이동 대상을 매 단계 안전 검사한다(설정의 url도 외부 입력이다). */
async function fetchOnce(options: FetchSourceOptions): Promise<FetchedSource> {
  const fetchImpl = options.fetchImpl ?? outboundFetch;
  const headers = { 'user-agent': DEFAULT_USER_AGENT, accept: DEFAULT_ACCEPT, ...pickAllowedHeaders(options.headers) };
  const secretHeaders = pickSecretHeaders(options.secretHeaders);
  const secretOrigin = new URL(options.url).origin;
  let current = options.url;
  if (!(await isSafeCrawlUrl(current))) throw new SourceFetchError(options.url, null, `안전하지 않은 주소입니다: ${current}`, true);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetchImpl(current, {
      headers: new URL(current).origin === secretOrigin ? { ...headers, ...secretHeaders } : headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      await response.body?.cancel();
      const next = new URL(response.headers.get('location') as string, current).toString();
      if (!(await isSafeCrawlUrl(next))) throw new SourceFetchError(options.url, response.status, `안전하지 않은 주소로 이동합니다: ${next}`);
      current = next;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new SourceFetchError(options.url, response.status, `HTTP ${response.status}`);
    }
    return { text: await response.text(), status: response.status, finalUrl: current };
  }
  throw new SourceFetchError(options.url, null, `리다이렉트가 ${MAX_REDIRECTS}번을 넘었습니다`);
}

/** 브라우저 없이 소스 한 건을 가져온다. 일시 오류(네트워크·408·429·5xx)만 재시도하고 그 밖의 4xx는 바로 실패한다. */
export async function fetchSourceText(options: FetchSourceOptions): Promise<FetchedSource> {
  const retries = options.retries ?? 2;
  const delay = options.retryDelayMs ?? 500;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fetchOnce(options);
    } catch (error) {
      // 🔴 관문이 멈춘 호스트는 다시 해도 같다 — 재시도하지 않고 호스트·이유를 담아 바로 실패한다.
      if (error instanceof OutboundHostPausedError) throw new SourceFetchError(options.url, null, error.message, true);
      lastError = error;
      const transient = !(error instanceof SourceFetchError) || (!error.permanent && (error.status === null || isTransientStatus(error.status)));
      // 안전하지 않은 이동·4xx는 다시 해도 같다.
      if (!transient || attempt === retries) break;
      await sleep(delay * 2 ** attempt);
    }
  }
  if (lastError instanceof SourceFetchError) throw lastError;
  throw new SourceFetchError(options.url, null, lastError instanceof Error ? lastError.message : String(lastError));
}
