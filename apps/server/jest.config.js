import baseConfig from '../../jest.config.js';

/** @type {import('jest').Config} */
export default {
  ...baseConfig,
  // 패키지 이름을 `packages/<이름>/src`로 잇는 매핑은 루트 설정이 `<rootDir>../../packages`로 푼다 — 이 앱은 `apps/server`라 같은 깊이다.
  testTimeout: 30_000,
};
