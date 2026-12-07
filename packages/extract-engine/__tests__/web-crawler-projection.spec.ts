/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { ExtractionPlan, FieldPlan } from '../src/engine/extraction-plan.js';
import { buildPlan } from '../src/engine/extraction-plan.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';
import { projectToWebCrawlerConfig } from '../src/integration/web-crawler-projection.js';

const snapshot: PageSnapshot = {
  id: 'sample',
  requestedUrl: 'https://news.test/article/1',
  finalUrl: 'https://news.test/article/1',
  statusCode: 200,
  redirectChain: [],
  html: '<html><body><section class="article-body"><p>본문</p></section></body></html>',
  capturedAt: '2026-09-05T00:00:00Z',
};

const field = (over: Partial<FieldPlan>): FieldPlan => ({
  fieldType: 'BODY',
  key: 'body',
  chosen: { strategy: 'SELECTOR', confidence: 0.9, rationale: '텍스트 밀도', instruction: { selector: 'section.article-body' } },
  alternatives: [],
  runtimeAi: false,
  ...over,
});

const plan = (fields: readonly FieldPlan[]): ExtractionPlan =>
  buildPlan({ fingerprint: 'news.test/article/#@abcd', fields, createdBy: 'test', now: new Date('2026-09-05T00:00:00Z') });

describe('projectToWebCrawlerConfig', () => {
  it('본문 selector를 그대로 옮긴다', () => {
    const { config } = projectToWebCrawlerConfig(plan([field({})]), snapshot);
    const spec = config.collectionConfigs[0]!.extractionSpecs.find((candidate) => candidate.dataKey === 'body');

    expect(spec?.selector).toBe('section.article-body');
    // 🔴 TEXT는 한 덩어리라 문단 경계가 사라진다.
    expect(spec?.contentType).toBe('HTML');
  });

  it('🔴 컬렉션 노드는 문서 뿌리다 — body로 두면 head의 메타데이터에 닿지 못한다', () => {
    const { config } = projectToWebCrawlerConfig(plan([field({})]), snapshot);

    expect(config.collectionConfigs[0]!.selector).toBe('html');
  });

  it('메타데이터 필드는 마지막 [attr]로 값을 짚는다 — 그래야 content를 읽는다', () => {
    const titleField = field({ fieldType: 'TITLE', key: 'title', chosen: { strategy: 'STRUCTURAL_HEURISTIC', confidence: 0.95, rationale: '메타', instruction: { source: 'metadata' } } });
    const { config } = projectToWebCrawlerConfig(plan([titleField, field({})]), snapshot);
    const spec = config.collectionConfigs[0]!.extractionSpecs.find((candidate) => candidate.dataKey === 'title');

    expect(spec?.selector).toMatch(/\[content\]$/u);
    expect(spec?.attributeSelectorMode).toBe('SELF');
  });

  it('🔴 옮기지 못한 것을 함께 낸다 — 조용히 버리면 이 투영의 산출물이 사라진다', () => {
    const { losses } = projectToWebCrawlerConfig(plan([field({})]), snapshot);
    const reasons = losses.map((loss) => loss.what);

    expect(reasons.some((what) => what.includes('신뢰도'))).toBe(true);
    expect(reasons.some((what) => what.includes('근거'))).toBe(true);
    expect(reasons.some((what) => what.includes('다이제스트'))).toBe(true);
    expect(reasons.some((what) => what.includes('블록 배열'))).toBe(true);
  });

  it('🔴 반복 행은 정적 selector로 표현할 수 없다는 것을 손실로 남긴다', () => {
    const rowField = field({ fieldType: 'ROW', key: 'rows', chosen: { strategy: 'SELECTOR', confidence: 0.9, rationale: '반복', instruction: { selector: 'tr' } } });
    const { config, losses } = projectToWebCrawlerConfig(plan([rowField]), snapshot);

    expect(config.collectionConfigs[0]!.extractionSpecs).toHaveLength(0);
    expect(losses.some((loss) => loss.what.includes('동적 셀 매핑'))).toBe(true);
  });

  it('대안 후보가 있으면 그것도 손실로 센다 — 사람이 콘솔에서 고를 대상이 사라진다', () => {
    const withAlternatives = field({
      alternatives: [{ strategy: 'SELECTOR', confidence: 0.7, rationale: '2순위', instruction: { selector: '#alt' } }],
    });
    const { losses } = projectToWebCrawlerConfig(plan([withAlternatives]), snapshot);

    expect(losses.some((loss) => loss.what.includes('대안 후보'))).toBe(true);
  });
});
