/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-09
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** 로그인 시험 사이트의 올바른 계정이다(시험용 가짜 값). 시험은 이 값이 로그·결과에 없는지 본다. */
export const SITE_USER = 'member-ann';
export const SITE_PASS = 'pw-Qv7-hidden-31';

const PAGE = (body: string, title = '페이지') => `<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`;
const FORM = '<form method="post" action="/signin"><input id="u" name="u"><input id="p" name="p" type="password"><button id="go" type="submit">로그인</button></form>';
const MEMBERS = '<ul><li class="item"><a class="name">회원 전용 상품</a></li></ul>';

/**
 * 로그인 시험 사이트 — 저장소 안에서 띄우는 가짜 사이트다.
 *  - `/members`       쿠키 `auth=1`이 없으면 `/signin`으로 보낸다(주소 패턴 판정). 있으면 상품 1행.
 *  - `/gate`          쿠키가 없으면 같은 주소에서 로그인 폼을 낸다(상품 없음 + 비밀번호 칸 판정). 있으면 상품 1행.
 *  - `/target`        쿠키가 없으면 `#loginbox`(loginTarget 판정)를 낸다. 있으면 상품 1행.
 *  - `/away`          쿠키가 없으면 다른 호스트(`localhost`)의 `/signin`으로 보낸다(허용 호스트 이탈 판정).
 *  - `/signin`        로그인 폼. POST가 맞으면 만료 있는 쿠키 `auth=1`을 심고 `/members`로, 틀리면 같은 폼을 다시 낸다. 시도 횟수는 `posts()`.
 */
export async function startLoginSite(): Promise<{ server: Server; url: string; port: number; posts: () => number; close: () => Promise<void> }> {
  let posts = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const authed = /(^|;\s*)auth=1(;|$)/.test(req.headers.cookie ?? '');
    const html = (body: string) => res.setHeader('content-type', 'text/html; charset=utf-8').end(PAGE(body));
    if (url.pathname === '/signin' && req.method === 'POST') {
      let raw = '';
      req.on('data', (chunk: Buffer) => (raw += chunk.toString()));
      req.on('end', () => {
        posts += 1;
        const form = new URLSearchParams(raw);
        if (form.get('u') === SITE_USER && form.get('p') === SITE_PASS) res.writeHead(302, { location: '/members', 'set-cookie': 'auth=1; Path=/; Max-Age=3600' }).end();
        else html(`<p>로그인 실패</p>${FORM}`);
      });
      return;
    }
    if (url.pathname === '/signin') return html(FORM);
    if (url.pathname === '/members') {
      if (authed) return html(MEMBERS);
      return void res.writeHead(302, { location: '/signin' }).end();
    }
    if (url.pathname === '/gate') return html(authed ? MEMBERS : `<p>회원 전용</p>${FORM}`);
    if (url.pathname === '/target') return html(authed ? MEMBERS : '<div id="loginbox">로그인하세요</div>');
    if (url.pathname === '/away') {
      if (authed) return html(MEMBERS);
      const port = (server.address() as AddressInfo).port;
      return void res.writeHead(302, { location: `http://localhost:${port}/signin` }).end();
    }
    res.statusCode = 404;
    res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return { server, url: `http://127.0.0.1:${port}`, port, posts: () => posts, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
