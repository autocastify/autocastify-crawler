/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { DateTimeConverter } from '../../src/core/web-crawler-converter.class.js';
import { DateTimeConverterSpec } from '../../src/types/web-crawler.type.js';

describe('DateTimeConverter', () => {
  const converter = new DateTimeConverter();

  test('한국 날짜 형식을 ISO 8601로 변환한다 (초 없음)', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'yyyy. MM. dd. HH:mm',
    };

    const result = converter.process(spec, '2025. 12. 31. 18:54');

    expect(result).toBe('2025-12-31T09:54:00Z');
  });

  test('한국 날짜 형식을 ISO 8601로 변환한다 (초 포함)', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'yyyy. MM. dd. HH:mm:ss',
    };

    const result = converter.process(spec, '2025. 12. 31. 18:54:30');

    expect(result).toBe('2025-12-31T09:54:30Z');
  });

  test('기본 포맷(yyyy-MM-dd HH:mm:ss)으로 파싱한다', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'yyyy-MM-dd HH:mm:ss',
    };

    const result = converter.process(spec, '2025-12-31 18:54:00');

    expect(result).toBe('2025-12-31T09:54:00Z');
  });

  test('yyyyMMdd 형식을 변환한다', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'yyyyMMdd HH:mm:ss',
    };

    const result = converter.process(spec, '20251231 18:54:30');

    expect(result).toBe('2025-12-31T09:54:30Z');
  });

  test('슬래시 구분자 형식을 변환한다', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'MM/dd/yyyy HH:mm',
    };

    const result = converter.process(spec, '12/31/2025 18:54');

    expect(result).toBe('2025-12-31T09:54:00Z');
  });

  test('타임존이 출력에 포함된다', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'yyyy-MM-dd HH:mm:ss',
    };

    const result = converter.process(spec, '2025-12-31 18:54:00');

    expect(result).toContain('T');
    expect(result).toMatch(/Z$/);
  });

  test('밀리초는 포함되지 않는다', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'yyyy-MM-dd HH:mm:ss',
    };

    const result = converter.process(spec, '2025-12-31 18:54:00');

    expect(result).not.toMatch(/\.\d{3}/);
  });

  test('초가 없는 입력은 00으로 표기된다', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'yyyy. MM. dd. HH:mm',
    };

    const result = converter.process(spec, '2025. 12. 31. 18:54');

    expect(result).toContain('09:54:00');
  });

  // 수정된 테스트: 에러 대신 원래 값 반환 검증
  test('잘못된 날짜 형식은 원래 값을 반환한다', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'yyyy-MM-dd HH:mm:ss',
    };

    const originalValue = '잘못된 날짜';
    const result = converter.process(spec, originalValue);

    expect(result).toBe(originalValue);
  });

  // 수정된 테스트: 에러 대신 원래 값 반환 검증
  test('형식과 맞지 않는 입력은 원래 값을 반환한다', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'yyyy-MM-dd',
    };

    const originalValue = '2025. 12. 31.';
    const result = converter.process(spec, originalValue);

    expect(result).toBe(originalValue);
  });

  test('자정(00:00:00)을 올바르게 처리한다', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'yyyy-MM-dd HH:mm:ss',
    };

    const result = converter.process(spec, '2025-12-31 00:00:00');

    expect(result).toBe('2025-12-30T15:00:00Z');
  });

  test('정오(12:00:00)를 올바르게 처리한다', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'yyyy-MM-dd HH:mm:ss',
    };

    const result = converter.process(spec, '2025-12-31 12:00:00');

    expect(result).toBe('2025-12-31T03:00:00Z');
  });

  test('23:59:59를 올바르게 처리한다', () => {
    const spec: DateTimeConverterSpec = {
      action: 'DATETIME',
      format: 'yyyy-MM-dd HH:mm:ss',
    };

    const result = converter.process(spec, '2025-12-31 23:59:59');

    expect(result).toBe('2025-12-31T14:59:59Z');
  });

  test('다양한 구분자를 지원한다', () => {
    const tests = [
      { format: 'yyyy-MM-dd HH:mm:ss', input: '2025-12-31 18:54:00' },
      { format: 'yyyy/MM/dd HH:mm:ss', input: '2025/12/31 18:54:00' },
      { format: 'yyyy. MM. dd. HH:mm:ss', input: '2025. 12. 31. 18:54:00' },
    ];

    tests.forEach(({ format, input }) => {
      const spec: DateTimeConverterSpec = { action: 'DATETIME', format };
      const result = converter.process(spec, input);
      expect(result).toBe('2025-12-31T09:54:00Z');
    });
  });
});
