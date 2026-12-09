/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-29
 */
import { browserLaunchEnv, hasDisplay as hasDisplayOn, isDisplayLaunchFailure, shouldForceHeadless as shouldForceHeadlessOn } from '../src/display.js';

// 🔴 소켓 판정은 리눅스 전용이다 — 맥·윈도우는 늘 화면이 있다고 본다. 시험이 돌리는 OS에 따라 갈리지 않게 리눅스로 고정한다.
const hasDisplay = (env: NodeJS.ProcessEnv, socketExists: (path: string) => boolean) => hasDisplayOn(env, socketExists, 'linux');
const shouldForceHeadless = (requested: boolean | 'shell' | undefined, env: NodeJS.ProcessEnv, socketExists: (path: string) => boolean) =>
  shouldForceHeadlessOn(requested, env, socketExists, 'linux');

const socketsAt = (...paths: string[]) => (path: string) => paths.includes(path);
const noSockets = socketsAt();

describe('쓸 수 있는 표시 장치 — 환경변수만이 아니라 소켓까지 본다(2026-10-06 로또 크롤: DISPLAY=:0인데 X 서버가 없어 30초씩 막혔다)', () => {
  it('DISPLAY·WAYLAND_DISPLAY 둘 다 없거나 빈 값이면 없다', () => {
    expect(hasDisplay({}, noSockets)).toBe(false);
    expect(hasDisplay({ DISPLAY: '' }, noSockets)).toBe(false);
  });

  it('DISPLAY=:N은 /tmp/.X11-unix/XN 소켓이 있을 때만 있다', () => {
    expect(hasDisplay({ DISPLAY: ':0' }, socketsAt('/tmp/.X11-unix/X0'))).toBe(true);
    expect(hasDisplay({ DISPLAY: ':0.0' }, socketsAt('/tmp/.X11-unix/X0'))).toBe(true);
    expect(hasDisplay({ DISPLAY: ':0' }, noSockets)).toBe(false);
    expect(hasDisplay({ DISPLAY: ':99' }, socketsAt('/tmp/.X11-unix/X0'))).toBe(false);
  });

  it('WAYLAND_DISPLAY는 $XDG_RUNTIME_DIR 아래 소켓이 있을 때만 있다(절대 경로면 그 경로)', () => {
    expect(hasDisplay({ WAYLAND_DISPLAY: 'wayland-0', XDG_RUNTIME_DIR: '/run/u' }, socketsAt('/run/u/wayland-0'))).toBe(true);
    expect(hasDisplay({ WAYLAND_DISPLAY: 'wayland-0', XDG_RUNTIME_DIR: '/run/u' }, noSockets)).toBe(false);
    expect(hasDisplay({ WAYLAND_DISPLAY: 'wayland-0' }, socketsAt('/run/u/wayland-0'))).toBe(false);
    expect(hasDisplay({ WAYLAND_DISPLAY: '/x/w0' }, socketsAt('/x/w0'))).toBe(true);
  });

  it('DISPLAY 소켓이 없어도 Wayland 소켓이 있으면 있다', () => {
    const env = { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0', XDG_RUNTIME_DIR: '/run/u' };
    expect(hasDisplay(env, socketsAt('/run/u/wayland-0'))).toBe(true);
  });

  it('원격 X(host:N)는 소켓으로 확인할 수 없어 값이 있으면 있다고 본다', () => {
    expect(hasDisplay({ DISPLAY: 'remote:0' }, noSockets)).toBe(true);
  });

  it('🔴 headless:false 요청인데 쓸 수 있는 표시 장치가 없으면 headless로 내린다', () => {
    expect(shouldForceHeadless(false, {}, noSockets)).toBe(true);
    expect(shouldForceHeadless(false, { DISPLAY: ':0' }, noSockets)).toBe(true);
  });

  it('소켓이 있으면 headless:false 요청을 그대로 둔다', () => {
    expect(shouldForceHeadless(false, { DISPLAY: ':0' }, socketsAt('/tmp/.X11-unix/X0'))).toBe(false);
  });

  it('headless:false를 요청하지 않았으면 표시 장치와 무관하게 손대지 않는다', () => {
    expect(shouldForceHeadless(true, {}, noSockets)).toBe(false);
    expect(shouldForceHeadless(undefined, {}, noSockets)).toBe(false);
    expect(shouldForceHeadless('shell', {}, noSockets)).toBe(false);
  });
});

describe('맥·윈도우는 소켓과 무관하게 화면이 있다', () => {
  it.each(['darwin', 'win32'] as const)('%s', (platform) => {
    expect(hasDisplayOn({}, noSockets, platform)).toBe(true);
    expect(shouldForceHeadlessOn(false, {}, noSockets, platform)).toBe(false);
  });
});

describe('isDisplayLaunchFailure — 소켓이 있어도 X 서버가 죽어 있으면 기동이 실패한다', () => {
  it('Missing X server·WS endpoint 시간 초과는 표시 장치 실패로 본다', () => {
    expect(isDisplayLaunchFailure(new Error('Missing X server or $DISPLAY'))).toBe(true);
    expect(isDisplayLaunchFailure(new Error('Timed out after 30000 ms while waiting for the WS endpoint URL to appear in stdout!'))).toBe(true);
  });

  it('다른 기동 오류(프로필 잠금 등)는 아니다', () => {
    expect(isDisplayLaunchFailure(new Error('The profile appears to be in use: SingletonLock'))).toBe(false);
  });
});

describe('browserLaunchEnv — headless 브라우저에 DISPLAY를 건네면 Chrome 기동이 1분 가까이 걸린다(WSL mirrored, 2026-10-06 실측)', () => {
  const env = { DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0', HOME: '/users/x' };

  it('headless면 DISPLAY·WAYLAND_DISPLAY를 뺀 복사본을 돌려주고 원본은 건드리지 않는다', () => {
    for (const headless of [true, 'shell', undefined] as const) {
      expect(browserLaunchEnv(headless, env)).toEqual({ HOME: '/users/x' });
    }
    expect(env.DISPLAY).toBe(':0');
  });

  it('창을 띄울 때(headless:false)는 환경을 그대로 상속한다', () => {
    expect(browserLaunchEnv(false, env)).toBeUndefined();
  });
});
