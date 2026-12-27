/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-27
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createSocket, type Socket as UdpSocket } from 'node:dgram';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { connect as netConnect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TLSSocket } from 'node:tls';
import { resolveSafeCrawlAddresses } from '@autocast/crawler-kit';
import { PuppeteerBrowserLauncher } from '../src/puppeteer-adapter.js';
import { startPinningProxy, type PinningProxy } from '../src/pinning-proxy.js';
import type { BrowserOptions, CrawlerBrowser, PinAddressOptions } from '../src/browser-port.js';

/** 시험에서 「공개 주소」로 치는 값 — 연결할 때만 시험 사이트(루프백)로 바꾼다. 내부로 판정되지 않는 주소면 된다. */
const PUBLIC = '93.184.216.34';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 이름 풀이 — `public.test`·`other.test`는 늘 공개, `rebind.test`는 **첫 조회만 공개**고 다음부터 루프백이다(되바꿈). */
function rebindingResolver() {
  const seen = new Map<string, number>();
  return async (hostname: string) => {
    const count = (seen.get(hostname) ?? 0) + 1;
    seen.set(hostname, count);
    return [{ address: hostname === 'rebind.test' && count > 1 ? '127.0.0.1' : PUBLIC, family: 4 }];
  };
}

/**
 * 「공개 주소」의 `publicPorts`만 루프백 시험 사이트로 돌리고, 그 주소의 다른 포트는 아무도 없는 곳으로 보낸다(victim은 공개 주소에 없다).
 * 그 밖의 주소는 그대로 연결해, 프록시가 막지 못하면 victim에 닿는다.
 */
const pinTo = (resolveHost: PinAddressOptions['resolveHost'], publicPorts: number[] = [], dialed: string[] = []): PinAddressOptions => ({
  env: {},
  ...(resolveHost === undefined ? {} : { resolveHost }),
  connect: ({ address, port }) => {
    dialed.push(address);
    if (address !== PUBLIC) return netConnect({ host: address, port });
    return netConnect({ host: '127.0.0.1', port: publicPorts.includes(port) ? port : 1 });
  },
});

interface Site {
  server: Server;
  port: number;
  /** 받은 TCP 연결 수 — 「닿았는가」의 판정이다. */
  connections: number;
  hosts: string[];
}

function listen(handler: (request: IncomingMessage, response: ServerResponse) => void = (_, response) => void response.end('<h1>victim</h1>')): Promise<Site> {
  const site = { connections: 0, hosts: [] as string[] } as Site;
  site.server = createServer((request, response) => {
    site.hosts.push(request.headers.host ?? '');
    response.setHeader('content-type', 'text/html; charset=utf-8');
    handler(request, response);
  });
  site.server.on('connection', () => (site.connections += 1));
  // WebSocket 악수 — 101만 돌려주면 열림 이벤트가 난다.
  site.server.on('upgrade', (request: IncomingMessage, socket) => {
    const key = String(request.headers['sec-websocket-key']);
    const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.on('error', () => socket.destroy());
    setTimeout(() => socket.destroy(), 500);
  });
  return new Promise((resolve) => site.server.listen(0, '127.0.0.1', () => ((site.port = (site.server.address() as AddressInfo).port), resolve(site))));
}

const shut = (server: Server) => {
  server.closeAllConnections();
  server.close();
};

/** 브라우저가 스스로 이름을 풀 때(고정 전)의 되바꾼 답, 그리고 WebSocket을 따로 막는 로컬 네트워크 접근 검사를 끈다. */
const ARGS = [
  '--host-resolver-rules=MAP rebind.test 127.0.0.1, MAP public.test 127.0.0.1',
  '--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights',
];

const launch = (options: BrowserOptions = {}) => new PuppeteerBrowserLauncher().launch({ headless: true, ...options, args: [...ARGS, ...(options.args ?? [])] });

/** 수집의 요청 가드와 같은 판정 — 이름을 풀어 내부 주소면 끊는다. */
const guarded = async (browser: CrawlerBrowser, resolveHost: PinAddressOptions['resolveHost']) => {
  const page = await browser.newPage();
  await page.setRequestGuard(async (url) => (await resolveSafeCrawlAddresses(url, {}, resolveHost)).length > 0);
  return page;
};

const proxyPortOf = async (browser: CrawlerBrowser): Promise<number> => {
  const page = await browser.newPage();
  const raw = page.rawPage() as { browser(): { process(): { spawnargs: string[] } | null } };
  const arg = raw.browser().process()?.spawnargs.find((a) => a.startsWith('--proxy-server='));
  await page.close();
  return Number(new URL(arg!.slice('--proxy-server='.length)).port);
};

const listening = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = netConnect({ host: '127.0.0.1', port });
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('error', () => resolve(false));
  });

describe('주소 고정 — 이름을 바꿔 푸는 페이지가 루프백에 닿는가', () => {
  let victim: Site;
  let site: Site;

  beforeAll(async () => {
    victim = await listen();
    const target = (kind: string) => `http://rebind.test:${victim.port}/${kind}`;
    site = await listen((request, response) => {
      const path = request.url ?? '';
      if (path === '/redirect') return void response.writeHead(302, { location: target('redirected') }).end();
      if (path === '/sub') return void response.end(`<img src="${target('img')}"><script>fetch('${target('fetch')}',{mode:'no-cors'}).catch(()=>{});</script>`);
      if (path === '/ws') return void response.end(`<script>const open=()=>new WebSocket('ws://rebind.test:${victim.port}/ws');open().onclose=open;</script>`);
      if (path === '/public-ws') return void response.end(`<script>const s=new WebSocket('ws://other.test:${(site.server.address() as AddressInfo).port}/s');s.onopen=()=>{document.title='opened'};</script>`);
      if (path === '/moved') return void response.writeHead(302, { location: '/ok' }).end();
      response.end('<title>ok</title><p>공개 사이트</p>');
    });
  });

  afterAll(() => {
    shut(site.server);
    shut(victim.server);
  });

  beforeEach(() => {
    victim.connections = 0;
  });

  /** 고정 전·후를 같은 순서로 돌려 victim이 받은 연결 수를 돌려준다. */
  const attack = async (pin: boolean, url: string): Promise<number> => {
    const resolveHost = rebindingResolver();
    // 고정하지 않으면 시험 사이트는 Chrome의 이름 풀이 규칙(public.test → 루프백)으로 닿는다.
    const browser = await launch(pin ? { pinAddresses: pinTo(resolveHost, [site.port]) } : {});
    victim.connections = 0;
    try {
      const page = await guarded(browser, resolveHost);
      await page.goto(url, { waitUntil: 'load', timeout: 10_000 }).catch(() => undefined);
      await sleep(1500);
    } finally {
      await browser.close();
    }
    return victim.connections;
  };

  it.each([
    ['문서 이동', () => `http://rebind.test:${victim.port}/doc`],
    ['하위 요청', () => `http://public.test:${site.port}/sub`],
    ['리다이렉트', () => `http://public.test:${site.port}/redirect`],
    ['페이지 안 WebSocket', () => `http://public.test:${site.port}/ws`],
  ])('%s — 고정하지 않으면 닿고, 고정하면 연결이 0이다', async (_, url) => {
    expect(await attack(false, url())).toBeGreaterThan(0);
    expect(await attack(true, url())).toBe(0);
  });

  it('루프백·localhost를 직접 적은 이동은 가드 없이도 프록시가 거절한다(Chrome의 루프백 우회를 끔)', async () => {
    const browser = await launch({ pinAddresses: { env: {} } });
    try {
      const page = await browser.newPage();
      for (const host of ['127.0.0.1', 'localhost', '[::1]']) await expect(page.goto(`http://${host}:${victim.port}/`, { waitUntil: 'load' })).rejects.toThrow('ERR_');
      expect(victim.connections).toBe(0);
    } finally {
      await browser.close();
    }
  });

  it('공개 사이트의 http·리다이렉트·WebSocket은 검사한 주소로 그대로 열린다', async () => {
    const dialed: string[] = [];
    const browser = await launch({ pinAddresses: pinTo(rebindingResolver(), [site.port], dialed) });
    try {
      const page = await browser.newPage();
      site.hosts.length = 0;
      await page.goto(`http://public.test:${site.port}/moved`, { waitUntil: 'load' });
      expect(page.url()).toBe(`http://public.test:${site.port}/ok`);
      expect(page.lastResponseStatus()).toBe(200);
      expect(await page.content()).toContain('공개 사이트');
      expect(site.hosts).toContain(`public.test:${site.port}`);
      await page.goto(`http://public.test:${site.port}/public-ws`, { waitUntil: 'load' });
      await sleep(500);
      expect(await page.evaluate(() => document.title)).toBe('opened');
      expect(new Set(dialed)).toEqual(new Set([PUBLIC]));
    } finally {
      await browser.close();
    }
  });

  it('사설망 허용 환경 변수를 켜면 루프백 수집이 그대로 된다', async () => {
    const before = process.env['AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK'];
    process.env['AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK'] = 'true';
    const browser = await launch({ pinAddresses: true });
    try {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${victim.port}/`, { waitUntil: 'load' });
      expect(await page.content()).toContain('victim');
      await page.goto(`http://localhost:${victim.port}/`, { waitUntil: 'load' });
      expect(page.lastResponseStatus()).toBe(200);
    } finally {
      await browser.close();
      if (before === undefined) delete process.env['AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK'];
      else process.env['AUTOCAST_CRAWLER_ALLOW_PRIVATE_NETWORK'] = before;
    }
  });

  it('호출자의 프록시 인자는 고정을 비켜 가지 못한다', async () => {
    const browser = await launch({ pinAddresses: { env: {} }, args: ['--no-proxy-server', '--proxy-bypass-list=*'] });
    try {
      const page = await browser.newPage();
      await expect(page.goto(`http://127.0.0.1:${victim.port}/`, { waitUntil: 'load' })).rejects.toThrow('ERR_');
      expect(victim.connections).toBe(0);
    } finally {
      await browser.close();
    }
  });

  describe('프록시를 거치지 않는 UDP', () => {
    let udp: UdpSocket;
    let port: number;
    let packets = 0;

    beforeAll(async () => {
      udp = createSocket('udp4');
      udp.on('message', () => (packets += 1));
      await new Promise<void>((resolve) => udp.bind(0, '127.0.0.1', resolve));
      port = udp.address().port;
    });

    afterAll(() => udp.close());

    const send = async (pin: boolean): Promise<number> => {
      const origin = `http://public.test:${site.port}`;
      const browser = await launch({ ...(pin ? { pinAddresses: pinTo(rebindingResolver(), [site.port]) } : {}), args: [`--unsafely-treat-insecure-origin-as-secure=${origin}`] });
      packets = 0;
      try {
        const page = await browser.newPage();
        await page.goto(`${origin}/ok`, { waitUntil: 'load' });
        await page.evaluate(async (udpPort: number) => {
          const peer = new RTCPeerConnection({ iceServers: [{ urls: `stun:127.0.0.1:${udpPort}` }] });
          peer.createDataChannel('d');
          await peer.setLocalDescription(await peer.createOffer());
          const Transport = (globalThis as unknown as { WebTransport?: new (url: string) => { ready: Promise<void> } }).WebTransport;
          if (Transport) new Transport(`https://127.0.0.1:${udpPort}/`).ready.catch(() => undefined);
        }, port);
        await sleep(2000);
      } finally {
        await browser.close();
      }
      return packets;
    };

    it('WebRTC·WebTransport — 고정하지 않으면 패킷이 나가고, 고정하면 0이다', async () => {
      expect(await send(false)).toBeGreaterThan(0);
      expect(await send(true)).toBe(0);
    });
  });

  describe('정리', () => {
    it('브라우저를 닫으면 프록시 포트가 남지 않는다', async () => {
      const browser = await launch({ pinAddresses: true });
      const port = await proxyPortOf(browser);
      expect(await listening(port)).toBe(true);
      await browser.close();
      expect(await listening(port)).toBe(false);
    });

    it('Chrome이 죽어도 프록시 포트가 남지 않는다', async () => {
      const browser = await launch({ pinAddresses: true });
      const port = await proxyPortOf(browser);
      const page = await browser.newPage();
      const raw = page.rawPage() as { browser(): { process(): { kill(signal: string): void } } };
      raw.browser().process().kill('SIGKILL');
      await sleep(1000);
      expect(await listening(port)).toBe(false);
      await browser.close().catch(() => undefined);
    });

    it('기동에 실패하면 듣던 서버가 남지 않는다', async () => {
      const servers = () => process.getActiveResourcesInfo().filter((name) => name === 'TCPServerWrap').length;
      const before = servers();
      // Chrome이 아닌 실행 파일 — 프록시를 연 뒤 기동이 실패한다.
      await expect(new PuppeteerBrowserLauncher().launch({ headless: true, pinAddresses: true, executablePath: process.execPath })).rejects.toThrow();
      await sleep(200);
      expect(servers()).toBe(before);
    });
  });
});

describe('startPinningProxy — 프록시 자체의 판정', () => {
  let proxy: PinningProxy;
  const dialed: string[] = [];
  const names: Record<string, string[]> = { 'mixed.test': [PUBLIC, '10.0.0.1'], 'inner.test': ['192.168.0.7'], 'six.test': ['fd00::1'] };

  beforeAll(async () => {
    proxy = await startPinningProxy(pinTo(async (hostname) => (names[hostname] ?? []).map((address) => ({ address, family: address.includes(':') ? 6 : 4 })), [], dialed));
  });

  afterAll(() => proxy.close());

  const port = () => Number(new URL(proxy.url).port);

  const connectStatus = (authority: string) =>
    new Promise<number>((resolve, reject) => {
      const request = httpRequest({ host: '127.0.0.1', port: port(), method: 'CONNECT', path: authority });
      request.on('connect', (response, socket) => (socket.destroy(), resolve(response.statusCode ?? 0)));
      request.on('error', reject);
      request.end();
    });

  const getFails = (url: string) =>
    new Promise<boolean>((resolve) => {
      const request = httpRequest({ host: '127.0.0.1', port: port(), path: url });
      request.on('response', () => resolve(false));
      request.on('error', () => resolve(true));
      request.end();
    });

  const inner = ['127.0.0.1', 'localhost', 'a.localhost', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '2130706433', '[::1]', '[fd00::1]', '[fe80::1]', '[::ffff:127.0.0.1]', 'mixed.test', 'inner.test', 'six.test', 'unknown.test'];

  it.each(inner)('%s — CONNECT는 403, 평문 요청은 끊고 연결을 시도하지 않는다', async (host) => {
    dialed.length = 0;
    expect(await connectStatus(`${host}:443`)).toBe(403);
    expect(await getFails(`http://${host}/`)).toBe(true);
    expect(dialed).toEqual([]);
  });

  it('host:port 꼴이 아닌 CONNECT는 400이다', async () => {
    expect(await connectStatus('user@public.test:443')).toBe(400);
  });

  it('닫은 뒤에는 포트가 비고 여러 번 닫아도 된다', async () => {
    const other = await startPinningProxy();
    const otherPort = Number(new URL(other.url).port);
    // 열어 둔 연결이 있어도 닫힌다.
    const idle = netConnect({ host: '127.0.0.1', port: otherPort });
    idle.on('error', () => undefined);
    await new Promise((resolve) => idle.once('connect', resolve));
    const ended = new Promise((resolve) => idle.once('close', resolve));
    await other.close();
    await other.close();
    await ended;
    expect(await listening(otherPort)).toBe(false);
  });
});

/** openssl이 없는 기계에서는 건너뛴다 — 저장소에 개인 키를 두지 않으려고 그때그때 만든다. */
const certificate = (() => {
  const dir = mkdtempSync(join(tmpdir(), 'pinning-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=secure.test', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
    return { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) };
  } catch {
    return undefined;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();

(certificate ? describe : describe.skip)('주소 고정 — https', () => {
  it('터널로 열리고 TLS 이름은 원래 이름이다', async () => {
    const names: string[] = [];
    const server = createHttpsServer(certificate!, (request, response) => {
      names.push(String((request.socket as TLSSocket & { servername?: string }).servername));
      response.end('<p>secure</p>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const browser = await launch({ pinAddresses: pinTo(rebindingResolver(), [port]), args: ['--ignore-certificate-errors'] });
    try {
      const page = await browser.newPage();
      await page.goto(`https://secure.test:${port}/`, { waitUntil: 'load' });
      expect(await page.content()).toContain('secure');
      expect(names).toContain('secure.test');
    } finally {
      await browser.close();
      server.closeAllConnections();
      server.close();
    }
  });
});
