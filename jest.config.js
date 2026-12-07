import { getTsconfig } from 'get-tsconfig';

const tsconfig = getTsconfig();

/** 패키지 이름(`@autocast/<이름>`)을 이 저장소의 `packages/<이름>/src`로 연결한다. 서브패스 export(`@autocast/crawler-kit/mcp-http`)도 같은 규칙이다. */
const generateModuleNameMapper = () => ({
  '^@autocast/([^/]+)/(.*)$': '<rootDir>../../packages/$1/src/$2',
  '^@autocast/([^/]+)$': '<rootDir>../../packages/$1/src',
  // `.js` 확장자로 쓴 ESM import를 `.ts` 소스로 푼다.
  '^(.+)\\.js$': ['$1.ts', '$1.js', '$1/index.ts', '$1/index.js', '$1'],
});

const tsJestOptions = {
  useESM: true,
  // 타입 검사는 `typecheck` 단계(tsc)가 한다 — 여기서는 변환만(`isolatedModules`) 한다.
  tsconfig: {
    ...tsconfig.config.compilerOptions,
    declaration: false,
    sourceMap: true,
    isolatedModules: true,
    // 🔴 `module: NodeNext`를 그대로 두면 isolatedModules 경로에서 ts-jest가 CommonJS로 낮추지 않아
    // "Cannot use import statement outside a module"로 깨진다. 빌드용 tsconfig는 그대로 NodeNext다.
    module: 'ESNext',
    // ts-jest가 moduleResolution을 Node10으로 강제하므로 NodeNext 전용 옵션과 충돌(TS5098)한다 — 끈다.
    resolvePackageJsonExports: undefined,
    resolvePackageJsonImports: undefined,
  },
};

/** @type {import('jest').Config} */
export default {
  verbose: true,
  testEnvironment: 'node',
  errorOnDeprecated: true,
  preset: 'ts-jest/presets/default-esm',
  extensionsToTreatAsEsm: ['.ts'],
  testRegex: '\\.(test|spec)\\.(js|mjs|ts)$',
  testPathIgnorePatterns: ['/dist/', '/node_modules/', '/__tests__/integration/', '\\.integration\\.test\\.ts$'],
  // 코어 수만큼 워커가 뜨지 않게 상한한다. 바꾸려면 `JEST_MAX_WORKERS`.
  maxWorkers: process.env.JEST_MAX_WORKERS ? Number(process.env.JEST_MAX_WORKERS) : 2,
  transform: {
    '^.+\\.ts$': ['ts-jest', tsJestOptions],
  },
  transformIgnorePatterns: ['node_modules/(?!(@autocast)/)'],
  moduleNameMapper: generateModuleNameMapper(),
  moduleFileExtensions: ['js', 'mjs', 'ts', 'json'],
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.d.ts'],
  resolver: undefined,
  moduleDirectories: ['node_modules', '<rootDir>/packages'],
  modulePaths: ['<rootDir>/packages'],
};
