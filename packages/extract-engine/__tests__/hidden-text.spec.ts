/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { HIDDEN_ATTRIBUTE } from '@autocast/browser';
import { StructuralExtractor } from '../src/strategies/structural-extractor.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';

function snapshotOf(html: string): PageSnapshot {
  return {
    id: 'hidden-text',
    requestedUrl: 'https://example.test/list',
    finalUrl: 'https://example.test/list',
    statusCode: 200,
    redirectChain: [],
    html,
    capturedAt: '2026-09-06T00:00:00.000Z',
  };
}

/** 목록 판정에 필요한 최소 행 수를 채운 픽스처. */
function listHtml(options: { readonly hiddenAttribute: boolean }): string {
  const mark = options.hiddenAttribute ? ` ${HIDDEN_ATTRIBUTE}="1"` : '';
  const row = (index: number) => `
    <li>
      <a href="/article/${index}"><span class="blind"${mark}>새 창 열림</span>기사 제목 ${index}번입니다</a>
      <span>${index}시간 전</span>
      <span>기사 요약이 여기에 길게 들어간다 ${index}. ${'요약 문장을 충분히 채워 껍데기 판정을 피한다. '.repeat(4)}</span>
    </li>`;

  return `<html><head><title>목록</title></head><body>
    <div class="skip"><h1 class="blind"${mark}>스킵네비게이션</h1></div>
    <header><h1 class="logo">사이트이름</h1></header>
    <main><ul>${[1, 2, 3, 4, 5, 6, 7, 8].map(row).join('')}</ul></main>
  </body></html>`;
}

describe('화면에 안 보이는 문구', () => {
  it('🔴 캡처가 표시해 준 요소의 글자를 값에서 걷어낸다', async () => {
    const outcome = await new StructuralExtractor().extract(snapshotOf(listHtml({ hiddenAttribute: true })));

    const first = outcome.values.rows?.[0];
    expect(first?.fields['title']).toBe('기사 제목 1번입니다');
    expect(JSON.stringify(outcome.values.rows)).not.toContain('새 창 열림');
  });

  it('표시가 없는 옛 스냅샷에서는 아무것도 지우지 않는다 — 있는 것만 걷어낸다', async () => {
    const outcome = await new StructuralExtractor().extract(snapshotOf(listHtml({ hiddenAttribute: false })));

    // 🔴 옛 표본의 결과를 바꾸지 않는다는 것이 이 계약의 핵심이다. 바꾸면 기준선이 통째로 흔들린다.
    expect(outcome.values.rows?.[0]?.fields['title']).toContain('새 창 열림');
  });
});

describe('제목 후보에서 사이트 골격을 뺀다', () => {
  it('🔴 숨김 표제(스킵네비게이션)와 머리글 로고를 제목으로 잡지 않는다', async () => {
    const outcome = await new StructuralExtractor().extract(snapshotOf(listHtml({ hiddenAttribute: true })));

    expect(outcome.values.title).not.toBe('스킵네비게이션');
    expect(outcome.values.title).not.toBe('사이트이름');
    expect(outcome.values.title).toBe('목록');
  });

  it('⚠️ 본문 안의 `<header>`에 있는 제목은 그대로 쓴다 — 시맨틱 마크업의 정석이다', async () => {
    const html = `<html><head><title>기사 - 언론사</title></head><body>
      <header><h1 class="logo">언론사</h1></header>
      <article><header><h1>진짜 기사 제목</h1></header>
        <div><p>${'본문 문단이 충분히 길어야 본문 컨테이너로 잡힌다. '.repeat(30)}</p></div>
      </article>
    </body></html>`;

    const outcome = await new StructuralExtractor().extract(snapshotOf(html));

    expect(outcome.values.title).toBe('진짜 기사 제목');
  });
});
