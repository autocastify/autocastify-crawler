/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { DocumentTable } from '../../src/index.js';
import { markdownKvFormatter } from '../../src/utils/markdown-kv-formatter.util.js';

describe('markdownKvFormatter', () => {
  it('should convert DocumentTable to markdown-kv format', () => {
    const documentTable: DocumentTable = {
      headers: [
        { name: '제목', key: 'title', contentType: 'STRING' },
        { name: '가격', key: 'price', contentType: 'NUMBER' },
        { name: '재고', key: 'inStock', contentType: 'BOOLEAN' },
      ],
      data: [
        { title: '상품1', price: 10000, inStock: true },
        { title: '상품2', price: 20000, inStock: false },
      ],
    };

    const result = markdownKvFormatter(documentTable);

    const expected = `## row 1
- 제목: 상품1
- 가격: 10000
- 재고: true

## row 2
- 제목: 상품2
- 가격: 20000
- 재고: false
`;

    expect(result).toBe(expected);
  });

  it('should wrap content field in block format', () => {
    const documentTable: DocumentTable = {
      headers: [
        { name: '제목', key: 'title', contentType: 'STRING' },
        { name: '본문', key: 'content', contentType: 'STRING' },
      ],
      data: [
        {
          title: '뉴스 제목',
          content: '이것은 긴 본문 내용입니다.\n여러 줄로 구성되어 있습니다.\n\n단락도 포함됩니다.',
        },
      ],
    };

    const result = markdownKvFormatter(documentTable);

    const expected = `## row 1
- 제목: 뉴스 제목
- 본문:
<<<
이것은 긴 본문 내용입니다.
여러 줄로 구성되어 있습니다.

단락도 포함됩니다.
>>>
`;

    expect(result).toBe(expected);
  });

  it('should handle multiple rows with content field', () => {
    const documentTable: DocumentTable = {
      headers: [
        { name: '제목', key: 'title', contentType: 'STRING' },
        { name: '본문', key: 'content', contentType: 'STRING' },
      ],
      data: [
        { title: '첫번째 기사', content: '첫번째 본문 내용' },
        { title: '두번째 기사', content: '두번째 본문 내용' },
      ],
    };

    const result = markdownKvFormatter(documentTable);

    const expected = `## row 1
- 제목: 첫번째 기사
- 본문:
<<<
첫번째 본문 내용
>>>

## row 2
- 제목: 두번째 기사
- 본문:
<<<
두번째 본문 내용
>>>
`;

    expect(result).toBe(expected);
  });

  it('should handle null content field', () => {
    const documentTable: DocumentTable = {
      headers: [
        { name: '제목', key: 'title', contentType: 'STRING' },
        { name: '본문', key: 'content', contentType: 'STRING' },
      ],
      data: [{ title: '제목만 있음', content: null }],
    };

    const result = markdownKvFormatter(documentTable);

    const expected = `## row 1
- 제목: 제목만 있음
- 본문:
<<<
null
>>>
`;

    expect(result).toBe(expected);
  });

  it('should handle mixed fields with content', () => {
    const documentTable: DocumentTable = {
      headers: [
        { name: '제목', key: 'title', contentType: 'STRING' },
        { name: '가격', key: 'price', contentType: 'NUMBER' },
        { name: '본문', key: 'content', contentType: 'STRING' },
        { name: '활성', key: 'active', contentType: 'BOOLEAN' },
      ],
      data: [
        {
          title: '상품명',
          price: 50000,
          content: '상세 설명\n여러 줄',
          active: true,
        },
      ],
    };

    const result = markdownKvFormatter(documentTable);

    const expected = `## row 1
- 제목: 상품명
- 가격: 50000
- 본문:
<<<
상세 설명
여러 줄
>>>
- 활성: true
`;

    expect(result).toBe(expected);
  });

  it('should handle null values correctly', () => {
    const documentTable: DocumentTable = {
      headers: [
        { name: '제목', key: 'title', contentType: 'STRING' },
        { name: '설명', key: 'description', contentType: 'STRING' },
      ],
      data: [
        { title: '상품1', description: null },
        { title: '상품2', description: undefined },
      ],
    };

    const result = markdownKvFormatter(documentTable);

    expect(result).toContain('- 설명: null');
  });

  it('should throw error for empty data array', () => {
    const documentTable: DocumentTable = {
      headers: [{ name: '제목', key: 'title', contentType: 'STRING' }],
      data: [],
    };

    expect(() => markdownKvFormatter(documentTable)).toThrow('Invalid document table');
  });

  it('should throw error for null documentTable', () => {
    expect(() => markdownKvFormatter(null as unknown as DocumentTable)).toThrow('Invalid document table');
  });

  it('should format NUMBER type correctly', () => {
    const documentTable: DocumentTable = {
      headers: [{ name: '가격', key: 'price', contentType: 'NUMBER' }],
      data: [{ price: 12345 }],
    };

    const result = markdownKvFormatter(documentTable);

    expect(result).toContain('- 가격: 12345');
  });

  it('should format BOOLEAN type correctly', () => {
    const documentTable: DocumentTable = {
      headers: [
        { name: '활성', key: 'active', contentType: 'BOOLEAN' },
        { name: '비활성', key: 'inactive', contentType: 'BOOLEAN' },
      ],
      data: [{ active: true, inactive: false }],
    };

    const result = markdownKvFormatter(documentTable);

    expect(result).toContain('- 활성: true');
    expect(result).toContain('- 비활성: false');
  });

  it('should handle zero as valid number', () => {
    const documentTable: DocumentTable = {
      headers: [{ name: '값', key: 'value', contentType: 'NUMBER' }],
      data: [{ value: 0 }],
    };

    const result = markdownKvFormatter(documentTable);

    expect(result).toContain('- 값: 0');
  });

  it('should handle false as valid boolean', () => {
    const documentTable: DocumentTable = {
      headers: [{ name: '체크', key: 'checked', contentType: 'BOOLEAN' }],
      data: [{ checked: false }],
    };

    const result = markdownKvFormatter(documentTable);

    expect(result).toContain('- 체크: false');
  });
});
