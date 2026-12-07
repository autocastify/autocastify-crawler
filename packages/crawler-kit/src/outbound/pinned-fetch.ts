/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-06
 */
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

/** 안전하다고 검사를 마친 주소 — 연결은 이 주소로만 간다. */
export interface PinnedAddress {
  address: string;
  family: 4 | 6;
}

/** robots.txt 본문 상한 — 이보다 크면 잘라 읽는다(규칙은 앞부분에 있다). */
const MAX_BODY_BYTES = 512 * 1024;

/**
 * URL을 **검사한 주소로 고정해** GET한다. 이름을 다시 풀지 않으므로(DNS 리바인딩 틈이 없다) 검사 뒤 이름이 사설 주소로 바뀌어도
 * 연결은 검사한 주소로만 간다. 호스트 이름은 그대로 Host 헤더·TLS SNI·인증서 검증에 쓴다. 리다이렉트는 따라가지 않는다.
 */
export function pinnedFetch(input: string, pinned: PinnedAddress, init: { signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<Response> {
  const url = new URL(input);
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise<Response>((resolve, reject) => {
    const req = request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { accept: 'text/plain,*/*;q=0.1', ...init.headers },
        signal: init.signal,
        // 이름 풀이를 검사한 주소로 대신한다 — 연결 직전의 두 번째 DNS 조회가 없다.
        // 🔴 콜백을 **동기로 부르면 안 된다** — 연결이 곧바로 실패(ENETUNREACH)할 때 소켓이 아직 붙기 전에 오류가 나서 요청 오류로 이어지지 않고 처리 안 된 'error'로 프로세스가 죽는다.
        lookup: (_hostname, options, callback) => {
          process.nextTick(() => {
            if (options.all) (callback as (error: null, addresses: { address: string; family: number }[]) => void)(null, [{ address: pinned.address, family: pinned.family }]);
            else callback(null, pinned.address, pinned.family);
          });
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          if (size >= MAX_BODY_BYTES) return;
          chunks.push(chunk);
          size += chunk.length;
        });
        res.on('end', () => {
          const headers = new Headers();
          for (const [name, value] of Object.entries(res.headers)) if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
          const status = res.statusCode ?? 0;
          const body = size > 0 && ![204, 205, 304].includes(status) ? Buffer.concat(chunks).subarray(0, MAX_BODY_BYTES) : null;
          resolve(new Response(body, { status, headers }));
        });
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end();
  });
}
