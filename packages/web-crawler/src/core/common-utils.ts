/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import * as luxon from 'luxon';

/** resolveMaxConcurrency 공개 값을 제공한다. */
export const resolveMaxConcurrency = (values: Array<number | undefined>): number | undefined => {
  const positiveValues = values.filter((value): value is number => typeof value === 'number' && value > 0);
  if (positiveValues.length === 0) {
    return undefined;
  }

  return Math.min(...positiveValues);
};

/**
 * 문자열로 전달된 코드를 실행하는 함수
 * @param {string} code - 실행할 코드 (동기 또는 비동기)
 * @param {object} [context={}] - 코드에서 사용할 변수 컨텍스트 (기본값: 빈 객체)
 * @returns {Promise<any>} - 실행 결과를 Promise로 반환
 */
export const expressLang = async <T = unknown>(code: string, context: Record<string, unknown> = {}): Promise<T> => {
  // context의 키와 값을 분리
  const mergedContext = { luxon, ...context };
  const keys = Object.keys(mergedContext);
  const values = Object.values(mergedContext);

  // 코드에 await이 포함되어 있으면 async 함수로 생성
  if (code.includes('await')) {
    const asyncFunction = new Function(...keys, `return (async () => { ${code} })();`);
    return await asyncFunction(...values) as T; // 비동기로 실행
  }

  // 동기 코드로 실행
  const syncFunction = new Function(...keys, code);
  return syncFunction(...values) as T; // 동기로 실행
};

/** evaluateLang 공개 값을 제공한다. */
export const evaluateLang = <T = unknown>(code: string, context: Record<string, unknown> = {}): T => {
  const mergedContext = { luxon, ...context };
  const keys = Object.keys(mergedContext);
  const values = Object.values(mergedContext);

  const syncFunction = new Function(...keys, code);
  return syncFunction(...values) as T;
};

/** expressToCondition 공개 값을 제공한다. */
export const expressToCondition = (macroCondition?: string, args?: unknown): boolean => {
  if (macroCondition) {
    const conditionFunction = new Function('args', `return (${macroCondition});`);
    return Boolean(conditionFunction(args));
  }

  return false;
};

/** templateToValue 공개 값을 제공한다. */
export const templateToValue = (template?: string): string => {
  if (!template) {
    return '';
  }

  // 정규식을 사용해 `${}` 형식을 찾고 내부 값을 추출
  const regex = /\$\{([^}]+)\}/g;

  // `${}` 형식이 없으면 그대로 반환
  if (!regex.test(template)) {
    return template;
  }

  // `${}` 형식이 있으면 내부 표현식을 eval로 평가
  return template.replace(regex, (_match, expression) => eval(expression.trim()));
};

/** 오토스크롤 구현은 `@autocast/browser`가 소유한다. 기존 이름으로 재수출한다. */
export { scrollPageToBottom } from '@autocast/browser';

/** PageCheckResult 공개 계약을 정의한다. */
export interface PageCheckResult {
  url: string;
  exists: boolean;
  status?: number;
  error?: string;
}

async function checkPageExists(url: string): Promise<PageCheckResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000); // 5초 타임아웃

  try {
    const response = await fetch(url, {
      method: 'HEAD',
      signal: controller.signal,
    });

    return {
      url,
      exists: response.ok, // 200-299 상태 코드
      status: response.status,
    };
  } catch (error) {
    return {
      url,
      exists: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * URL 템플릿의 플레이스홀더를 치환합니다
 * @param template - 플레이스홀더를 포함한 URL 템플릿 (예: "https://example.com?page={page}")
 * @param variables - 치환할 변수 객체
 */
function replaceUrlTemplate(template: string, variables: Record<string, unknown>): string {
  return template.replaceAll(/{(\w+)}/g, (match, key) => {
    return variables[key] !== undefined ? String(variables[key]) : match;
  });
}

/**
 * 템플릿 문자열 방식으로 여러 페이지를 확인합니다
 * @param urlTemplate - URL 템플릿 (예: "https://example.com/posts?page={page}")
 * @param pageCount - 확인할 페이지 수
 * @param startPage - 시작 페이지 번호 (기본값: 1)
 */
export async function checkMultiplePages(
  urlTemplate: string,
  pageCount: number,
  startPage: number = 1
): Promise<PageCheckResult[]> {
  const urls: string[] = [];

  // URL 생성 - 템플릿 치환 방식
  for (let i = 0; i < pageCount; i++) {
    const pageNum = startPage + i;
    const url = replaceUrlTemplate(urlTemplate, { page: pageNum });
    urls.push(url);
  }

  console.log(`Checking ${urls.length} pages...`);
  const startTime = Date.now();

  // 모든 요청을 병렬로 실행
  const results = await Promise.all(urls.map(url => checkPageExists(url)));

  const endTime = Date.now();
  const duration = (endTime - startTime) / 1000;

  console.log(`\nCompleted in ${duration.toFixed(2)} seconds`);
  console.log(`Average: ${(duration / urls.length * 1000).toFixed(0)}ms per page`);

  return results;
}
