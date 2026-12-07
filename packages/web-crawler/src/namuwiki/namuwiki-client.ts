/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import { DEFAULT_HTTP_HEADERS, DEFAULT_USER_AGENT } from '@autocast/browser/constant';
import { fetchSourceText, SourceFetchError } from '../core/fetch-source.js';
import { documentUrl, NAMUWIKI_LICENSE, NAMUWIKI_ORIGIN, parseDocumentHtml, parseSearchHtml, type NamuwikiPage, type NamuwikiSearchHit, type NamuwikiSection } from './namuwiki-parse.js';

/** 같은 질의·제목을 다시 받지 않는 시간(24시간). */
export const NAMUWIKI_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
/** 요청 사이 최소 간격 — 사이트에 예의를 지킨다. */
export const NAMUWIKI_MIN_INTERVAL_MS = 1000;
const MAX_CACHE_ENTRIES = 200;
const MAX_TITLE_LENGTH = 200;
const MAX_QUERY_LENGTH = 100;

/** robots.txt가 허용하는 경로 — 문서(`/w/`)와 검색(`/Search`)뿐이다. 이 밖의 주소는 만들지도 부르지도 않는다. */
const ALLOWED_PATH = /^\/(?:w\/|Search(?:\?|$))/;

/** 입력(검색어·제목)이 올바르지 않을 때 — 요청을 보내기 전에 던진다. HTTP 표면은 400으로 옮긴다. */
export class NamuwikiInputError extends Error {
  override readonly name = 'NAMUWIKI_INPUT_INVALID';
}

export interface NamuwikiFetched {
  text: string;
}

export interface NamuwikiClientOptions {
  /** 페이지를 가져오는 함수 — 기본은 브라우저 없이 가져오는 `fetchSourceText`(요청 관문 경유). 404는 `SourceFetchError(status 404)`로 던진다. */
  fetchHtml?: (url: string) => Promise<NamuwikiFetched>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  minIntervalMs?: number;
  cacheTtlMs?: number;
}

export interface NamuwikiPageOptions {
  /** 본문 글자 수 상한 — 절을 앞에서부터 담고 넘으면 그 절을 잘라 끝낸다. 비우면 전부. */
  maxChars?: number;
}

export interface NamuwikiClient {
  search(query: string): Promise<NamuwikiSearchHit[]>;
  /** 문서가 없으면 null(404). 그 밖의 실패는 던진다. */
  page(title: string, options?: NamuwikiPageOptions): Promise<NamuwikiPage | null>;
}

const defaultFetchHtml = async (url: string): Promise<NamuwikiFetched> => {
  const result = await fetchSourceText({
    url,
    timeoutMs: 20_000,
    retries: 1,
    headers: { 'user-agent': DEFAULT_USER_AGENT, accept: DEFAULT_HTTP_HEADERS.Accept, 'accept-language': DEFAULT_HTTP_HEADERS['Accept-Language'] },
  });
  return { text: result.text };
};

/** 절을 앞에서부터 담아 글자 수 상한 안에 둔다. 넘는 절은 그 줄 단위로 잘라 담고 멈춘다. */
export function limitSections(sections: NamuwikiSection[], maxChars: number | undefined): NamuwikiSection[] {
  if (maxChars === undefined) return sections;
  const result: NamuwikiSection[] = [];
  let used = 0;
  for (const section of sections) {
    const room = maxChars - used;
    if (room <= 0) break;
    if (section.text.length <= room) {
      result.push(section);
      used += section.text.length;
      continue;
    }
    const kept: string[] = [];
    let keptLength = 0;
    for (const line of section.text.split('\n')) {
      if (keptLength + line.length > room) break;
      kept.push(line);
      keptLength += line.length + 1;
    }
    if (kept.length > 0) result.push({ heading: section.heading, text: kept.join('\n') });
    break;
  }
  return result;
}

/**
 * 나무위키 검색·문서 가져오기 — 브라우저를 띄우지 않고 SSR HTML을 받아 절 단위 텍스트로 바꾼다.
 * 🔴 같은 질의·제목은 24시간 캐시하고(성공만), 요청은 하나씩 ≥1초 간격으로 보낸다. 문서(`/w/`)와 검색(`/Search`)만 부른다.
 * 본문은 참고 자료로만 쓴다(CC BY-NC-SA 2.0 KR) — 그대로 옮기지 않는다.
 */
export function createNamuwikiClient(options: NamuwikiClientOptions = {}): NamuwikiClient {
  const fetchHtml = options.fetchHtml ?? defaultFetchHtml;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const minIntervalMs = options.minIntervalMs ?? NAMUWIKI_MIN_INTERVAL_MS;
  const ttl = options.cacheTtlMs ?? NAMUWIKI_CACHE_TTL_MS;
  const cache = new Map<string, { at: number; value: unknown }>();
  let lastFinishedAt = Number.NEGATIVE_INFINITY;
  let queue: Promise<unknown> = Promise.resolve();

  const remember = (key: string, value: unknown): void => {
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { at: now(), value });
  };
  const recall = <T>(key: string): { hit: true; value: T } | { hit: false } => {
    const entry = cache.get(key);
    if (!entry || now() - entry.at > ttl) return { hit: false };
    return { hit: true, value: entry.value as T };
  };

  /** 요청을 한 줄로 세워, 앞 요청이 끝난 뒤 최소 간격을 지키고 보낸다 — 앞 요청이 실패해도 다음은 이어진다. */
  const throttled = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(async () => {
      const wait = lastFinishedAt + minIntervalMs - now();
      if (wait > 0) await sleep(wait);
      try {
        return await task();
      } finally {
        lastFinishedAt = now();
      }
    });
    queue = run.catch(() => undefined);
    return run;
  };

  const get = (url: string): Promise<NamuwikiFetched> => {
    const path = url.slice(NAMUWIKI_ORIGIN.length);
    if (!url.startsWith(NAMUWIKI_ORIGIN) || !ALLOWED_PATH.test(path)) throw new NamuwikiInputError(`나무위키에서 허용하지 않는 경로입니다: ${path}`);
    return throttled(() => fetchHtml(url));
  };

  return {
    async search(rawQuery) {
      const query = rawQuery.trim();
      if (!query) throw new NamuwikiInputError('검색어가 비어 있습니다');
      if (query.length > MAX_QUERY_LENGTH) throw new NamuwikiInputError(`검색어는 ${MAX_QUERY_LENGTH}자 이내여야 합니다`);
      const key = `search:${query}`;
      const cached = recall<NamuwikiSearchHit[]>(key);
      if (cached.hit) return cached.value;
      const hits = parseSearchHtml((await get(`${NAMUWIKI_ORIGIN}/Search?q=${encodeURIComponent(query)}`)).text);
      remember(key, hits);
      return hits;
    },
    async page(rawTitle, pageOptions = {}) {
      const title = rawTitle.trim();
      if (!title || title.length > MAX_TITLE_LENGTH || /[\r\n]/.test(title)) throw new NamuwikiInputError('문서 제목이 올바르지 않습니다');
      const key = `page:${title}`;
      let full = recall<NamuwikiPage | null>(key);
      if (!full.hit) {
        let page: NamuwikiPage | null;
        try {
          const html = (await get(documentUrl(title))).text;
          page = { title, url: documentUrl(title), fetchedAt: new Date(now()).toISOString(), sections: parseDocumentHtml(html), license: NAMUWIKI_LICENSE };
        } catch (error) {
          if (error instanceof SourceFetchError && error.status === 404) page = null;
          else throw error;
        }
        remember(key, page);
        full = { hit: true, value: page };
      }
      const page = full.value;
      return page ? { ...page, sections: limitSections(page.sections, pageOptions.maxChars) } : null;
    },
  };
}

/** 프로세스 안에서 캐시·간격을 함께 쓰는 기본 클라이언트 — API 서버가 쓴다. */
let sharedClient: NamuwikiClient | undefined;
export function getNamuwikiClient(): NamuwikiClient {
  sharedClient ??= createNamuwikiClient();
  return sharedClient;
}
