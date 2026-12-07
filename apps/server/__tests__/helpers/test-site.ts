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
 * 수집기는 사설 주소 접속을 막으므로 시험은 `AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK=true`를 준다.
 */
export async function startTestSite(): Promise<{ server: Server; url: string; adHits: () => number; close: () => Promise<void> }> {
  let adHits = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const hasLogin = /(^|;\s*)sid=ok(;|$)/.test(req.headers.cookie ?? '');
    const file = /^\/files\/(\w+)\.txt$/.exec(url.pathname);
    if (file) {
      res.statusCode = hasLogin ? 200 : 401;
      res.setHeader('content-type', 'text/plain');
      return void res.end(hasLogin ? `file-${file[1]}` : 'login required');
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
    close: () => new Promise<void>((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
  };
}
