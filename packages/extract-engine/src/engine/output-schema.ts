/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import type { GoldenAnswer } from '../corpus/golden.js';

/**
 * 엔진이 내는 필드 키 중 **역할이 고정된 것**.
 *
 * 🔴 **이름을 바꿔도 역할은 따라가야 한다.** `link`를 `기사주소`로 바꿨다고 후속 수집이 그
 * 칸을 못 알아보면 이름을 바꾼 대가로 기능이 죽는다 — 소비 계약은 `from`(출처)으로 역할을
 * 정하고 `key`(이름)로 표시만 바꾼다.
 */
export const ROLE_FIELDS = ['title', 'link', 'publishedAt', 'body'] as const;

/** 행에서 순서대로 붙는 값 필드 이름. 사이트 이름을 알 수 없어 역할로만 부른다. */
const POSITIONAL_FIELD = /^field([1-9]\d*)$/u;

/**
 * 소비 계약의 열 하나.
 *
 * 🔴 **이것이 "대체의 실제 관문"이다.** 엔진 값이 더 정확해도 소비 파이프라인은 `symbol`·
 * `change` 같은 **열 이름**에 의존하므로, 이름을 잇는 규칙이 없으면 갈아탈 수 없다
 *
 */
export interface OutputColumn {
  /** 소비자가 쓰는 열 이름. 크롤러에서는 `ExtractionResult.dataKey`가 된다. */
  readonly key: string;
  /** 사람이 보는 이름. 없으면 `key`를 쓴다. */
  readonly name?: string;
  /** 이 열을 채울 엔진 필드 키. `title`·`link`·`publishedAt`·`body` 또는 `field1..N` */
  readonly from: string;
}

/**
 * 계획이 내는 값의 **이름 계약**.
 *
 * 🔴 **값을 바꾸지 않는다. 이름만 잇는다.** 기존 설정의 Converter는 `+5,500`을 부호와 숫자로
 * **쪼개는** 일을 하는데, 그 변환까지 여기서 흉내 내면 두 방식의 값이 어느 단계에서 갈렸는지
 * 알 수 없게 된다 — 엔진은 원본을 온전히 내고 파생은 소비 측에서 한다는 결정을 지킨다.
 *
 * 🔴 **선별(필터)도 여기 두지 않는다.** 계획은 **지문 하나에 하나**뿐이라, 같은 페이지를
 * 서로 다른 조건으로 쓰는 두 소비자가 생기는 순간 담을 자리가 없다 — 선별은 소비자 설정이
 * 소유한다(크롤러의 `filterSpecs`).
 */
export interface OutputSchema {
  readonly columns: readonly OutputColumn[];
  /** 이 이름들을 누가 왜 정했는가. 근거가 없으면 사람이 고칠 수 없다. */
  readonly rationale: string;
}

/** 스키마를 실제 결과에 맞춰 푼 열. */
export interface ResolvedColumn {
  readonly key: string;
  readonly name: string;
  /** 값을 읽어올 엔진 필드 키 */
  readonly from: string;
  /** 스키마가 이름을 지어 준 열인가. `false`면 스키마에 없어 원래 키로 나가는 열이다. */
  readonly named: boolean;
}

/** 스키마를 푼 결과. */
export interface ResolvedOutput {
  readonly columns: readonly ResolvedColumn[];
  /**
   * 스키마가 요구했는데 이번 결과에 없던 출처.
   *
   * 🔴 **빈 칸으로 채워 내보내지 않는다.** 계약에 있는 열이 조용히 비면 소비 측은 "값이
   * 없는 날"과 "계획이 깨진 날"을 구분하지 못한다 — 목록으로 내보내 호출자가 판정하게 한다.
   */
  readonly missing: readonly string[];
}

/** 값에서 실제로 나온 필드 키를 처음 나온 순서대로 모은다. */
export function producedKeys(values: GoldenAnswer): readonly string[] {
  // 🔴 목록인지 문서인지는 **행 필드의 유무**로 가른다. 개수로 가르면 선별 조건이 아무것도
  // 남기지 않은 목록이 문서로 둔갑한다.
  const rows = values.rows;
  if (rows !== undefined) {
    const keys: string[] = [];
    for (const row of rows) {
      for (const key of Object.keys(row.fields)) {
        if (!keys.includes(key)) {
          keys.push(key);
        }
      }
    }
    return keys;
  }

  return (['title', 'publishedAt', 'body'] as const).filter((key) => values[key] !== undefined);
}

/**
 * 스키마를 이번 결과의 키에 맞춰 푼다.
 *
 * 🔴 **스키마에 없는 키를 버리지 않는다.** 엔진은 설정 방식보다 열을 더 내는 일이 흔하고
 * (인베스팅 트렌딩에서 고가·저가 열이 더 나왔다) 버리면 그 정보가 영영 사라진다 — 소비자는
 * 이름으로 고르므로 남은 열이 방해가 되지 않는다.
 */
export function resolveColumns(keys: readonly string[], schema?: OutputSchema): ResolvedOutput {
  if (schema === undefined) {
    return { columns: keys.map((key) => ({ key, name: key, from: key, named: false })), missing: [] };
  }

  const available = new Set(keys);
  const columns: ResolvedColumn[] = [];
  const missing: string[] = [];
  const taken = new Set<string>();

  for (const column of schema.columns) {
    if (!available.has(column.from)) {
      missing.push(column.from);
      continue;
    }
    columns.push({ key: column.key, name: column.name ?? column.key, from: column.from, named: true });
    taken.add(column.from);
  }

  for (const key of keys) {
    if (!taken.has(key)) {
      columns.push({ key, name: key, from: key, named: false });
    }
  }

  return { columns, missing };
}

/**
 * 계획 후보에서 출력 스키마를 꺼내 검증한다.
 *
 * 문자열을 돌려주면 거절 사유다 — 관문이 그대로 시도 이력에 남긴다.
 */
export function readOutputSchema(raw: unknown): OutputSchema | undefined | string {
  const value = (raw as { outputSchema?: unknown } | null)?.outputSchema;
  if (value === undefined || value === null) {
    return undefined;
  }

  const schema = value as Partial<OutputSchema>;
  if (typeof schema.rationale !== 'string' || schema.rationale.trim().length === 0) {
    return 'outputSchema.rationale이 비어 있다 — 이름을 왜 그렇게 정했는지 없으면 사람이 고칠 수 없다';
  }
  if (!Array.isArray(schema.columns) || schema.columns.length === 0) {
    return 'outputSchema.columns가 비어 있다';
  }

  const seen = new Set<string>();
  for (const column of schema.columns as readonly Partial<OutputColumn>[]) {
    if (typeof column.key !== 'string' || column.key.trim().length === 0) {
      return 'outputSchema.columns[].key가 비어 있다';
    }
    if (seen.has(column.key)) {
      return `outputSchema에 같은 열 이름이 두 번 있다: ${column.key}`;
    }
    seen.add(column.key);

    if (typeof column.from !== 'string' || column.from.length === 0) {
      return `${column.key}: from이 비어 있다`;
    }
    // 🔴 엔진이 낼 수 없는 출처를 미리 막는다. 저장된 뒤에 드러나면 실행에서 조용히 빈 칸이 된다.
    if (!(ROLE_FIELDS as readonly string[]).includes(column.from) && !POSITIONAL_FIELD.test(column.from)) {
      return `${column.key}: 엔진이 내지 않는 출처다 (${column.from}) — ${ROLE_FIELDS.join(' · ')} 또는 field1..N`;
    }
    if (column.name !== undefined && typeof column.name !== 'string') {
      return `${column.key}: name은 문자열이어야 한다`;
    }
  }

  return { columns: schema.columns as readonly OutputColumn[], rationale: schema.rationale };
}
