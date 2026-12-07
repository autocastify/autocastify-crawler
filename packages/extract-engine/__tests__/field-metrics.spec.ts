/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { GoldenRow, TextBlock } from '../src/corpus/golden.js';
import { scoreBlocks, scoreDate, scoreExact, scoreRows, scoreSet } from '../src/metrics/field-metrics.js';

const blocks = (...texts: string[]): TextBlock[] => texts.map((text) => ({ text }));

describe('scoreExact', () => {
  it('NBSP·제로폭 문자만 다른 제목은 일치로 본다 — 추출 오류가 아닌 차이를 오차로 잡지 않는다', () => {
    expect(scoreExact('정부,\u00A0내년\u200B 예산 확정', '정부, 내년 예산 확정')).toBe(true);
  });

  it('실제 글자가 다르면 불일치다', () => {
    expect(scoreExact('내년 예산 확정', '내년 예산 부결')).toBe(false);
  });

  it('한쪽만 없으면 불일치, 둘 다 없으면 일치 — 값이 없는 것과 못 뽑은 것을 구분한다', () => {
    expect(scoreExact(undefined, '제목')).toBe(false);
    expect(scoreExact(undefined, undefined)).toBe(true);
  });
});

describe('scoreDate', () => {
  it('표기가 달라도 같은 시각이면 일치다 — 날짜는 표기가 아니라 값으로 비교한다', () => {
    expect(scoreDate('2026-09-01T09:12:00+09:00', '2026-09-01T00:12:00Z')).toBe(true);
  });

  it('정답이 파싱되지 않으면 불일치다 — 코퍼스 결함을 통과시켜 숨기지 않는다', () => {
    expect(scoreDate('2026-09-01T00:12:00Z', '작성일 미상')).toBe(false);
  });
});

describe('scoreBlocks', () => {
  it('광고 블록이 섞이면 recall은 그대로고 precision만 떨어진다 — 혼입과 누락이 갈려 보여야 한다', () => {
    const score = scoreBlocks(blocks('본문 첫 문단', '본문 둘째 문단', '[광고] 지금 신청하세요'), blocks('본문 첫 문단', '본문 둘째 문단'));

    expect(score.recall).toBe(1);
    expect(score.precision).toBeCloseTo(2 / 3);
    expect(score.falsePositives).toBe(1);
  });

  it('본문 뒷부분이 잘리면 precision은 그대로고 recall만 떨어진다', () => {
    const score = scoreBlocks(blocks('본문 첫 문단'), blocks('본문 첫 문단', '본문 둘째 문단'));

    expect(score.precision).toBe(1);
    expect(score.recall).toBeCloseTo(1 / 2);
    expect(score.falseNegatives).toBe(1);
  });

  it('같은 문단이 두 번 나오는데 한 번만 뽑으면 누락으로 잡는다 — 중복을 집합으로 접지 않는다', () => {
    const score = scoreBlocks(blocks('반복되는 안내문'), blocks('반복되는 안내문', '반복되는 안내문'));

    expect(score.falseNegatives).toBe(1);
    expect(score.recall).toBeCloseTo(1 / 2);
  });
});

describe('scoreSet', () => {
  it('정답에도 없고 추출에도 없으면 만점이다 — 첨부 없는 정상 페이지가 평균을 깎지 않는다', () => {
    const score = scoreSet(undefined, undefined);

    expect(score.f1).toBe(1);
  });

  it('없는 첨부를 뽑아내면 오탐으로 잡는다', () => {
    const score = scoreSet(['https://example.test/ad.pdf'], []);

    expect(score.falsePositives).toBe(1);
    expect(score.precision).toBe(0);
  });
});

describe('scoreRows', () => {
  it('30행이 1행으로 뭉개지면 행 수 불일치로 잡는다 — 반복 행 판정 실패는 필드 실패와 다르다', () => {
    const expected: GoldenRow[] = Array.from({ length: 30 }, (_, index) => ({
      fields: { title: `기사 ${index}`, rank: String(index + 1) },
    }));
    const actual: GoldenRow[] = [{ fields: { title: '기사 0', rank: '1' } }];

    const score = scoreRows(actual, expected);

    expect(score.countMatches).toBe(false);
    expect(score.actualCount).toBe(1);
    expect(score.expectedCount).toBe(30);
  });

  it('행 수는 맞는데 값이 틀리면 행 수는 통과하고 필드 점수만 떨어진다', () => {
    const score = scoreRows(
      [{ fields: { title: '기사 A', rank: '1' } }],
      [{ fields: { title: '기사 A', rank: '2' } }],
    );

    expect(score.countMatches).toBe(true);
    expect(score.fieldScore.f1).toBeLessThan(1);
  });
});

describe('scoreRows — 이름이 아니라 순서로 비교한다', () => {
  const row = (fields: Record<string, string | null>) => ({ fields });

  it('필드 이름이 달라도 값과 순서가 같으면 통과한다 — 그 이름은 계약이 아니다', () => {
    const actual = [row({ title: '게임', link: '/a', field1: '1', field2: '무료' })];
    const expected = [row({ title: '게임', link: '/a', fieldA: '1', fieldB: '무료' })];

    expect(scoreRows(actual, expected).fieldScore.f1).toBe(1);
  });

  it('정답에 빈 필드가 있어 이름이 건너뛰어도 순서가 같으면 통과한다', () => {
    // 정답 저작 도구가 `field2: cells[3]`를 비워 버리면 field1·field3·field4만 남는다.
    const actual = [row({ title: '게임', field1: '7', field2: '116,491', field3: '143,621' })];
    const expected = [row({ title: '게임', field1: '7', field3: '116,491', field4: '143,621' })];

    expect(scoreRows(actual, expected).fieldScore.f1).toBe(1);
  });

  it('🔴 값이 틀리면 그대로 틀린다 — 이름 조건을 뺐다고 값까지 느슨해지지 않는다', () => {
    const actual = [row({ title: '게임', field1: '1', field2: '유료' })];
    const expected = [row({ title: '게임', field1: '1', field2: '무료' })];

    expect(scoreRows(actual, expected).fieldScore.f1).toBeLessThan(1);
  });

  it('🔴 필드가 하나 더 늘면 그대로 틀린다 — 셀이 쪼개져 뒤가 밀리는 결함이 여기서 잡힌다', () => {
    const actual = [row({ title: '게임', field1: '1', field2: '-30%', field3: '₩ 22,400' })];
    const expected = [row({ title: '게임', field1: '1', field2: '-30%₩ 22,400' })];

    expect(scoreRows(actual, expected).fieldScore.f1).toBeLessThan(1);
  });

  it('🔴 순서가 뒤바뀌면 그대로 틀린다', () => {
    const actual = [row({ title: '게임', field1: '무료', field2: '1' })];
    const expected = [row({ title: '게임', field1: '1', field2: '무료' })];

    expect(scoreRows(actual, expected).fieldScore.f1).toBeLessThan(1);
  });

  it('🔴 title·link는 이름으로 비교한다 — 엔진이 판정하는 의미 있는 필드다', () => {
    const actual = [row({ title: '/a', link: '게임' })];
    const expected = [row({ title: '게임', link: '/a' })];

    expect(scoreRows(actual, expected).fieldScore.f1).toBeLessThan(1);
  });
});
