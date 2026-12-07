/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-29
 */

import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

/** 표시 장치가 있는지 볼 때 확인하는 환경변수. 하나라도 값이 있으면 창을 띄울 수 있다. */
const DISPLAY_ENV_VARS = ['DISPLAY', 'WAYLAND_DISPLAY'] as const;

/** 로컬 X 서버 소켓이 놓이는 디렉터리. */
const X11_SOCKET_DIR = '/tmp/.X11-unix';

/**
 * 이 프로세스에 쓸 수 있는 표시 장치(X 서버·Wayland)가 있는지 본다.
 *
 * 🔴 **환경변수가 있다는 것만으로는 못 믿는다.** `.env.local`에 `DISPLAY=:0`이 늘 있어도 WSLg X 서버가 아직 안 떴거나 다시 뜨는 중이면 소켓이 없고,
 * 그때 창 브라우저는 `Missing X server or $DISPLAY`로 죽으면서 30초 WS endpoint 시간 초과를 낸다(2026-10-06 로또 크롤). 그래서 로컬 디스플레이는
 * 소켓 파일까지 본다 — `DISPLAY=:N`이면 `/tmp/.X11-unix/XN`, `WAYLAND_DISPLAY`면 `$XDG_RUNTIME_DIR/<이름>`(절대 경로면 그 경로).
 * 원격(`host:N`) X는 소켓으로 확인할 수 없어 값이 있으면 참으로 본다.
 * 맥(`darwin`)·윈도우(`win32`)는 화면이 있는 것으로 본다 — 서비스·SSH로 화면 없이 돌릴 때는 `headless:true`로 설정한다.
 */
export function hasDisplay(
  env: NodeJS.ProcessEnv = process.env,
  socketExists: (path: string) => boolean = existsSync,
  platform: NodeJS.Platform = process.platform,
): boolean {
  // 맥·윈도우는 X11·Wayland가 없어도 창 시스템이 늘 있다(로그인한 세션이면). 아래 소켓 판정은 리눅스 전용이다.
  if (platform === 'darwin' || platform === 'win32') return true;
  const display = env.DISPLAY?.trim();
  if (display) {
    const local = /^:(\d+)(?:\.\d+)?$/.exec(display);
    if (!local) return true;
    if (socketExists(`${X11_SOCKET_DIR}/X${local[1]}`)) return true;
  }
  const wayland = env.WAYLAND_DISPLAY?.trim();
  if (wayland) {
    if (isAbsolute(wayland)) return socketExists(wayland);
    const runtimeDir = env.XDG_RUNTIME_DIR?.trim();
    if (runtimeDir && socketExists(join(runtimeDir, wayland))) return true;
  }
  return false;
}

/**
 * 창 브라우저 기동 실패가 "표시 장치가 죽어 있다"는 뜻인지 본다 — 소켓이 있어도 X 서버가 죽어 있을 수 있어(WSLg 재기동) 기동을 시도한 결과로도 가른다.
 * `Missing X server or $DISPLAY`(Chrome 표준 오류)와 30초 `WS endpoint` 시간 초과가 이에 해당한다.
 */
export function isDisplayLaunchFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /Missing X server|\$DISPLAY|WS endpoint/i.test(message);
}

/**
 * `headless:false` 요청을 표시 장치 없이 그대로 들어줄 수 있는지 본다.
 *
 * 🔴 **크롤러 설정이 창모드를 요구해도, 이 프로세스에 표시 장치가 없으면 launch 자체가
 * `Missing X server or $DISPLAY`로 실패한다**(프로세스가 DISPLAY 없이 뜬 뒤에는
 * 계속 이 오류만 난다). 설정을 고치지 않고
 * 여기서 headless로 내려 계속 동작하게 한다.
 */
export function shouldForceHeadless(
  requestedHeadless: boolean | 'shell' | undefined,
  env: NodeJS.ProcessEnv = process.env,
  socketExists: (path: string) => boolean = existsSync,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return requestedHeadless === false && !hasDisplay(env, socketExists, platform);
}

/**
 * headless 브라우저에 넘길 환경변수. headless면 `DISPLAY`·`WAYLAND_DISPLAY`를 뺀 복사본을, 창을 띄울 때는 `undefined`(그대로 상속)를 돌려준다.
 *
 * 🔴 **headless인데 `DISPLAY`가 살아 있으면 Chrome이 X 서버에 붙으려다 기동이 1분 가까이 걸린다**(2026-10-06 실측: `DISPLAY=:0`에서 기동 57.7초,
 * 없으면 0.28초). WSL mirrored 네트워크는 닫힌 로컬 포트(X11 TCP 폴백 127.0.0.1:6000)의 연결에 거절을 돌려주지 않고 무응답으로 둬서, GPU 프로세스가
 * SYN-SENT에서 멈추고 그 브라우저의 모든 페이지가 CDP에 응답하지 않는다(Navigation timeout·Network.enable timed out). `DISPLAY`는 창을 띄우는
 * 프로필 브라우저를 위해 `.env.local`에 있으므로 값을 없애지 않고, headless 브라우저에만 건네지 않는다.
 */
export function browserLaunchEnv(
  headless: boolean | 'shell' | undefined,
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv | undefined {
  if (headless === false) return undefined;
  const copy: NodeJS.ProcessEnv = { ...env };
  for (const name of DISPLAY_ENV_VARS) delete copy[name];
  return copy;
}
