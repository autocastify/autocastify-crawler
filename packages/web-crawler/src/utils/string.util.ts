/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
/**
 * URL 템플릿의 인자를 치환하고 안전하게 정규화한다.
 *
 * 🔴 **구현은 `@autocast/crawler-kit`가 소유한다.** 추출 엔진도 같은 템플릿을 받아야 하는데 엔진은
 * 이 패키지를 import 할 수 없어 공용 자리로 올렸다 — 복사해 두면 **같은 URL이 방식에 따라
 * 다른 주소로 해석돼** 두 분석 결과의 비교가 성립하지 않는다. 이 재내보내기는 기존 호출
 * 5곳(`web-crawler-runtime`·`web-crawler-preview`·`pagination-web-crawler`·
 * `abstract-web-crawler-processor`)을 건드리지 않기 위한 것이다.
 *
 * 🔴 **배럴이 아니라 하위 경로로 가져온다.** 배럴은 `node:` 내장을 쓰는 모듈까지 끌고 와
 * 브라우저 번들 빌드가 깨진다.
 */
export { applyArgsToUrl } from '@autocast/crawler-kit/url-template';
