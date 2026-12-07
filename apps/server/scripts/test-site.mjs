// 시험 사이트 — 저장소 안에서 띄우는 가짜 사이트. 남의 사이트에 접속하지 않고 수집을 시험한다.
//   /            상품 3행(li.item > a.name + span.price)
//   /slow?ms=N   N밀리초 늦게 응답하는 같은 페이지(60초를 넘는 수집 시험용)
// 사용: node apps/server/scripts/test-site.mjs [포트]   (포트 0이면 빈 포트, 첫 줄에 주소를 찍는다)
// 🔴 수집기는 사설 주소 접속을 막는다 — 이 사이트를 수집하려면 수집기 쪽에 AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK=true를 준다.
import { createServer } from 'node:http';

const PAGE = `<!doctype html><html><body>
<ul id="products">
  <li class="item"><a class="name" href="/p/1">사과</a><span class="price">1,000원</span></li>
  <li class="item"><a class="name" href="/p/2">배</a><span class="price">2,500원</span></li>
  <li class="item"><a class="name" href="/p/3">감</a><span class="price">800원</span></li>
</ul>
</body></html>`;

/** 시험 사이트를 띄운다. `{ server, url }`을 돌려준다. */
export function startTestSite(port = 0) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const delay = url.pathname === '/slow' ? Number(url.searchParams.get('ms') ?? 0) : 0;
    setTimeout(() => {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(PAGE);
    }, delay);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const { url } = await startTestSite(Number(process.argv[2] ?? 0));
  console.log(url);
}
