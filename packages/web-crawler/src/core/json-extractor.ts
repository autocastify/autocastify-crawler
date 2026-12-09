/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-04
 */
import type { CollectionConfig, ExtractionResult } from '../types/web-crawler.type.js';
import { createExtractionResult } from '../utils/extraction-result.util.js';
import { WebCrawlerConverterFactory, type WebCrawlerConverter } from './web-crawler-converter.class.js';

type PathStep = { kind: 'key'; key: string } | { kind: 'index'; index: number } | { kind: 'all' };

/** 경로 문법이 틀렸을 때 던진다. */
export class JsonPathError extends Error {
  override readonly name = 'JSON_PATH_INVALID';

  constructor(readonly path: string, detail: string) {
    super(`JSON 경로가 올바르지 않습니다: ${path} (${detail})`);
  }
}

/**
 * 작은 JSON 경로를 단계로 나눈다. 지원: `$` 루트(생략 가능), `.이름`, `['이름']`, `[숫자]`, `[*]`.
 * 필터·재귀(`..`)·슬라이스는 지원하지 않고 거절한다 — 조용히 다른 뜻으로 읽지 않는다.
 */
export function parseJsonPath(path: string): PathStep[] {
  const source = path.trim();
  if (source === '' || source === 'THIS') return [];
  let rest = source.startsWith('$') ? source.slice(1) : source.startsWith('.') || source.startsWith('[') ? source : `.${source}`;
  const steps: PathStep[] = [];
  while (rest.length > 0) {
    let match: RegExpMatchArray | null;
    if (rest.startsWith('..')) throw new JsonPathError(path, '재귀(..)는 지원하지 않습니다');
    if ((match = rest.match(/^\.([^.[\]\s]+)/))) {
      steps.push(match[1] === '*' ? { kind: 'all' } : { kind: 'key', key: match[1] });
    } else if ((match = rest.match(/^\[\*\]/))) {
      steps.push({ kind: 'all' });
    } else if ((match = rest.match(/^\[(\d+)\]/))) {
      steps.push({ kind: 'index', index: Number(match[1]) });
    } else if ((match = rest.match(/^\[(?:'([^']*)'|"([^"]*)")\]/))) {
      steps.push({ kind: 'key', key: match[1] ?? match[2] ?? '' });
    } else {
      throw new JsonPathError(path, `해석할 수 없는 부분: ${rest}`);
    }
    rest = rest.slice(match[0].length);
  }
  return steps;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** 경로에 맞는 값을 모두 돌려준다(없으면 빈 배열). */
export function evaluateJsonPath(root: unknown, path: string): unknown[] {
  let current: unknown[] = [root];
  for (const step of parseJsonPath(path)) {
    const next: unknown[] = [];
    for (const value of current) {
      if (step.kind === 'key') {
        if (isRecord(value) && Object.hasOwn(value, step.key)) next.push(value[step.key]);
      } else if (step.kind === 'index') {
        if (Array.isArray(value) && step.index < value.length) next.push(value[step.index]);
      } else if (Array.isArray(value)) {
        next.push(...value);
      } else if (isRecord(value)) {
        next.push(...Object.values(value));
      }
    }
    current = next;
  }
  return current;
}

/** 값을 글자로 바꾼다. 없음(null·undefined)은 빈 글자, 객체·배열은 JSON 글자. */
const stringify = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

const HTML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** 글자 값에 섞인 HTML 태그(`<b>`·`</b>`)를 걷고 흔한 엔티티를 푼다 — 검색 API가 강조 태그를 끼워 보내서다. 태그가 없으면 그대로다. */
export function stripHtmlTags(text: string): string {
  if (!/<\/?[a-zA-Z][^>]*>/.test(text)) return text;
  return text
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/&(#\d+|[a-z]+);/gi, (m, e: string) => (e.startsWith('#') ? String.fromCodePoint(Number(e.slice(1))) : (HTML_ENTITIES[e.toLowerCase()] ?? m)));
}

/** 컬렉션 경로에 맞는 항목들. 경로가 배열 하나를 가리키면(`$.data.items`) 그 원소들이 항목이다. */
export function selectJsonItems(root: unknown, path: string): unknown[] {
  const matches = evaluateJsonPath(root, path);
  return matches.length === 1 && Array.isArray(matches[0]) ? (matches[0] as unknown[]) : matches;
}

/** 글자 값만 태그를 걷는다 — 객체·배열을 JSON 글자로 낸 것은 건드리지 않는다. */
const stripValueTags = (value: unknown): string => (typeof value === 'string' ? stripHtmlTags(value) : stringify(value));

/** JSON 본문에서 컬렉션 하나를 뽑는다. 결과 모양은 HTML 추출과 같다(`ExtractionResult[][]`). */
export function extractJsonCollection(
  root: unknown,
  collection: CollectionConfig,
  converter: WebCrawlerConverter = new WebCrawlerConverterFactory(),
): ExtractionResult[][] {
  return selectJsonItems(root, collection.selector).map((item) =>
    collection.extractionSpecs.map((spec) => createExtractionResult(spec, stripValueTags(evaluateJsonPath(item, spec.selector)[0]), converter)),
  );
}
