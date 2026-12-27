/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-27
 */
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect as netConnect, type AddressInfo, type Socket } from 'node:net';
import { resolveSafeCrawlAddresses, type PinnedAddress } from '@autocast/crawler-kit';
import type { PinAddressOptions } from './browser-port.js';

/** 주소 하나에 연결을 기다리는 시간. */
const CONNECT_TIMEOUT_MS = 15_000;

/** 프록시 구간에서만 뜻이 있어 상대에게 넘기지 않는 머리. */
const HOP_BY_HOP = new Set(['connection', 'proxy-connection', 'proxy-authorization', 'proxy-authenticate', 'keep-alive', 'upgrade']);

/** 호출자가 준 것이 있으면 고정 프록시를 비켜 갈 수 있는 Chrome 인자. */
const PROXY_SWITCH = /^--(proxy-|no-proxy-server|winhttp-proxy-resolver|webrtc-ip-handling-policy|force-webrtc-ip-handling-policy)/;

/** 고정 프록시를 켤 때 호출자의 프록시 인자를 뺀다. */
export const withoutProxyArgs = (args: readonly string[]): string[] => {
  const kept = args.filter((arg) => !PROXY_SWITCH.test(arg));
  if (kept.length !== args.length) console.warn('[browser] 주소 고정을 켠 브라우저라 프록시 인자를 버립니다.');
  return kept;
};

/** 떠 있는 고정 프록시다. */
export interface PinningProxy {
  /** `http://127.0.0.1:<포트>` */
  readonly url: string;
  /** Chrome이 이 프록시만 거치게 하는 인자다. */
  readonly args: string[];
  /** 듣기를 멈추고 열린 연결을 모두 끊는다. 여러 번 불러도 안전하다. */
  close(): Promise<void>;
}

/** `host:port`(IPv6는 `[..]:port`) 꼴만 받는다 — 경로·자격증명이 섞이면 검사한 이름과 연결한 이름이 갈릴 수 있다. */
const AUTHORITY = /^(\[[0-9a-fA-F:.%]+\]|[^\s:[\]/\\@?#]+):(\d{1,5})$/;

const forwardable = (headers: IncomingMessage['headers']): IncomingMessage['headers'] =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_BY_HOP.has(name)));

/**
 * 127.0.0.1의 빈 포트에서 듣는 HTTP 프록시(평문 전달 + CONNECT)를 띄운다. 이름을 **한 번** 풀어 검사하고 그 검사한 주소로 연결한다 —
 * 하나라도 내부 주소면 거절한다(사설망 허용 환경 변수가 켜져 있으면 허용). TLS의 이름(SNI)·인증서 확인은 Chrome이 원래 이름으로 한다.
 *
 * 🔴 거절·연결 실패에 오류 화면(4xx·5xx)을 지어 주지 않는다 — 평문은 연결을 끊는다. 지어 주면 수집이 사이트의 응답으로 읽는다.
 */
export async function startPinningProxy(options: PinAddressOptions = {}): Promise<PinningProxy> {
  const env = options.env ?? process.env;
  const connect = options.connect ?? ((target) => netConnect({ host: target.address, port: target.port, family: target.family }));
  const sockets = new Set<Socket>();
  let closed = false;

  const track = (socket: Socket): Socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    return socket;
  };

  const open = (address: PinnedAddress, port: number): Promise<Socket> =>
    new Promise((resolve, reject) => {
      const socket = track(connect({ ...address, port }));
      const fail = (error?: Error): void => {
        clearTimeout(timer);
        socket.destroy();
        reject(error ?? new Error('연결이 닫혔다'));
      };
      const timer = setTimeout(() => fail(new Error('연결 시간 초과')), CONNECT_TIMEOUT_MS);
      socket.once('error', fail);
      socket.once('close', () => fail());
      socket.once('connect', () => {
        clearTimeout(timer);
        resolve(socket);
      });
    });

  /** 검사를 통과한 주소 가운데 먼저 붙는 것으로 연결한다. `refused`는 검사에서 걸린 것이다. */
  const dial = async (hostname: string, port: number): Promise<Socket | 'refused' | 'unreachable'> => {
    if (!Number.isInteger(port) || port < 1 || port > 65_535) return 'refused';
    const addresses = await resolveSafeCrawlAddresses(`http://${hostname}/`, env, options.resolveHost);
    if (addresses.length === 0) return 'refused';
    for (const address of addresses) {
      if (closed) break;
      try {
        return await open(address, port);
      } catch {
        /* 다음 주소 */
      }
    }
    return 'unreachable';
  };

  const forward = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const drop = (): void => void request.socket.destroy();
    let url: URL;
    try {
      url = new URL(request.url ?? '');
    } catch {
      return drop();
    }
    if (url.protocol !== 'http:' || url.username || url.password) return drop();
    const socket = await dial(url.hostname, Number(url.port || 80));
    if (typeof socket === 'string') return drop();
    if (request.socket.destroyed) return void socket.destroy();

    const upstream = httpRequest({
      createConnection: () => socket,
      method: request.method,
      path: `${url.pathname}${url.search}`,
      headers: { ...forwardable(request.headers), host: url.host, connection: 'close' },
    });
    upstream.on('error', drop);
    upstream.on('response', (incoming) => {
      const headers: string[] = [];
      for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
        const name = incoming.rawHeaders[i];
        // `transfer-encoding`은 Node가 이 구간에 맞게 다시 정한다.
        if (!HOP_BY_HOP.has(name.toLowerCase()) && name.toLowerCase() !== 'transfer-encoding') headers.push(name, incoming.rawHeaders[i + 1]);
      }
      response.writeHead(incoming.statusCode ?? 502, headers);
      // 머리를 바로 보낸다 — 본문이 늦게 오는 스트림(SSE)이 첫 조각을 기다리지 않는다.
      response.flushHeaders();
      incoming.on('error', drop);
      incoming.pipe(response);
    });
    response.on('close', () => upstream.destroy());
    request.pipe(upstream);
  };

  const tunnel = async (request: IncomingMessage, client: Socket, head: Buffer): Promise<void> => {
    const refuse = (status: string): void => void client.end(`HTTP/1.1 ${status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
    const match = AUTHORITY.exec(request.url ?? '');
    if (!match) return refuse('400 Bad Request');
    const target = await dial(match[1], Number(match[2]));
    if (target === 'refused') return refuse('403 Forbidden');
    if (target === 'unreachable') return refuse('502 Bad Gateway');
    if (client.destroyed) return void target.destroy();
    client.once('close', () => target.destroy());
    target.once('close', () => client.destroy());
    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head.length > 0) target.write(head);
    client.pipe(target);
    target.pipe(client);
  };

  const server = createServer((request, response) => void forward(request, response).catch(() => request.socket.destroy()));
  server.on('connection', (socket: Socket) => track(socket));
  server.on('connect', (request, client: Socket, head: Buffer) => void tunnel(request, client, head).catch(() => client.destroy()));

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    args: [
      `--proxy-server=${url}`,
      // 🔴 Chrome은 루프백·링크 로컬을 프록시 없이 간다 — 그 예외를 끈다.
      '--proxy-bypass-list=<-loopback>',
      // 프록시를 거치지 않는 UDP 길(WebRTC·QUIC)을 막는다.
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--disable-quic',
    ],
    close: async () => {
      if (closed) return;
      closed = true;
      const done = new Promise<void>((resolve) => server.close(() => resolve()));
      for (const socket of sockets) socket.destroy();
      await done;
    },
  };
}
