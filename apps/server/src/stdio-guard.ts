/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import { format } from 'node:util';

/**
 * 🔴 stdio MCP에서 stdout은 JSON-RPC 전용이다 — 진단 출력 한 줄이 섞이면 클라이언트가 `invalid character 'B'`로 끊는다.
 * `console.log`·`info`·`debug`를 stderr로 돌린다(`warn`·`error`는 원래 stderr). 하위 패키지가 `console.info`를 써도 새지 않는다.
 * Chrome 자식 프로세스는 puppeteer가 파이프로 받아 부모 stdout에 붙이지 않는다(`dumpio` 꺼짐) — 시험이 확인한다.
 * 돌려주는 함수를 부르면 원래대로 되돌린다.
 */
export function redirectConsoleToStderr(): () => void {
  const originals = { log: console.log, info: console.info, debug: console.debug };
  const toStderr = (...args: unknown[]): void => void process.stderr.write(`${format(...args)}\n`);
  console.log = toStderr;
  console.info = toStderr;
  console.debug = toStderr;
  return () => Object.assign(console, originals);
}
