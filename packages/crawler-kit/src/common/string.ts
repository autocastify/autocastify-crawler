/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
/**
 * 문자열을 숫자로 변환
 * @param value - 변환할 문자열
 * @param defaultValue - 변환 실패 시 기본값
 * @returns 변환된 숫자 또는 기본값
 */
export function toNumber(value: string | undefined | null, defaultValue: number): number {
  if (value === undefined || value === null || value.trim() === '') {
    return defaultValue;
  }

  const parsed = Number(value);

  // Number.isNaN 사용 (더 안전함)
  return Number.isNaN(parsed) ? defaultValue : parsed;
}

/**
 * 문자열을 boolean으로 변환
 * @param value - 변환할 문자열
 * @param defaultValue - 변환 실패 시 기본값
 * @returns 변환된 boolean 또는 기본값
 */
export function toBoolean(value: string | undefined | null, defaultValue: boolean): boolean {
  if (value === undefined || value === null || value.trim() === '') {
    return defaultValue;
  }

  const normalized = value.toLowerCase().trim();

  // true로 인식
  if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on') {
    return true;
  }

  // false로 인식
  if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') {
    return false;
  }

  // 알 수 없는 값은 기본값
  return defaultValue;
}

/**
 * 문자열 반환 (빈 값 처리)
 * @param value - 변환할 문자열
 * @param defaultValue - 빈 값일 때 기본값
 * @returns 문자열 또는 기본값
 */
export function toString(value: string | undefined | null, defaultValue: string): string {
  if (value === undefined || value === null || value.trim() === '') {
    return defaultValue;
  }

  return value.trim();
}
