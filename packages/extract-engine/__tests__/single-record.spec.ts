/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { PlanExtractor } from '../src/strategies/plan-extractor.js';
import { StructuralExtractor } from '../src/strategies/structural-extractor.js';
import type { PageSnapshot } from '../src/engine/snapshot.js';

const FILLER = '추첨 안내 문구를 충분히 길게 채워 껍데기 판정을 피한다. '.repeat(20);

/** 로또 추첨결과 실측 구조 — 컨테이너 하나에 공이 셀로 들어 있다. */
const HTML = `<html><head><title>추첨결과 | 동행복권</title></head><body>
  <div class="result-ballWrapper">
    <div class="result-ballBox">
      <div class="ball">11</div><div class="ball">13</div><div class="ball">19</div>
      <div class="ball">20</div><div class="ball">31</div><div class="ball">44</div>
      <figure></figure>
      <div class="ball">27</div>
    </div>
  </div>
  <div class="notice"><p>${FILLER}</p></div>
</body></html>`;

/** 힌트는 표본 id와 찍은 시각을 함께 담는다 — 누가 언제 찍었는지가 없으면 되돌릴 수 없다. */
const HINT = { entryId: 'single-record', rows: '.result-ballBox', at: '2026-09-06T00:00:00.000Z' };

const snapshot: PageSnapshot = {
  id: 'single-record',
  requestedUrl: 'https://lottery.test/result',
  finalUrl: 'https://lottery.test/result',
  statusCode: 200,
  redirectChain: [],
  html: HTML,
  capturedAt: '2026-09-06T00:00:00.000Z',
};

describe('단일 기록 — 한 건짜리는 반복 판정으로 영원히 못 잡는다', () => {
  it('🔴 지목하지 않으면 당첨번호를 못 뽑는다 — 형제 5개 이상을 요구하는 반복 판정의 한계다', async () => {
    const outcome = await new StructuralExtractor().extract(snapshot);

    // 공 하나하나를 행으로 세지도 않는다(글자 수 미달). 이 페이지는 그냥 목표를 못 찾는다.
    expect(outcome.values.rows).toBeUndefined();
  });

  it('🔴 지목한 곳에 반복이 없으면 지목한 것이 곧 그 행이다', async () => {
    const outcome = await new StructuralExtractor(undefined, HINT).extract(snapshot);

    expect(outcome.values.rows).toHaveLength(1);
    expect(outcome.values.rows?.[0]?.fields).toMatchObject({
      field1: '11',
      field2: '13',
      field3: '19',
      field4: '20',
      field5: '31',
      field6: '44',
      // 빈 `<figure>`도 자리를 지킨다 — 뒤 번호가 밀리면 보너스가 6번 공이 된다.
      field7: null,
      field8: '27',
    });
  });

  it('🔴 저장한 계획을 다시 돌려도 한 행이다 — 행 그룹 selector를 쓰면 공 하나가 한 행이 된다', async () => {
    const analyzed = await new StructuralExtractor(undefined, HINT).extract(snapshot);
    const row = analyzed.plan?.fields.find((field) => field.fieldType === 'ROW');
    expect(row?.chosen.strategy).toBe('HUMAN_HINT');

    // 🔴 **계획 실행까지 확인한다.** selector 문자열만 보면 그것이 무엇을 집는지 알 수 없고,
    // 값이 그럴듯한데 다른 것을 집고 있는 것이 이 도메인의 최대 실패 모드다.
    const replayed = await new PlanExtractor(analyzed.plan!).extract(snapshot);

    expect(replayed.values.rows).toHaveLength(1);
    expect(replayed.values.rows?.[0]?.fields).toMatchObject({ field1: '11', field8: '27' });
  });

  it('🔴 사람이 행을 지목했으면 통과 판정도 행이 중심이다 — 제목 신뢰도로 막지 않는다', async () => {
    // `og:title`이 없어 제목이 `<title>` 폴백(0.5)이라 임계 아래다. 그것 때문에 정확히 뽑은
    // 당첨번호가 fail-closed 되던 자리다.
    const outcome = await new StructuralExtractor(undefined, HINT).extract(snapshot);

    expect(outcome.failClosed).toBe(false);
  });

  it('⚠️ 지목이 없으면 이 완화가 적용되지 않는다 — 자동 경로의 판정은 그대로다', async () => {
    const outcome = await new StructuralExtractor().extract(snapshot);

    expect(outcome.failClosed).toBe(true);
  });
});
