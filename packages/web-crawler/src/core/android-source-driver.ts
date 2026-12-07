/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */
import type { AndroidCrawlStep } from '../types/web-crawler.type.js';

/** 번호가 붙은 안드로이드 화면 이동 단계 — `index`는 1부터다. */
export type AndroidDriverStep = AndroidCrawlStep & { index: number };

/** 기기(또는 에뮬레이터) 하나를 열어 둔 세션이다. 수집이 끝나면 `release`로 닫는다. */
export interface AndroidSourceDevice {
  /** 앱 패키지나 주소를 연다. 둘 다 없으면 지금 화면에서 시작한다. */
  start(target: { package?: string; url?: string }): Promise<void>;
  /** 화면 글자 조건(`when`)이 지금 화면에 맞는지 본다. */
  matches(when: NonNullable<AndroidCrawlStep['when']>): Promise<boolean>;
  /** 이동 단계 하나를 실행한다. 알 수 없는 단계면 던진다. */
  run(step: AndroidDriverStep): Promise<void>;
  /** 지금 화면 구조를 `uiautomator dump` XML 문자열로 돌려준다. */
  dumpUi(): Promise<string>;
  /** 화면을 밀어 넘긴다. 시간은 밀리초다. */
  swipe(from: [number, number], to: [number, number], durationMs: number): Promise<void>;
  /** `dumpsys window` 출력 — 맨 앞 앱(`mCurrentFocus`)을 읽는 데 쓴다. 못 읽으면 빈 문자열. */
  dumpsysWindow(): Promise<string>;
  /** 기기 잠금·에뮬레이터 같은 자원을 돌려준다. */
  release(): Promise<void>;
}

/** 안드로이드 수집을 실제로 하는 구현이다. 이 저장소는 인터페이스만 갖고, 구현은 쓰는 쪽이 꽂는다. */
export interface AndroidSourceDriver {
  /** 단계가 이 구현이 아는 것인지 기기를 열기 전에 검사한다. 문제가 있으면 사유를, 없으면 `undefined`. */
  validateStep?(step: AndroidDriverStep): string | undefined;
  /** 시리얼의 기기를 열어 세션을 돌려준다. */
  open(options: { serial: string; onLog?: (message: string) => void }): Promise<AndroidSourceDevice>;
}

/** 안드로이드 소스를 수집하려는데 구현이 꽂혀 있지 않을 때 던진다. */
export class AndroidDriverNotConfiguredError extends Error {
  constructor() {
    super('안드로이드 구현 없음 — ANDROID 소스는 androidDriver를 꽂아야 수집한다');
    this.name = 'AndroidDriverNotConfiguredError';
  }
}
