/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-04
 */
import type { CollectionConfig, CollectionResult, ExtractionResult } from '../types/web-crawler.type.js';

/** 기본 규칙: 필드의 빈 값 비율이 이 값을 넘으면 경고한다. */
export const DEFAULT_MAX_EMPTY_RATIO = 0.5;

/** 결과 품질 평가 — `warnings`는 저장하는 경고, `violations`는 `onViolation: 'fail'`인 컬렉션이 어긴 것이다. */
export interface ResultQualityReport {
  warnings: string[];
  violations: string[];
}

const isEmpty = (item: ExtractionResult): boolean => item.dataValue === null || item.dataValue === undefined || item.dataValue.trim() === '';

/**
 * 수집 결과의 품질을 평가한다. 설정 없이도 도는 기본 규칙(행이 0이면 경고, 필드별 빈 값 비율이 50% 초과면 경고)에
 * 컬렉션별 `quality`(최소 행 수·필수 필드·빈 값 비율 상한)를 더한다. `onViolation: 'fail'`인 컬렉션이 어긴 것은
 * 경고 대신 `violations`에 담긴다 — 실패로 다룰지는 호출자(API 서비스)가 정한다.
 */
export function evaluateResultQuality(collections: CollectionResult[], configs: CollectionConfig[]): ResultQualityReport {
  const report: ResultQualityReport = { warnings: [], violations: [] };

  for (const collection of collections) {
    const quality = configs.find((config) => config.dataKey === collection.dataKey)?.quality;
    const target = quality?.onViolation === 'fail' ? report.violations : report.warnings;
    const label = collection.dataName || collection.dataKey;
    const rows = collection.extractions;

    if (rows.length === 0) {
      target.push(`「${label}」행이 0건이다`);
      continue;
    }
    if (quality?.minRows !== undefined && rows.length < quality.minRows) {
      target.push(`「${label}」행이 ${rows.length}건으로 최소 ${quality.minRows}건에 못 미친다`);
    }

    const maxEmptyRatio = quality?.maxEmptyRatio ?? DEFAULT_MAX_EMPTY_RATIO;
    const empties = new Map<string, number>();
    for (const row of rows) {
      for (const item of row) empties.set(item.dataKey, (empties.get(item.dataKey) ?? 0) + (isEmpty(item) ? 1 : 0));
    }
    for (const [key, empty] of empties) {
      if (empty / rows.length > maxEmptyRatio) target.push(`「${label}」${key} 필드가 ${rows.length}행 중 ${empty}행 비어 있다`);
    }

    for (const key of quality?.requiredFields ?? []) {
      const missing = rows.filter((row) => {
        const item = row.find((candidate) => candidate.dataKey === key);
        return item === undefined || isEmpty(item);
      }).length;
      if (missing > 0) target.push(`「${label}」필수 필드 ${key}가 ${rows.length}행 중 ${missing}행 비어 있다`);
    }
  }

  return report;
}
