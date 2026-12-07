/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * 시험 사이트 — 저장소 안에서 띄우는 가짜 사이트다. 남의 사이트에 접속하지 않는다.
 *  - `/`            상품 3행(li.item > a.name + a.file[href] + span.price). **쿠키 `sid=ok`를 심는다**(로그인 흉내).
 *  - `/files/<n>.txt` 쿠키 `sid=ok`가 있어야만 내려준다 — 없으면 401. 내용은 `file-<n>`.
 *  - `/slow?ms=N`    N밀리초 늦게 응답하는 같은 페이지.
 *  - `/with-ad`     같은 상품 3행 + **제3자(광고) 스크립트**(`localhost` 호스트의 `/ad/hang.js`)를 싣는다. 광고 스크립트는 오래(8초) 붙들어 페이지를 느리게 만든다.
 *  - `/ad/hang.js`  8초 늦게 응답한다. 몇 번 요청됐는지 `adHits()`로 센다.
 *  - `/login`       로그인 폼(`#user`·`#pass`·`#go`). POST는 사용자 `tester`·비밀번호 `LOGIN_PASSWORD`면 **만료가 있는 쿠키 `auth=1`**(로그인 유지)을 심고 `/home`으로 보낸다. 틀리면 「로그인 실패」.
 *  - `/home`        쿠키 `auth=1`이 있으면 「환영 tester」와 상품 1행, 없으면 「로그인이 필요하다」(상품 없음).

 *  - `/secret`      내부 서비스 흉내 — 불린 횟수를 `secretHits()`로 센다.
 *  - `/links?to=U`  U(다른 사이트 주소)로 가는 링크 `#to-other`·새 탭 링크 `#newtab`·`/redir`로 가는 링크 `#to-redirect`·`window.open`으로 내부 주소를 여는 단추 `#open-popup`·페이지 안 fetch 단추 `#do-fetch`(끝나면 제목이 `fetched`/`fetch-blocked`)가 있다.
 *  - `/redir?to=U`  U로 302를 보낸다.
 * 수집기는 사설 주소 접속을 막으므로 시험은 `AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK=true`를 준다.
 */
/** 시험 사이트 로그인 비밀번호(시험용 가짜 값). 시험은 이 값이 출력·로그에 없는지 본다. */
export const LOGIN_PASSWORD = 'pw-Zx9-secret-77';

export async function startTestSite(): Promise<{ server: Server; url: string; adHits: () => number; secretHits: () => number; close: () => Promise<void> }> {
  let adHits = 0;
  let secretHits = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const hasLogin = /(^|;\s*)sid=ok(;|$)/.test(req.headers.cookie ?? '');
    const file = /^\/files\/(\w+)\.txt$/.exec(url.pathname);
    if (file) {
      res.statusCode = hasLogin ? 200 : 401;
      res.setHeader('content-type', 'text/plain');
      return void res.end(hasLogin ? `file-${file[1]}` : 'login required');
    }
    if (url.pathname === '/login' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        const form = new URLSearchParams(body);
        if (form.get('user') === 'tester' && form.get('pass') === LOGIN_PASSWORD) {
          res.writeHead(302, { location: '/home', 'set-cookie': 'auth=1; Path=/; Max-Age=3600' }).end();
        } else {
          res.setHeader('content-type', 'text/html; charset=utf-8').end('<!doctype html><title>로그인</title><p>로그인 실패</p>');
        }
      });
      return;
    }
    if (url.pathname === '/login') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return void res.end('<!doctype html><title>로그인</title><form method="post" action="/login"><input id="user" name="user" placeholder="아이디"><input id="pass" name="pass" type="password" placeholder="비밀번호"><button id="go" type="submit">로그인</button></form>');
    }
    if (url.pathname === '/home') {
      const authed = /(^|;\s*)auth=1(;|$)/.test(req.headers.cookie ?? '');
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return void res.end(
        authed
          ? '<!doctype html><title>홈</title><h1>환영 tester</h1><ul><li class="item"><a class="name" href="/p/1">회원 전용 상품</a><span class="price">9,000원</span></li></ul>'
          : '<!doctype html><title>홈</title><p>로그인이 필요하다</p>',
      );
    }
    if (url.pathname === '/secret') {
      secretHits += 1;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return void res.end('<!doctype html><title>내부</title><p>내부 서비스</p>');
    }
    if (url.pathname === '/redir') return void res.writeHead(302, { location: `${url.searchParams.get('to') ?? ''}/secret` }).end();
    if (url.pathname === '/links') {
      const to = url.searchParams.get('to') ?? '';
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return void res.end(
        `<!doctype html><title>링크</title><a id="to-other" href="${to}/secret">내부로</a> <a id="newtab" target="_blank" href="${to}/secret">새 탭</a> <a id="to-redirect" href="/redir?to=${encodeURIComponent(to)}">리다이렉트</a> <button id="open-popup" onclick="window.open('${to}/secret')">popup</button> <button id="do-fetch" onclick="fetch('${to}/secret',{mode:'no-cors'}).then(()=>{document.title='fetched'},()=>{document.title='fetch-blocked'})">fetch</button>`,
      );
    }
    if (url.pathname === '/ad/hang.js') {
      adHits += 1;
      return void setTimeout(() => res.end('/* ad */'), 8000);
    }
    const ad = url.pathname === '/with-ad' ? `<script src="http://localhost:${new URL(`http://${req.headers.host}`).port}/ad/hang.js"></script>` : '';
    const delay = url.pathname === '/slow' ? Number(url.searchParams.get('ms') ?? 0) : 0;
    setTimeout(() => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.setHeader('set-cookie', 'sid=ok; Path=/');
      res.end(`<!doctype html><html><body>${ad}<ul id="products">
  <li class="item"><a class="name" href="/p/1">사과</a><a class="file" href="/files/a.txt">첨부</a><span class="price">1,000원</span></li>
  <li class="item"><a class="name" href="/p/2">배</a><a class="file" href="/files/b.txt">첨부</a><span class="price">2,500원</span></li>
  <li class="item"><a class="name" href="/p/3">감</a><a class="file" href="/files/a.txt">첨부</a><span class="price">800원</span></li>
</ul></body></html>`);
    }, delay);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    adHits: () => adHits,
    secretHits: () => secretHits,
    close: () => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
  };
}
