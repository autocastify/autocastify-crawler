/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { outboundFetch } from '@autocast/crawler-kit';
import type { CollectionResult, ExtractionResult, ExtractionSpec, WebCrawlerConfig } from '@autocast/web-crawler';

/** 파일 하나의 상한이다. 넘으면 받다가 멈추고 실패로 적는다. */
export const DOWNLOAD_MAX_BYTES = 50 * 1024 * 1024;

/** 브라우저 프로필에서 꺼낸 쿠키 한 개다(받을 주소에 맞는지 거르는 데 필요한 것만). */
export interface ProfileCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
}

/** 받은 파일 하나의 결과다. */
export interface DownloadedFile {
  sourceUrl: string;
  /** 받은 파일의 로컬 경로. 실패면 빈 문자열. */
  localPath: string;
  bytes: number;
  sha256: string;
  error?: string;
  /** 이 파일 주소가 들어 있던 칸의 dataKey. */
  column?: string;
}

/** 쿠키가 이 주소에 붙는 쿠키인가(도메인·경로·secure). */
export function cookieMatches(cookie: ProfileCookie, url: URL): boolean {
  const domain = cookie.domain.replace(/^\./, '').toLowerCase();
  const host = url.hostname.toLowerCase();
  if (host !== domain && !host.endsWith(`.${domain}`)) return false;
  if (cookie.secure && url.protocol !== 'https:') return false;
  return url.pathname.startsWith(cookie.path || '/');
}

/** `download`가 켜진 `FILE`·`IMAGE` 칸의 dataKey를 모은다(중첩 포함). */
export function downloadKeys(config: WebCrawlerConfig): Set<string> {
  const keys = new Set<string>();
  const walk = (specs: ExtractionSpec[] | undefined): void => {
    for (const spec of specs ?? []) {
      if (spec.download === true && (spec.contentType === 'FILE' || spec.contentType === 'IMAGE')) keys.add(spec.dataKey);
      walk(spec.extractionSpecs);
    }
  };
  for (const collection of config.collectionConfigs) walk(collection.extractionSpecs);
  return keys;
}

function fileNameFor(url: URL): string {
  const ext = extname(url.pathname).replace(/[^\w.]/g, '').slice(0, 12);
  return `${createHash('sha1').update(url.href).digest('hex').slice(0, 16)}${ext}`;
}

/** 파일 하나를 받아 `dir` 아래에 쓴다. 상한을 넘기면 실패. */
async function downloadOne(sourceUrl: string, dir: string, cookies: ProfileCookie[], maxBytes: number): Promise<DownloadedFile> {
  const failed = (error: string): DownloadedFile => ({ sourceUrl, localPath: '', bytes: 0, sha256: '', error });
  let url: URL;
  try {
    url = new URL(sourceUrl);
  } catch {
    return failed('주소가 아니다');
  }
  const cookie = cookies.filter((c) => cookieMatches(c, url)).map((c) => `${c.name}=${c.value}`).join('; ');
  try {
    const response = await outboundFetch(url, { headers: { ...(cookie ? { cookie } : {}), referer: url.origin } });
    if (!response.ok || response.body === null) return failed(`HTTP ${response.status}`);
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (declared > maxBytes) return failed(`상한(${maxBytes}바이트)을 넘는다`);
    mkdirSync(dir, { recursive: true });
    const localPath = join(dir, fileNameFor(url));
    const hash = createHash('sha256');
    let bytes = 0;
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > maxBytes) throw new Error(`상한(${maxBytes}바이트)을 넘는다`);
        hash.update(chunk);
        controller.enqueue(chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body.pipeThrough(counter) as never), createWriteStream(localPath));
    return { sourceUrl, localPath, bytes, sha256: hash.digest('hex') };
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error));
  }
}

/**
 * 결과의 `download` 칸 주소로 파일을 받아 행에 덧붙인다 — 원래 주소는 `<dataKey>` 칸에(절대 주소로), 로컬 경로는 `<dataKey>_localPath` 칸에,
 * 실패하면 `<dataKey>_downloadError` 칸에 사유를 적는다. 같은 주소는 한 번만 받는다.
 *
 * 🔴 같은 프로필의 로그인 그대로 받는다 — `cookies`로 받을 주소에 맞는 쿠키만 붙인다.
 * 파일을 못 받아도 수집은 실패시키지 않는다(그 칸에 사유만 남는다).
 */
export async function downloadFiles(input: {
  config: WebCrawlerConfig;
  results: CollectionResult[];
  baseUrl: string;
  dir: string;
  cookies: ProfileCookie[];
  maxBytes?: number;
}): Promise<DownloadedFile[]> {
  const keys = downloadKeys(input.config);
  if (keys.size === 0) return [];
  const done = new Map<string, DownloadedFile>();
  const maxBytes = input.maxBytes ?? DOWNLOAD_MAX_BYTES;

  for (const collection of input.results) {
    for (const row of collection.extractions) {
      const extra: ExtractionResult[] = [];
      for (const cell of row) {
        const value = cell.dataValue?.trim();
        if (!keys.has(cell.dataKey) || !value) continue;
        let absolute: string;
        try {
          absolute = new URL(value, input.baseUrl).href;
        } catch {
          absolute = value;
        }
        cell.dataValue = absolute;
        let file = done.get(absolute);
        if (file === undefined) {
          file = { ...(await downloadOne(absolute, input.dir, input.cookies, maxBytes)), column: cell.dataKey };
          done.set(absolute, file);
        }
        extra.push({ contentType: 'TEXT', dataName: `${cell.dataName} 로컬 경로`, dataType: 'STRING', dataKey: `${cell.dataKey}_localPath`, dataValue: file.localPath });
        if (file.error !== undefined) extra.push({ contentType: 'TEXT', dataName: `${cell.dataName} 받기 오류`, dataType: 'STRING', dataKey: `${cell.dataKey}_downloadError`, dataValue: file.error });
      }
      row.push(...extra);
    }
  }
  return [...done.values()];
}
