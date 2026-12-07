/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import * as luxon from 'luxon';
import { expressLang } from '../../src/core/common-utils.js';

describe('expressLang with luxon context', () => {
  it('should evaluate code using luxon.DateTime', async () => {
    const result = await expressLang(`
      return luxon.DateTime.fromObject({ year: 2024, month: 5, day: 30 }).toFormat("yyyyLLdd");
    `);

    expect(result).toBe('20240530');
  });

  it('should work even with async/await code using luxon', async () => {
    const result = await expressLang(`
      const now = luxon.DateTime.now();
      await new Promise(res => setTimeout(res, 10));
      return now.toFormat("yyyy-MM-dd");
    `);

    // 결과가 지금 날짜 문자열인지 확인
    expect(result).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('should allow access to custom context along with luxon', async () => {
    const result = await expressLang(
      `
        // dateStr: "7월 21일" -> 20250721
        const match = dateStr.match(/(\\d{1,2})월\\s*(\\d{1,2})일/);
        if (!match) throw new Error('format error');
        const [, month, day] = match;
        return luxon.DateTime.fromObject({
          year: luxon.DateTime.now().year,
          month: Number(month),
          day: Number(day),
        }).toFormat('yyyyLLdd');
      `,
      { dateStr: '7월 21일' }
    );

    // 연도는 실행 연도를 그대로 씀
    const now = luxon.DateTime.now().toFormat('yyyy');
    expect(result).toBe(`${now}0721`);
  });

  it('should throw if code throws', async () => {
    await expect(
      expressLang('throw new Error("fail")')
    ).rejects.toThrow('fail');
  });
});
