/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { buildPlan, toPlanDigest } from '../src/engine/extraction-plan.js';
import type { FieldPlan } from '../src/engine/extraction-plan.js';
import { producedKeys, readOutputSchema, resolveColumns } from '../src/engine/output-schema.js';
import type { OutputSchema } from '../src/engine/output-schema.js';

const schema: OutputSchema = {
  rationale: '기존 설정의 소비 계약에 맞춘 이름',
  columns: [
    { key: 'name', name: '종목명', from: 'title' },
    { key: 'price', name: '현재가', from: 'field1' },
  ],
};

const fields: readonly FieldPlan[] = [
  {
    fieldType: 'ROW',
    key: 'rows',
    chosen: { strategy: 'SELECTOR', confidence: 0.9, rationale: '반복 시그니처', instruction: { selector: 'tbody > tr' } },
    alternatives: [],
    runtimeAi: false,
  },
];

describe('출력 스키마 — 이름 계약', () => {
  it('스키마가 없으면 엔진 키가 그대로 나간다 — 안 붙인 대상의 동작을 바꾸지 않는다', () => {
    const { columns, missing } = resolveColumns(['title', 'link', 'field1']);

    expect(columns.map((column) => column.key)).toEqual(['title', 'link', 'field1']);
    expect(columns.every((column) => !column.named)).toBe(true);
    expect(missing).toEqual([]);
  });

  it('🔴 스키마에 없는 키를 버리지 않는다 — 엔진이 더 낸 열이 영영 사라진다', () => {
    const { columns } = resolveColumns(['title', 'field1', 'field2'], schema);

    expect(columns.map((column) => `${column.key}<-${column.from}`)).toEqual([
      'name<-title',
      'price<-field1',
      'field2<-field2',
    ]);
  });

  it('🔴 계약이 요구하는데 안 나온 출처를 빈 칸으로 채우지 않고 목록으로 낸다', () => {
    const { columns, missing } = resolveColumns(['title'], schema);

    expect(columns.map((column) => column.key)).toEqual(['name']);
    expect(missing).toEqual(['field1']);
  });

  it('행이 있으면 행의 열을 처음 나온 순서대로 모은다 — 행마다 열이 다를 수 있다', () => {
    const keys = producedKeys({
      rows: [{ fields: { title: 'ㄱ', field1: '1' } }, { fields: { title: 'ㄴ', field2: '2' } }],
    });

    expect(keys).toEqual(['title', 'field1', 'field2']);
  });
});

describe('출력 스키마 — 검증', () => {
  it('근거가 없으면 거절한다 — 이름을 왜 그렇게 정했는지 없으면 사람이 고칠 수 없다', () => {
    expect(readOutputSchema({ outputSchema: { columns: schema.columns, rationale: '  ' } })).toContain('rationale');
  });

  it('🔴 엔진이 낼 수 없는 출처를 미리 막는다 — 저장 뒤에 드러나면 조용히 빈 칸이 된다', () => {
    const result = readOutputSchema({
      outputSchema: { rationale: '테스트', columns: [{ key: 'x', from: 'summary' }] },
    });

    expect(result).toContain('엔진이 내지 않는 출처');
  });

  it('같은 열 이름을 두 번 쓰면 거절한다', () => {
    const result = readOutputSchema({
      outputSchema: {
        rationale: '테스트',
        columns: [
          { key: 'price', from: 'field1' },
          { key: 'price', from: 'field2' },
        ],
      },
    });

    expect(result).toContain('같은 열 이름');
  });

  it('스키마가 없으면 undefined다 — 없는 것이 정상이다', () => {
    expect(readOutputSchema({ fields: [] })).toBeUndefined();
  });
});

describe('출력 스키마 — 다이제스트', () => {
  it('🔴 스키마가 없으면 예전과 똑같은 값이 나온다 — 그 시점 이전과의 회귀 추적이 끊기면 안 된다', () => {
    expect(toPlanDigest(fields)).toBe(toPlanDigest(fields, undefined));
  });

  it('🔴 이름이 바뀌면 다이제스트가 바뀐다 — 무엇이 바뀌어 결과가 달라졌는지 이어야 한다', () => {
    const before = buildPlan({ fingerprint: 'f', fields, createdBy: 'test', now: new Date(0) });
    const after = buildPlan({ fingerprint: 'f', fields, createdBy: 'test', now: new Date(0), outputSchema: schema });

    expect(after.digest).not.toBe(before.digest);
    expect(after.outputSchema).toEqual(schema);
  });
});
