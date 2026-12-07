/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-12
 */

/**
 * URL 템플릿의 `${name}` 인자를 치환하고 안전하게 정규화한다.
 *
 * 🔴 **여기가 이 치환의 유일한 구현이다.** 원래 `@autocast/web-crawler`의
 * `utils/string.util.ts`에만 있었는데, 추출 엔진도 같은 템플릿을 받아야 하면서
 * 공용 자리로 올렸다 — 엔진은 `@autocast/web-crawler`를 import 할 수 없고
 * (`WebCrawlerConfig` 계약이 엔진 코어로 새어 들어온다), 복사하면 **같은 URL이 방식에
 * 따라 다른 주소로 해석돼** 두 분석 결과를 비교할 수 없게 된다.
 */
export const applyArgsToUrl = (urlTemplate: string, args?: Record<string, unknown>): string => {
  if (!args || Object.keys(args).length === 0) return urlTemplate;

  // 1. URL 디코딩 (이미 인코딩되어 있을 수 있음)
  let decodedUrl = urlTemplate;
  try {
    const urlObj = new URL(urlTemplate, 'http://localhost');
    const decodedSearch = decodeURIComponent(urlObj.search);
    decodedUrl = urlTemplate.replace(urlObj.search, decodedSearch);
  } catch {
    // 디코딩 실패하면 원본 사용
  }

  // 2. 템플릿 변수 치환만 수행
  let processedUrl = decodedUrl;

  Object.keys(args).forEach((key) => {
    const templatePattern = `\${${key}}`;

    if (decodedUrl.includes(templatePattern)) {
      const value = args[key];

      if (value !== null && value !== undefined) {
        const regex = new RegExp(`\\$\\{${key}\\}`, 'g');
        processedUrl = processedUrl.replace(regex, String(value));
      }
    }
  });

  // 3. URL 정규화 (인코딩)
  const base = 'http://localhost';
  const u = new URL(processedUrl, base);

  // 4. 결과 반환
  if (!/^(http|https):\/\//i.test(urlTemplate)) {
    return u.pathname + (u.search || '') + (u.hash || '');
  }
  return u.toString();
};

/**
 * URL 템플릿에 든 인자 이름을 순서대로, 중복 없이 뽑는다.
 *
 * 분석·미리보기 화면이 "무엇을 채워야 하는가"를 물어보려면 이 목록이 필요하다.
 */
export const extractUrlTemplateVariables = (urlTemplate: string): readonly string[] => {
  const names = urlTemplate.match(/\$\{([^}]+)\}/gu) ?? [];
  return [...new Set(names.map((token) => token.slice(2, -1)))];
};
