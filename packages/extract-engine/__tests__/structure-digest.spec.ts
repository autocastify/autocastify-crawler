/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { PageSnapshot } from '../src/engine/snapshot.js';
import { digestSnapshot, renderStructureDigest } from '../src/worker/structure-digest.js';

const paragraphs = Array.from(
  { length: 12 },
  (_, index) => `<p>본문 ${index}번째 문단이다. 컨테이너 판정에 쓸 만큼 충분히 긴 서술을 담는다.</p>`,
).join('');

const links = Array.from({ length: 12 }, (_, index) => `<li><a href="/a/${index}">추천 기사 ${index} 제목이 여기에 온다</a></li>`).join('');

const snapshot = (html: string): PageSnapshot => ({
  id: 'sample',
  requestedUrl: 'https://news.test/article/1',
  finalUrl: 'https://news.test/article/1',
  statusCode: 200,
  redirectChain: [],
  html,
  capturedAt: '2026-09-05T00:00:00Z',
});

describe('digestSnapshot', () => {
  it('본문 컨테이너를 글자수·링크비율과 함께 낸다 — 이 셋이면 고를 수 있다', () => {
    const digest = digestSnapshot(
      snapshot(`<html><head><meta property="og:title" content="제목"></head><body>
        <div class="wrap"><section class="article-body">${paragraphs}</section>
        <ul class="more">${links}</ul></div></body></html>`),
    );

    const body = digest.containers.find((row) => row.selector.includes('article-body'));
    expect(body).toBeDefined();
    expect(body!.linkDensity).toBe(0);
    expect(body!.paragraphs).toBe(12);
    expect(digest.title).toBe('제목');
  });

  it('부모-자식이 같은 텍스트를 담으면 가장 안쪽만 남긴다 — 래퍼 체인이 표를 채우면 후보가 묻힌다', () => {
    const digest = digestSnapshot(
      snapshot(`<html><body><div class="a"><div class="b"><div class="c"><section class="article-body">${paragraphs}</section></div></div></div></body></html>`),
    );

    const sameLength = digest.containers.filter((row) => row.textLength === digest.containers[0]!.textLength);
    expect(sameLength).toHaveLength(1);
    expect(sameLength[0]!.selector).toContain('article-body');
  });

  it('반복 행 그룹을 행 selector와 개수로 낸다', () => {
    const rows = Array.from(
      { length: 10 },
      (_, index) => `<tr><td>${index + 1}</td><td>게임 이름 ${index}</td><td>${1000 + index}</td></tr>`,
    ).join('');
    const digest = digestSnapshot(snapshot(`<html><body><div><table><tbody>${rows}</tbody></table></div></body></html>`));

    expect(digest.rowGroups[0]?.count).toBe(10);
    expect(digest.rowGroups[0]?.selector).toContain('tr');
  });

  it('🔴 노이즈를 걷어낸 뒤의 DOM에서 만든다 — 실행도 같은 DOM이라 selector가 그대로 통한다', () => {
    const digest = digestSnapshot(
      snapshot(`<html><body><nav>${links}</nav><div><section class="article-body">${paragraphs}</section></div></body></html>`),
    );

    expect(digest.containers.some((row) => row.selector.includes('nav'))).toBe(false);
  });

  it('표로 옮기면 사람이 읽을 수 있다', () => {
    const digest = digestSnapshot(
      snapshot(`<html><body><div><section class="article-body">${paragraphs}</section></div></body></html>`),
    );

    const rendered = renderStructureDigest(digest);
    expect(rendered).toContain('| selector |');
    expect(rendered).toContain('article-body');
  });
});
