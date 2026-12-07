/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { DefaultPaginationPageNumbersProcessor } from '../../src/core/pagination-page-numbers-processor.class.js';
import { ExtractionResult } from '../../src/index.js';

describe('DefaultPaginationPageNumbersProcessor', () => {
  describe('create', () => {
    it('빈 배열인 경우 빈 배열을 반환한다', () => {
      const processor = new DefaultPaginationPageNumbersProcessor();
      const result = processor.create([]);
      expect(result).toEqual([]);
    });

    it('extractions[0]이 없는 경우 빈 배열을 반환한다', () => {
      const processor = new DefaultPaginationPageNumbersProcessor();
      const result = processor.create([undefined] as unknown as ExtractionResult[][]);
      expect(result).toEqual([]);
    });

    it('제공된 예시: 페이지 1과 +1 연산을 처리한다', () => {
      const processor = new DefaultPaginationPageNumbersProcessor();
      const extractions: ExtractionResult[][] = [
        [
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '1',
            dataValue: '1',
            contentType: 'TEXT',
          },
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '다음',
            dataValue: '+1',
            contentType: 'TEXT',
          },
        ],
      ];

      const result = processor.create(extractions);
      expect(result).toEqual([1, 2]);
    });

    it('연속된 더하기 연산을 처리한다', () => {
      const processor = new DefaultPaginationPageNumbersProcessor();
      const extractions: ExtractionResult[][] = [
        [
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '1',
            dataValue: '5',
            contentType: 'TEXT',
          },
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '다음',
            dataValue: '+2',
            contentType: 'TEXT',
          },
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '다다음',
            dataValue: '+1',
            contentType: 'TEXT',
          },
        ],
      ];

      const result = processor.create(extractions);
      expect(result).toEqual([5, 7, 8]);
    });

    it('빼기 연산을 처리한다', () => {
      const processor = new DefaultPaginationPageNumbersProcessor();
      const extractions: ExtractionResult[][] = [
        [
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '1',
            dataValue: '10',
            contentType: 'TEXT',
          },
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '이전',
            dataValue: '-3',
            contentType: 'TEXT',
          },
        ],
      ];

      const result = processor.create(extractions);
      expect(result).toEqual([10, 7]);
    });

    it('숫자가 아닌 값은 제외한다', () => {
      const processor = new DefaultPaginationPageNumbersProcessor();
      const extractions: ExtractionResult[][] = [
        [
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '1',
            dataValue: 'abc',
            contentType: 'TEXT',
          },
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '2',
            dataValue: '5',
            contentType: 'TEXT',
          },
        ],
      ];

      const result = processor.create(extractions);
      expect(result).toEqual([5]);
    });

    it('빈 문자열과 공백을 처리한다', () => {
      const processor = new DefaultPaginationPageNumbersProcessor();
      const extractions: ExtractionResult[][] = [
        [
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '1',
            dataValue: '',
            contentType: 'TEXT',
          },
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '2',
            dataValue: '   ',
            contentType: 'TEXT',
          },
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '3',
            dataValue: '3',
            contentType: 'TEXT',
          },
        ],
      ];

      const result = processor.create(extractions);
      expect(result).toEqual([0,0,3]);
    });

    it('dataValue가 undefined인 경우를 처리한다', () => {
      const processor = new DefaultPaginationPageNumbersProcessor();
      const extractions: ExtractionResult[][] = [
        [
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '1',
            dataValue: null,
            contentType: 'TEXT',
          },
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '2',
            dataValue: '2',
            contentType: 'TEXT',
          },
        ],
      ];

      const result = processor.create(extractions);
      expect(result).toEqual([0,2]);
    });

    it('복잡한 연산 시나리오를 처리한다', () => {
      const processor = new DefaultPaginationPageNumbersProcessor();
      const extractions: ExtractionResult[][] = [
        [
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '1',
            dataValue: '1',
            contentType: 'TEXT',
          },
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '다음',
            dataValue: '+4',
            contentType: 'TEXT',
          },
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '다다음',
            dataValue: '+2',
            contentType: 'TEXT',
          },
          {
            dataName: 'page',
            dataType: 'STRING',
            dataKey: 'page',
            dataOriginValue: '이전',
            dataValue: '-1',
            contentType: 'TEXT',
          },
        ],
      ];

      const result = processor.create(extractions);
      expect(result).toEqual([1, 5, 7, 6]);
    });
  });
});
