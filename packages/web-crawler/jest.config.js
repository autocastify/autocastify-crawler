import baseConfig from '../../jest.config.js';

/** @type {import('jest').Config} */
export default {
  ...baseConfig,
  testPathIgnorePatterns: [
    ...baseConfig.testPathIgnorePatterns,
    '/__tests__/ai-integration/',
    '/__tests__/integration/',
  ],
  testTimeout: 50_000,
  forceExit: false,
  detectOpenHandles: true,
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        ...baseConfig.transform['^.+\\.ts$'][1],
        tsconfig: 'tsconfig.jest.json',
      },
    ],
  }
};
