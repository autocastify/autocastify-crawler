/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import type { CollectionConfig, CollectionResult, ExtractionResult } from '../types/web-crawler.type.js';

/** 값의 꼴 종류다. */
export type ValueShapeKind = 'text' | 'number' | 'date' | 'url';

/** 칸 하나의 값 꼴 — 설정을 만들 때 본 견본 행에서 뽑아 설정에 남기고, 수집마다 대조한다. */
export interface ValueShape {
  kind: ValueShapeKind;
  /** 비어 있지 않은 값의 글자 수 하한·상한. */
  minLength: number;
  maxLength: number;
  /** 견본에서 허용한 빈 값 비율(0~1). */
  maxEmptyRatio: number;
}

/** 수집 하나의 칸별 값 꼴(`dataKey` → 꼴). */
export type ValueShapes = Record<string, ValueShape>;

/** 꼴이 어긋난 값의 비율이 이를 넘으면 어긋난 것으로 본다(한두 행 예외는 넘긴다). */
export const SHAPE_MISMATCH_TOLERANCE = 0.3;

const NUMBER = /^[+\-−]?(?:[₩$€¥])?\s*\d[\d,]*(?:\.\d+)?\s*(?:%|원|₩|KRW|USD|명|건|개|회|배|만|억|[KMB])?$/i;
const DATE = [
  /^\d{4}\s*[-./년]\s*\d{1,2}\s*[-./월]\s*\d{1,2}/,
  /^\d{2}\s*[-./]\s*\d{1,2}\s*[-./]\s*\d{1,2}/,
  /^\d{1,2}\s*[-./]\s*\d{1,2}(\s|$)/,
  /^\d{1,2}:\d{2}/,
  /^\d+\s*(?:초|분|시간|일|주|개월|달|년)\s*전/,
  /^(?:어제|오늘|방금)/,
];
const URL_LIKE = /^(?:https?:)?\/\/\S+$|^\/\S*$/;

const isEmpty = (item: ExtractionResult | undefined): boolean => item === undefined || item.dataValue === null || item.dataValue === undefined || item.dataValue.trim() === '';

/** 값 하나가 어떤 꼴인지 본다. */
export function classifyValue(value: string): ValueShapeKind {
  const text = value.trim();
  if (URL_LIKE.test(text)) return 'url';
  if (DATE.some((pattern) => pattern.test(text))) return 'date';
  if (NUMBER.test(text)) return 'number';
  return 'text';
}

function columns(rows: ExtractionResult[][]): Map<string, (ExtractionResult | undefined)[]> {
  const byKey = new Map<string, (ExtractionResult | undefined)[]>();
  const keys = new Set<string>();
  for (const row of rows) for (const item of row) keys.add(item.dataKey);
  for (const key of keys) byKey.set(key, rows.map((row) => row.find((item) => item.dataKey === key)));
  return byKey;
}

/**
 * 견본 행에서 칸별 값 꼴을 뽑는다 — 설정을 만들 때 시험 수집(`crawler_crawl_try`)이 이 값을 돌려주고, 설정이 `valueShapes`로 남긴다.
 * 종류는 비어 있지 않은 값의 80% 이상이 같을 때만 정하고, 아니면 `text`다. 글자 수 범위는 견본 값보다 넉넉히 잡는다.
 */
export function inferValueShapes(rows: ExtractionResult[][]): ValueShapes {
  const shapes: ValueShapes = {};
  for (const [key, items] of columns(rows)) {
    const values = items.filter((item) => !isEmpty(item)).map((item) => (item!.dataValue as string).trim());
    if (values.length === 0) continue;
    const counts = new Map<ValueShapeKind, number>();
    for (const value of values) counts.set(classifyValue(value), (counts.get(classifyValue(value)) ?? 0) + 1);
    const [top, topCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    const lengths = values.map((value) => value.length);
    const emptyRatio = (items.length - values.length) / items.length;
    shapes[key] = {
      kind: topCount / values.length >= 0.8 ? top : 'text',
      minLength: Math.floor(Math.min(...lengths) / 2),
      maxLength: Math.max(...lengths) * 2 + 10,
      maxEmptyRatio: Math.min(1, Math.round((emptyRatio + 0.3) * 100) / 100),
    };
  }
  return shapes;
}

/** 표 꼴 행(칸 → 값, 시험 수집 결과)에서 칸별 값 꼴을 뽑는다. */
export function inferValueShapesFromTable(data: readonly Record<string, unknown>[]): ValueShapes {
  const rows = data.map((row) =>
    Object.entries(row).map(([dataKey, value]) => ({ dataKey, dataValue: value === null || value === undefined ? null : String(value) }) as ExtractionResult),
  );
  return inferValueShapes(rows);
}

/** 수집 결과의 칸별 값 꼴을 설정에 남긴 꼴과 대조해 어긋난 것을 글로 돌려준다. 어긋남이 없으면 빈 목록. */
export function checkValueShapes(rows: ExtractionResult[][], shapes: ValueShapes, label: string): string[] {
  const problems: string[] = [];
  if (rows.length === 0) return problems;
  const cols = columns(rows);
  for (const [key, shape] of Object.entries(shapes)) {
    const items = cols.get(key) ?? rows.map(() => undefined);
    const values = items.filter((item) => !isEmpty(item)).map((item) => (item!.dataValue as string).trim());
    const emptyRatio = (items.length - values.length) / items.length;
    if (emptyRatio > shape.maxEmptyRatio) {
      problems.push(`「${label}」${key} 칸이 ${items.length}행 중 ${items.length - values.length}행 비었다(견본 기준 ${Math.round(shape.maxEmptyRatio * 100)}% 이하)`);
      continue;
    }
    if (values.length === 0) continue;
    const wrongKind = shape.kind === 'text' ? [] : values.filter((value) => classifyValue(value) !== shape.kind);
    if (wrongKind.length / values.length > SHAPE_MISMATCH_TOLERANCE) {
      problems.push(`「${label}」${key} 칸의 값 꼴이 ${shape.kind}이어야 하는데 ${values.length}건 중 ${wrongKind.length}건이 다르다(예: ${JSON.stringify(wrongKind[0].slice(0, 40))})`);
      continue;
    }
    const wrongLength = values.filter((value) => value.length < shape.minLength || value.length > shape.maxLength);
    if (wrongLength.length / values.length > SHAPE_MISMATCH_TOLERANCE) {
      problems.push(`「${label}」${key} 칸의 글자 수가 ${shape.minLength}~${shape.maxLength}자를 벗어난 값이 ${values.length}건 중 ${wrongLength.length}건이다(예: ${wrongLength[0].length}자)`);
    }
  }
  return problems;
}

/** 수집 결과가 성공인지 가린다 — 0행이거나 값 꼴이 어긋나면 성공이 아니다. 문제가 없으면 빈 목록. */
export function judgeCollections(collections: CollectionResult[], configs: CollectionConfig[], shapeCheck = true): string[] {
  const problems: string[] = [];
  for (const collection of collections) {
    const label = collection.dataName || collection.dataKey;
    const rows = collection.extractions;
    if (rows.length === 0) {
      problems.push(`「${label}」행이 0건이다`);
      continue;
    }
    const shapes = configs.find((config) => config.dataKey === collection.dataKey)?.valueShapes;
    if (shapeCheck && shapes !== undefined) problems.push(...checkValueShapes(rows, shapes, label));
  }
  return problems;
}
