/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { ContentType, DataType, DefaultWebCrawlerResultTransformer, ExtractionResult } from '../../src/index.js';

describe('WebCrawlerResultTransformer', () => {
  const mockExtractionResult: ExtractionResult[][] = [
    [
      {
        contentType: 'TEXT' as ContentType,
        dataName: 'Title',
        dataType: 'STRING' as DataType,
        dataKey: 'title',
        dataValue: 'Sample Title',
      },
      {
        contentType: 'TEXT' as ContentType,
        dataName: 'Price',
        dataType: 'NUMBER' as DataType,
        dataKey: 'price',
        dataValue: '100',
      },
      {
        contentType: 'TEXT' as ContentType,
        dataName: 'Available',
        dataType: 'BOOLEAN' as DataType,
        dataKey: 'available',
        dataValue: 'true',
      },
    ],
    [
      {
        contentType: 'TEXT' as ContentType,
        dataName: 'Title',
        dataType: 'STRING' as DataType,
        dataKey: 'title',
        dataValue: 'Another Title',
      },
      {
        contentType: 'TEXT' as ContentType,
        dataName: 'Price',
        dataType: 'NUMBER' as DataType,
        dataKey: 'price',
        dataValue: '200',
      },
      {
        contentType: 'TEXT' as ContentType,
        dataName: 'Available',
        dataType: 'BOOLEAN' as DataType,
        dataKey: 'available',
        dataValue: 'false',
      },
    ],
  ];

  describe('process', () => {
    it('creates document table with correct headers and data', () => {
      const transformer = new DefaultWebCrawlerResultTransformer();

      const result = transformer.process(mockExtractionResult);

      // 헤더 검증
      expect(result?.headers).toHaveLength(3);
      expect(result?.headers[0]).toEqual({
        name: 'title',
        key: 'title',
        contentType: 'TEXT',
      });
      expect(result?.headers[1]).toEqual({
        name: 'price',
        key: 'price',
        contentType: 'TEXT',
      });
      expect(result?.headers[2]).toEqual({
        name: 'available',
        key: 'available',
        contentType: 'TEXT',
      });

      // 데이터 검증
      expect(result?.data).toHaveLength(2);
      expect(result?.data[0]).toEqual({
        title: 'Sample Title',
        price: 100,
        available: true,
      });
      expect(result?.data[1]).toEqual({
        title: 'Another Title',
        price: 200,
        available: false,
      });
    });

    it('handles empty extraction arrays in data', () => {
      const dataWithEmptyExtraction: ExtractionResult[][] = [];

      const transformer = new DefaultWebCrawlerResultTransformer();
      const result = transformer.process(dataWithEmptyExtraction);
      expect(result).toBeNull();
    });

    it('handles null/undefined dataValue correctly', () => {
      const dataWithNullValues: ExtractionResult[][] = [
        [
          {
            contentType: 'TEXT' as ContentType,
            dataName: 'Title',
            dataType: 'STRING' as DataType,
            dataKey: 'title',
            dataValue: undefined, // undefined value
          },
          {
            contentType: 'TEXT' as ContentType,
            dataName: 'Price',
            dataType: 'NUMBER' as DataType,
            dataKey: 'price',
            dataValue: '', // empty string
          },
        ],
      ];

      const transformer = new DefaultWebCrawlerResultTransformer();
      const result = transformer.process(dataWithNullValues);
      expect(result?.data[0]).toEqual({
        title: null,
        price: null,
      });
    });
  });

  describe('convertValue', () => {
    let transformer: DefaultWebCrawlerResultTransformer;
    let transformerInternals: {
      convertValue(value: string, type: string): unknown;
      createTableHeaders(column: ExtractionResult[] | null): unknown[];
    };

    beforeEach(() => {
      transformer = new DefaultWebCrawlerResultTransformer();
      transformerInternals = transformer as unknown as typeof transformerInternals;
    });

    it('converts NUMBER type correctly', () => {
      expect(transformerInternals.convertValue('123', 'NUMBER')).toBe(123);
      expect(transformerInternals.convertValue('45.67', 'NUMBER')).toBe(45.67);
    });

    it('converts BOOLEAN type correctly', () => {
      expect(transformerInternals.convertValue('true', 'BOOLEAN')).toBe(true);
      expect(transformerInternals.convertValue('TRUE', 'BOOLEAN')).toBe(true);
      expect(transformerInternals.convertValue('false', 'BOOLEAN')).toBe(false);
      expect(transformerInternals.convertValue('FALSE', 'BOOLEAN')).toBe(false);
      expect(transformerInternals.convertValue('anything', 'BOOLEAN')).toBe(false);
    });

    it('converts STRING type correctly', () => {
      expect(transformerInternals.convertValue('hello', 'STRING')).toBe('hello');
      expect(transformerInternals.convertValue('123', 'STRING')).toBe('123');
    });

    it('defaults to STRING for unknown types', () => {
      expect(transformerInternals.convertValue('test', 'UNKNOWN')).toBe('test');
      expect(transformerInternals.convertValue('test', '')).toBe('test');
    });
  });

  describe('createTableHeaders', () => {
    let transformer: DefaultWebCrawlerResultTransformer;
    let createTableHeaders: (column: ExtractionResult[] | null) => Array<Record<string, unknown>>;

    beforeEach(() => {
      transformer = new DefaultWebCrawlerResultTransformer();
      createTableHeaders = (
        transformer as unknown as {
          createTableHeaders(column: ExtractionResult[] | null): Array<Record<string, unknown>>;
        }
      ).createTableHeaders.bind(transformer);
    });

    it('creates headers from extraction result', () => {
      const headers = createTableHeaders(mockExtractionResult[0]);

      expect(headers).toHaveLength(3);
      expect(headers[0]).toEqual({
        name: 'title',
        key: 'title',
        contentType: 'TEXT',
      });
    });

    it('returns empty array for null or empty input', () => {
      expect(createTableHeaders(null)).toEqual([]);
      expect(createTableHeaders([])).toEqual([]);
    });
  });

  describe('documentTable getter', () => {
    it('returns documentTable when data exists', () => {
      const transformer = new DefaultWebCrawlerResultTransformer();

      expect(() => transformer.process(mockExtractionResult)).not.toThrow();
      expect(transformer.process(mockExtractionResult)).toBeDefined();
    });
  });
});
