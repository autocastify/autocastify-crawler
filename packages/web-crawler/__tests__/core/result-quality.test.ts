/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-04
 */
import { evaluateResultQuality } from '../../src/core/result-quality.js';
import type { CollectionConfig, CollectionResult } from '../../src/types/web-crawler.type.js';

const cell = (dataKey: string, dataValue: string | null) => ({ contentType: 'TEXT', dataName: dataKey, dataType: 'STRING', dataKey, dataValue }) as never;
const collection = (rows: Array<Record<string, string | null>>): CollectionResult =>
  ({
    dataName: '캘린더',
    dataKey: 'calendar',
    createdAt: new Date(),
    contentType: 'LIST',
    extractions: rows.map((row) => Object.entries(row).map(([key, value]) => cell(key, value))),
  }) as never;
const config = (quality?: CollectionConfig['quality']): CollectionConfig => ({ dataKey: 'calendar', quality }) as never;

describe('evaluateResultQuality', () => {
  it('값이 다 차 있으면 경고가 없다', () => {
    expect(evaluateResultQuality([collection([{ a: '1' }, { a: '2' }])], [config()])).toEqual({ warnings: [], violations: [] });
  });

  it('행이 0이면 설정 없이도 경고한다', () => {
    expect(evaluateResultQuality([collection([])], []).warnings).toEqual(['「캘린더」행이 0건이다']);
  });

  it('필드 빈 값 비율이 50%를 넘으면 경고한다(공백뿐인 값도 빈 값)', () => {
    const report = evaluateResultQuality([collection([{ a: '1', b: null }, { a: '2', b: ' ' }, { a: '3', b: 'x' }])], []);
    expect(report.warnings).toEqual(['「캘린더」b 필드가 3행 중 2행 비어 있다']);
  });

  it('정확히 50%는 경고하지 않는다', () => {
    expect(evaluateResultQuality([collection([{ a: null }, { a: 'x' }])], []).warnings).toEqual([]);
  });

  it('quality의 minRows·requiredFields·maxEmptyRatio를 따른다', () => {
    const report = evaluateResultQuality([collection([{ a: '1', b: null }])], [config({ minRows: 3, requiredFields: ['b'], maxEmptyRatio: 1 })]);
    expect(report.warnings).toEqual(['「캘린더」행이 1건으로 최소 3건에 못 미친다', '「캘린더」필수 필드 b가 1행 중 1행 비어 있다']);
  });

  it("onViolation이 'fail'이면 경고가 아니라 violations에 담는다", () => {
    const report = evaluateResultQuality([collection([])], [config({ onViolation: 'fail' })]);
    expect(report).toEqual({ warnings: [], violations: ['「캘린더」행이 0건이다'] });
  });
});
