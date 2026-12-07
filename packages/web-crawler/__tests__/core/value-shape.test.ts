/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { checkValueShapes, classifyValue, inferValueShapesFromTable, judgeCollections } from '../../src/core/value-shape.js';
import type { CollectionConfig, CollectionResult, ExtractionResult } from '../../src/types/web-crawler.type.js';

const row = (values: Record<string, string>): ExtractionResult[] =>
  Object.entries(values).map(([dataKey, dataValue]) => ({ dataKey, dataValue, dataName: dataKey, dataType: 'STRING', contentType: 'TEXT' }) as ExtractionResult);

describe('값 꼴', () => {
  it('값 하나의 꼴을 가른다', () => {
    expect(classifyValue('1,000원')).toBe('number');
    expect(classifyValue('2026-12-08')).toBe('date');
    expect(classifyValue('3분 전')).toBe('date');
    expect(classifyValue('https://a.com/x')).toBe('url');
    expect(classifyValue('사과')).toBe('text');
  });

  it('견본에서 뽑은 꼴로 같은 꼴은 통과하고 다른 꼴은 어긋난다', () => {
    const shapes = inferValueShapesFromTable([
      { name: '사과', price: '1,000원', link: 'https://a.com/1' },
      { name: '배', price: '2,500원', link: 'https://a.com/2' },
    ]);
    expect(shapes.price.kind).toBe('number');
    expect(shapes.link.kind).toBe('url');
    expect(checkValueShapes([row({ name: '감', price: '800원', link: 'https://a.com/3' })], shapes, '상품')).toEqual([]);
    const bad = checkValueShapes([row({ name: '감', price: '품절', link: 'https://a.com/3' }), row({ name: '귤', price: '준비중', link: 'https://a.com/4' })], shapes, '상품');
    expect(bad).toHaveLength(1);
    expect(bad[0]).toContain('price');
  });

  it('견본에 값이 있던 칸이 통째로 비면 어긋난 것이다', () => {
    const shapes = inferValueShapesFromTable([{ name: '사과' }, { name: '배' }]);
    expect(checkValueShapes([row({ name: '' }), row({ name: '' })], shapes, '상품')[0]).toContain('비었다');
  });

  it('0행은 꼴 검사를 꺼도 실패다', () => {
    const configs = [{ dataKey: 'p', valueShapes: undefined }] as unknown as CollectionConfig[];
    const empty = [{ dataKey: 'p', dataName: '상품', extractions: [] }] as unknown as CollectionResult[];
    expect(judgeCollections(empty, configs, false)).toEqual(['「상품」행이 0건이다']);
  });
});
