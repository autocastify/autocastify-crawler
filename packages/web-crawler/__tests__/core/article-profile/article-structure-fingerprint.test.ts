/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-17
 */
import { describe, expect, it } from '@jest/globals';
import {
  articleStructureSimilarity,
  createArticleStructureFingerprint,
} from '../../../src/core/article-profile/article-structure-fingerprint.js';

describe('article structure fingerprint', () => {
  it('내용과 속성이 달라도 태그 구조가 같으면 동일한 fingerprint를 만든다', () => {
    const first = createArticleStructureFingerprint('<main><article id="a"><h1>첫 기사</h1><p>본문</p></article></main>');
    const second = createArticleStructureFingerprint('<main><article id="b"><h1>다른 기사</h1><p>새 본문</p></article></main>');
    expect(first).toBe(second);
    expect(articleStructureSimilarity(first, second)).toBe(1);
  });

  it('기사와 갤러리 레이아웃은 낮은 구조 유사도로 구분한다', () => {
    const article = createArticleStructureFingerprint('<main><article><header><h1>x</h1></header><p>a</p><p>b</p></article></main>');
    const gallery = createArticleStructureFingerprint('<div><ul><li><img></li><li><img></li><li><img></li></ul><aside><nav></nav></aside></div>');
    expect(articleStructureSimilarity(article, gallery)).toBeLessThan(0.85);
  });
});
