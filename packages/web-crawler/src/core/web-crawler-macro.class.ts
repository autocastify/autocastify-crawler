/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import {
  DefaultBrowserCondition,
  DefaultBrowserMacro,
  type BrowserCondition,
  type CrawlerPage,
  type MacroExtension,
} from '@autocast/browser';
import type { ExpressLangMacro } from '../types/web-crawler.type.js';
import { expressLang, templateToValue } from './common-utils.js';

/** 매크로 실행 실패 오류·계약은 `@autocast/browser`가 소유한다. 기존 이름으로 재수출한다. */
export { BrowserMacroError as WebCrawlerMacroError } from '@autocast/browser';
export type { BrowserMacro as WebCrawlerMacro } from '@autocast/browser';

/**
 * 임의 코드(`EXPRESS`) 매크로.
 *
 * 🔴 **공용 브라우저 패키지가 이것을 갖지 않는 이유는 `rawPage()`로 드라이버 원본을 꺼내기
 * 때문이다.** 드라이버를 바꾸면 여기 적힌 코드가 그대로 깨지므로, 이 위험을 감수하는 크롤러만
 * 주입한다 — 주입하지 않은 호출자에게는 `UNSUPPORTED_MACRO_ACTION`으로 거절된다.
 */
const expressMacroExtension: MacroExtension = {
  action: 'EXPRESS',
  async execute(page: CrawlerPage, macro): Promise<undefined> {
    const express = macro as ExpressLangMacro;
    await expressLang(express.code, { page: page.rawPage(), env: process.env, ...express.context });
    return undefined;
  },
};

/** 크롤러가 쓰는 매크로 실행기다. 선언적 매크로는 공용 구현이 돌고 `EXPRESS`만 여기서 붙는다. */
export class DefaultWebCrawlerMacro extends DefaultBrowserMacro {
  constructor(condition: BrowserCondition = new DefaultBrowserCondition()) {
    super({ condition, resolveText: templateToValue, extensions: [expressMacroExtension] });
  }
}

/** 앱이 시크릿 저장소를 `LOGIN`에 연결할 때 쓰는 계약이다(API는 `@autocast/browser`를 직접 의존하지 않는다). */
export { EnvSecretResolver, isHostAllowed, SecretError, setDefaultSecretResolver } from '@autocast/browser';
export type { SecretResolver, SecretTarget } from '@autocast/browser';
