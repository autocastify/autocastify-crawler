/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-06
 */
import { load } from 'cheerio';
import { rowsFromSelector } from '../src/strategies/rows.js';

/**
 * ⚠️ **픽스처를 4행으로 둔다.** "여러 행이 같은 링크를 가지면 서비스 기능이다" 판정이 50%
 * 기준이라 **2행짜리 목록에서는 서로 다른 링크도 전부 공용으로 걸린다**(1건 = 50%). 실제
 * 목록은 행이 많아 문제되지 않지만 픽스처는 그 퇴화 구간을 피해야 한다.
 */
describe('행 제목 선택', () => {
  it('🔴 짧은 제목이 있는 행에서 값 링크를 제목으로 잡지 않는다', () => {
    // 코인마켓 실측 구조 — 종목명(6자) · 구매 CTA · 거래량 링크(8자)가 한 행에 있다.
    const coin = (rank: string, slug: string, name: string, price: string, volume: string) => `
      <tr>
        <td>${rank}</td>
        <td><a href="/currencies/${slug}/">${name}</a><a href="https://ad.example/${slug}">구매하기</a></td>
        <td>${price}</td>
        <td><a href="/currencies/${slug}/#markets">${volume}</a></td>
      </tr>`;
    const $ = load(`
      <table><tbody>
        ${coin('1', 'tron', '트론TRX', '₩450.44', '₩414.43B')}
        ${coin('2', 'bitcoin', '비트코인BTC', '₩107,745,801', '₩24.76T')}
        ${coin('3', 'ethereum', '이더리움ETH', '₩3,335,904', '₩10.20T')}
        ${coin('4', 'ripple', '리플XRP', '₩1,909.69', '₩2.11T')}
      </tbody></table>
    `);

    const rows = rowsFromSelector($, 'table tbody tr');

    // 🔴 길이 하한(8자)이 있던 시절 `트론TRX`(6자)가 밀려나고 거래량 `₩414.43B`(정확히 8자)가
    // 제목이 됐다. 문서 순서상 첫 앵커가 그 행의 대상이다.
    expect(rows[0]?.fields['title']).toBe('트론TRX');
    expect(rows[0]?.fields['link']).toBe('/currencies/tron/');
    expect(rows[1]?.fields['title']).toBe('비트코인BTC');
    expect(rows[3]?.fields['title']).toBe('리플XRP');
  });

  it('🔴 값이 같은 인접 셀을 중복이라고 버리지 않는다 — 뒤 열이 통째로 밀린다', () => {
    // 인베스팅 실측 — 현재가와 고가가 둘 다 230,000인 행이 있었다.
    const stock = (slug: string, name: string, cells: readonly string[]) =>
      `<tr><td><a href="/${slug}">${name}</a></td>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`;
    const $ = load(`
      <table><tbody>
        ${stock('hanmi', '한미반도체', ['230,000', '230,000', '212,500', '+9.26%'])}
        ${stock('samsung', '삼성전자', ['255,500', '259,000', '252,500', '+2.20%'])}
        ${stock('hynix', 'SK하이닉스', ['1,647,000', '1,683,000', '1,620,000', '+3.20%'])}
        ${stock('kakao', '카카오', ['36,200', '36,300', '35,900', '+0.83%'])}
      </tbody></table>
    `);

    const rows = rowsFromSelector($, 'table tbody tr');

    expect(rows[0]?.fields).toMatchObject({
      title: '한미반도체',
      field1: '230,000',
      field2: '230,000',
      field3: '212,500',
      field4: '+9.26%',
    });
  });
  it('🔴 행이 여러 번 가리키는 주소를 제목으로 잡는다 — 문서 순서만 보면 언론사 배지가 제목이 된다', () => {
    // 네이버 뉴스 검색 실측 구조 — 언론사 배지가 헤드라인보다 앞에 있고, 헤드라인·요약·썸네일이
    // 모두 같은 기사로 간다.
    const article = (press: string, pressName: string, url: string, headline: string, summary: string) => `
      <li>
        <a href="https://media.example/press/${press}">${pressName}</a>
        <a href="https://n.news.example/mnews/article/${press}">네이버뉴스</a>
        <a href="${url}">${headline}</a>
        <a href="${url}">${summary}</a>
        <a href="${url}"><img src="/thumb.jpg" alt=""></a>
      </li>`;
    const $ = load(`
      <ul>
        ${article('001', '연합뉴스', 'https://yna.example/1', 'AI 예산 9.4조 편성', '정부가 내년도 인공지능 예산을 9조4천억원 규모로 편성했다')}
        ${article('079', '노컷뉴스', 'https://nocut.example/2', '개인정보위 예산 37% 증액', '개인정보보호위원회의 내년도 예산안이 올해보다 37% 늘었다')}
        ${article('003', '뉴시스', 'https://newsis.example/3', '국가유산청 예산 11.2% 증액', '국가유산청 내년 예산안이 올해보다 11.2% 늘어난 규모로 편성됐다')}
        ${article('005', '국민일보', 'https://kmib.example/4', '과기부 예산안 국무회의 통과', '과학기술정보통신부 예산안이 지난 1일 국무회의를 통과했다')}
      </ul>
    `);

    const rows = rowsFromSelector($, 'ul > li');

    // 🔴 고치기 전에는 10행 전부 제목이 `연합뉴스`·`노컷뉴스` 같은 언론사명이었다.
    expect(rows[0]?.fields['title']).toBe('AI 예산 9.4조 편성');
    expect(rows[0]?.fields['link']).toBe('https://yna.example/1');
    expect(rows[2]?.fields['title']).toBe('국가유산청 예산 11.2% 증액');
  });

  it('최다 주소가 둘 이상이면 아무것도 고르지 않는다 — 애매한데 억지로 고르면 조용히 틀린다', () => {
    const row = (slug: string, name: string) => `
      <li>
        <a href="/a/${slug}">${name}</a>
        <a href="/a/${slug}">같은 곳 두 번</a>
        <a href="/b/${slug}">다른 곳</a>
        <a href="/b/${slug}">다른 곳 두 번</a>
      </li>`;
    const $ = load(`<ul>${row('1', '첫째 항목')}${row('2', '둘째 항목')}${row('3', '셋째 항목')}${row('4', '넷째 항목')}</ul>`);

    const rows = rowsFromSelector($, 'ul > li');

    // 동점이면 기존 규칙(문서 순서)으로 되돌아간다.
    expect(rows[0]?.fields['title']).toBe('첫째 항목');
  });
  it('🔴 섬네일에 얹힌 글자 없는 배지를 제목으로 잡지 않는다 — 같은 주소라 주소 판정을 통과한다', () => {
    // 다음 뉴스 검색 실측 구조 — 섬네일 링크가 사진 장수 배지(`2`)를 달고 제목보다 앞에 온다.
    const article = (slug: string, headline: string) => `
      <li>
        <a href="/v/${slug}"><div class="wrap_thumb"><img src="/t.jpg" alt=""><span>2</span></div></a>
        <a href="/v/${slug}">${headline}</a>
        <a href="/v/${slug}">기사 요약이 여기에 들어간다 ${slug}</a>
      </li>`;
    const $ = load(`
      <ul>
        ${article('1', '148조 복지 예산, 어디에 쓰나 봤더니')}
        ${article('2', '국가배상금 1448억에서 8400억으로')}
        ${article('3', '과기부 예산안 국무회의 통과')}
        ${article('4', '국가유산청 예산 11.2% 증액')}
      </ul>
    `);

    const rows = rowsFromSelector($, 'ul > li');

    expect(rows[0]?.fields['title']).toBe('148조 복지 예산, 어디에 쓰나 봤더니');
    expect(rows[3]?.fields['title']).toBe('국가유산청 예산 11.2% 증액');
  });

  it('🔴 이미지가 들었어도 글자가 있으면 제목이다 — 로고를 이름 링크에 함께 넣는 서식이 흔하다', () => {
    // 코인마켓 실측 구조. "이미지가 있으면 제목이 아니다"로 넓혔다가 이 표본이 통째로 깨졌다.
    const coin = (slug: string, name: string) => `
      <tr>
        <td><a href="/currencies/${slug}/"><img class="coin-logo" src="/l.png" alt=""><p>${name}</p></a></td>
        <td>가격 정보가 여기에 들어간다 ${slug}</td>
      </tr>`;
    const $ = load(`
      <table><tbody>
        ${coin('tron', '트론TRX')}${coin('bitcoin', '비트코인BTC')}
        ${coin('ethereum', '이더리움ETH')}${coin('ripple', '리플XRP')}
      </tbody></table>
    `);

    const rows = rowsFromSelector($, 'table tbody tr');

    expect(rows[0]?.fields['title']).toBe('트론TRX');
    expect(rows[3]?.fields['title']).toBe('리플XRP');
  });
  it('🔴 빈 셀도 자리를 차지한다 — 안 그러면 그 행만 뒤 열이 당겨져 같은 이름이 다른 열이 된다', () => {
    // 인베스팅 스크리너 실측 — PER이 빈 종목이 섞여 있다.
    const stock = (slug: string, name: string, per: string) =>
      `<tr><td><a href="/${slug}">${name}</a></td><td>${per}</td><td>0.03</td><td>255,500</td><td>2.2%</td></tr>`;
    const $ = load(`
      <table><tbody>
        ${stock('samsung', '삼성전자', '')}
        ${stock('hynix', 'SK하이닉스', '7.6x')}
        ${stock('sksquare', 'SK스퀘어', '4.3x')}
        ${stock('kakao', '카카오', '9.1x')}
      </tbody></table>
    `);

    const rows = rowsFromSelector($, 'table tbody tr');

    // 🔴 빈 칸이 `null`로 자리를 지켜, 두 행의 같은 번호가 같은 열을 가리킨다.
    expect(rows[0]?.fields).toMatchObject({ field1: null, field2: '0.03', field3: '255,500', field4: '2.2%' });
    expect(rows[1]?.fields).toMatchObject({ field1: '7.6x', field2: '0.03', field3: '255,500', field4: '2.2%' });
  });

  it('🔴 목록 전체가 공유하는 링크뿐인 셀은 값이 아니다 — 값이 없다는 표시다', () => {
    // 인베스팅 스크리너 실측 — 유료 열을 전 행이 같은 `프로+` 링크로 채운다.
    const stock = (slug: string, name: string) =>
      `<tr><td><a href="/${slug}">${name}</a></td><td>255,500</td>` +
      `<td><a href="/pro/pricing">프로+로 업그레이드하기</a></td></tr>`;
    const $ = load(`
      <table><tbody>
        ${stock('samsung', '삼성전자')}${stock('hynix', 'SK하이닉스')}
        ${stock('sksquare', 'SK스퀘어')}${stock('kakao', '카카오')}
      </tbody></table>
    `);

    const rows = rowsFromSelector($, 'table tbody tr');

    expect(rows[0]?.fields['field1']).toBe('255,500');
    expect(rows[0]?.fields['field2']).toBeNull();
  });

  it('🔴 공용 링크가 데이터와 한 칸에 있으면 버리지 않는다 — 이름까지 날아간다', () => {
    // 코인마켓 실측 — 종목명 셀 안에 전 행 공용 초대 링크(`구매하기`)가 함께 있다.
    const coin = (slug: string, name: string) =>
      `<tr><td><a href="/currencies/${slug}/">${name}</a><a href="/register?invite=X">구매하기</a></td>` +
      `<td>₩450.44</td></tr>`;
    const $ = load(`
      <table><tbody>
        ${coin('tron', '트론TRX')}${coin('bitcoin', '비트코인BTC')}
        ${coin('ethereum', '이더리움ETH')}${coin('ripple', '리플XRP')}
      </tbody></table>
    `);

    const rows = rowsFromSelector($, 'table tbody tr');

    expect(rows[0]?.fields['title']).toBe('트론TRX');
    expect(Object.values(rows[0]?.fields ?? {})).toContain('₩450.44');
  });
});
