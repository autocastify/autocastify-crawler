/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-16
 */
import { describe, expect, it } from '@jest/globals';
import { createExtractionResult } from '../../src/utils/extraction-result.util.js';

describe('createExtractionResult discovery', () => {
  it('후속 링크 discovery 정책을 postProcessing에 보존한다', () => {
    const discovery = { enabled: true, profileType: 'NEWS_ARTICLE' as const, requiredFields: ['title', 'body'] as const };
    const result = createExtractionResult(
      {
        selector: 'a',
        contentType: 'LINK',
        dataName: 'link',
        dataType: 'STRING',
        dataKey: 'link',
        discovery: { ...discovery, requiredFields: [...discovery.requiredFields] },
      },
      'https://example.com/news/1',
      { process: (_spec, value) => value },
    );
    expect(result.postProcessing?.discovery).toEqual(discovery);
  });
});
