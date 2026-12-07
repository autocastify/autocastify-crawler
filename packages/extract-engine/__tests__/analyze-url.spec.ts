/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-12
 */
import { readdir } from 'node:fs/promises';
import { analyzeSnapshot, toOnDemandEntryId } from '../src/analyze/analyze-url.js';
import { resolveCorpusDir } from '../src/store/store-paths.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';

const FILLER = '기사 본문을 충분히 길게 채워 껍데기 판정을 피한다. '.repeat(30);

function snapshotOf(options: {
  readonly html: string;
  readonly requested?: string;
  readonly final?: string;
}): PageSnapshot {
  const requested = options.requested ?? 'https://news.test/article/1';
  return {
    id: 'analyze-url',
    requestedUrl: requested,
    finalUrl: options.final ?? requested,
    statusCode: 200,
    redirectChain: [],
    html: options.html,
    capturedAt: '2026-09-12T00:00:00.000Z',
  };
}

/** 기사형 — 제목·발행시각·본문이 다 있다. */
const ARTICLE_HTML = `<html><head>
  <title>추출 엔진이 설정 분석을 대체한다</title>
  <meta property="og:title" content="추출 엔진이 설정 분석을 대체한다" />
  <meta property="article:published_time" content="2026-09-12T01:02:03+09:00" />
</head><body>
  <nav>메뉴 · 로그인 · 구독</nav>
  <article><p>${FILLER}</p><p>${FILLER}</p></article>
  <aside class="related">관련기사 묶음</aside>
  <footer>회사 소개</footer>
</body></html>`;

/**
 * 목록형 — 균일한 행이 반복된다.
 *
 * ⚠️ 전체 글자 수가 `MIN_PAGE_TEXT`(400)를 넘어야 한다 — 넘지 않으면 판정이 "껍데기만
 * 받았다"로 `OFF_TARGET`이 되어 행이 잡히기 전에 걸린다(이 테스트를 처음 쓸 때 216자짜리
 * 표본을 써서 행 추출 결함으로 오인했다).
 */
const LIST_ROWS = 12;
const LIST_HTML = `<html><head><title>순위 목록</title></head><body>
  <table><tbody>
    ${Array.from(
      { length: LIST_ROWS },
      (_unused, index) =>
        `<tr><td><a href="/item/${index}">${index}위 항목의 이름을 충분히 길게 적은 제목 문구</a></td>` +
        `<td>${1000 + index}</td><td>+${index}.5%</td></tr>`,
    ).join('')}
  </tbody></table>
</body></html>`;

/** 차단·대기열 — 🔴 현행 분석 API가 "정확히 분석해" 성공을 반환하던 유형이다. */
const BLOCKED_HTML = `<html><head><title>로그인</title></head><body><div>${FILLER}</div></body></html>`;

describe('온디맨드 구조 분석 — 설정 화면의 AI 분석을 대체한다', () => {
  it('기사형에서 제목·발행시각·본문이 나오고 🔴 AI를 한 번도 부르지 않는다', async () => {
    const result = await analyzeSnapshot(snapshotOf({ html: ARTICLE_HTML }));

    const keys = result.fields.map((field) => field.key);
    expect(keys).toContain('title');
    expect(keys).toContain('body');
    expect(result.fields.every((field) => field.runtimeAi === false)).toBe(true);

    // 🔴 이 대체의 가장 큰 이득이 이 숫자다 — 현행은 클릭마다 AI를 1~2회 부른다.
    expect(result.runtimeAiCalls).toBe(0);
  });

  it('🔴 근거가 빈 필드가 없다 — 신뢰도 숫자만으로는 사람이 대안을 고를 수 없다', async () => {
    const result = await analyzeSnapshot(snapshotOf({ html: ARTICLE_HTML }));

    expect(result.fields.length).toBeGreaterThan(0);
    for (const field of result.fields) {
      expect(field.rationale.trim()).not.toBe('');
    }
  });

  it('🔴 selector만이 아니라 실제로 집힌 값이 함께 나온다 — 그럴듯한데 다른 것을 집는 것이 최대 실패 모드다', async () => {
    const result = await analyzeSnapshot(snapshotOf({ html: ARTICLE_HTML }));
    const title = result.fields.find((field) => field.key === 'title');

    expect(title?.sampleValues[0]).toBe('추출 엔진이 설정 분석을 대체한다');
  });

  it('목록형에서 행과 칸이 갈린다', async () => {
    const result = await analyzeSnapshot(snapshotOf({ html: LIST_HTML, requested: 'https://rank.test/top' }));

    expect(result.rowPreview?.totalRows).toBe(LIST_ROWS);
    expect(result.rowPreview?.columns.length).toBeGreaterThan(1);
    // 미리보기는 앞 몇 개만 싣고 전체 수는 따로 남긴다.
    expect(result.rowPreview?.rows.length).toBeLessThanOrEqual(5);
  });

  it('🔴 행마다 칸이 달라도 머리글이 합집합이다 — 첫 행만 보면 첫 행에 없던 칸이 통째로 사라진다', async () => {
    const ragged = `<html><head><title>들쭉날쭉</title></head><body><ul>
      ${Array.from(
        { length: 12 },
        (_unused, index) =>
          `<li><a href="/r/${index}">${index}번 항목의 이름을 충분히 길게 적은 제목 문구</a><span>${index}</span>${
            index % 2 === 0 ? '<em>짝수 행에만 있는 추가 칸</em>' : ''
          }</li>`,
      ).join('')}
    </ul></body></html>`;

    const result = await analyzeSnapshot(snapshotOf({ html: ragged, requested: 'https://ragged.test/list' }));

    // 이 테스트의 대상이 행 미리보기라 행이 안 잡히면 아무것도 검증하지 않은 것이다.
    expect(result.rowPreview).toBeDefined();
    const preview = result.rowPreview;
    if (preview === undefined) return;

    // 모든 행이 같은 키 집합을 갖는다 — 없는 칸은 빠지지 않고 `null`로 자리를 지킨다.
    for (const row of preview.rows) {
      expect(Object.keys(row)).toHaveLength(preview.columns.length);
    }
    // 짝수 행에만 있는 칸이 머리글에 살아 있다.
    const widest = Math.max(...preview.rows.map((row) => Object.keys(row).length));
    expect(preview.columns.length).toBeGreaterThanOrEqual(widest);
  });

  it('🔴 로그인으로 보내지면 fail-closed 된다 — 현행 분석이 성공으로 반환하던 결함의 회귀 방지', async () => {
    const result = await analyzeSnapshot(
      snapshotOf({
        html: BLOCKED_HTML,
        requested: 'https://board.test/notice/123',
        final: 'https://board.test/login',
      }),
    );

    expect(result.pageState.verdict).toBe('OFF_TARGET');
    expect(result.failClosed).toBe(true);
  });

  it('🔴 값이 잡혔는데 계획에 못 담긴 필드는 조용히 사라지지 않는다', async () => {
    const result = await analyzeSnapshot(snapshotOf({ html: ARTICLE_HTML }));

    // 계획이 완전하면 남는 것이 없고, 불완전하면 그 이유가 `unplanned`에 있어야 한다.
    if (!result.planComplete) {
      expect(result.unplanned.length).toBeGreaterThan(0);
    }
    const planned = new Set(result.fields.map((field) => field.key));
    for (const field of result.unplanned) {
      expect(planned.has(field.key)).toBe(false);
    }
  });

  it('🔴 저장소에 아무것도 쓰지 않는다 — 저장 없는 미리보기라는 성질이 깨지면 안 된다', async () => {
    const before = await listCorpusRoot();

    await analyzeSnapshot(snapshotOf({ html: ARTICLE_HTML }));
    await analyzeSnapshot(snapshotOf({ html: LIST_HTML, requested: 'https://rank.test/top' }));

    expect(await listCorpusRoot()).toEqual(before);
  });

  it('표본 id는 주소에서 결정적으로 나온다 — 두 번 분석해도 같은 페이지가 둘로 들어가지 않는다', () => {
    const first = toOnDemandEntryId('https://news.test/article/1');

    expect(toOnDemandEntryId('https://news.test/article/1')).toBe(first);
    expect(toOnDemandEntryId('https://news.test/article/2')).not.toBe(first);
    // 사람이 쓴 코퍼스 id와 섞이지 않게 출처가 남는다.
    expect(first.startsWith('ondemand-')).toBe(true);
  });
});

/** 계획·코퍼스·큐가 사는 곳의 목록. 없으면 빈 배열이다. */
async function listCorpusRoot(): Promise<readonly string[]> {
  try {
    return (await readdir(resolveCorpusDir(), { recursive: true })).sort();
  } catch {
    return [];
  }
}

describe('도달 실패 — 오류가 아니라 판정으로 낸다', () => {
  it('🔴 페이지를 못 띄우면 던지지 않고 OFF_TARGET으로 낸다', async () => {
    // 실서버에서 이것이 `500 Internal server error` 한 줄로 나가 원인이 통째로 사라졌다.
    const { analyzeUrl } = await import('../src/analyze/analyze-url.js');
    jest.resetModules();

    const result = await analyzeUrl({
      // 해석되지 않는 호스트라 캡처가 반드시 실패한다.
      url: 'http://does-not-resolve.invalid/page',
      accessPlan: { timeoutMs: 3000 },
    });

    expect(result.pageState.verdict).toBe('OFF_TARGET');
    expect(result.failClosed).toBe(true);
    expect(result.failClosedReason).toBe('OFF_TARGET');
    // 🔴 무엇을 하면 되는지가 근거에 있어야 한다.
    expect(result.pageState.reason).toContain('페이지를 띄우지 못했다');
    expect(result.pageState.reason).toContain('timeoutMs');
    // 응답을 못 받았으므로 상태를 지어내지 않는다.
    expect(result.statusCode).toBe(0);
    expect(result.fields).toEqual([]);
    expect(result.runtimeAiCalls).toBe(0);
  }, 60_000);
});
