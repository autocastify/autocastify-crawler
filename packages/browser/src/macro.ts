/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import type { CrawlerPage } from './browser-port.js';
import { scrollPageToBottom } from './auto-scroll.js';
import { DefaultBrowserCondition, type BrowserCondition } from './condition.js';
import { getDefaultSecretResolver, hostOf, SecretError, type SecretResolver } from './secret-resolver.js';
import type {
  AutoScrollMacro,
  BaseMacro,
  ClickMacro,
  CollectionMacroPhase,
  DismissOverlayMacro,
  LoginMacro,
  MacroExecutionDetails,
  MacroExecutionResult,
  MacroTriggerType,
  TypeMacro,
} from './macro.type.js';

/** 매크로 실행 실패와 안전한 오류 코드를 함께 전달한다. */
export class BrowserMacroError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'BrowserMacroError';
  }
}

/**
 * 이 패키지가 모르는 동작을 처리하는 주입 지점이다.
 *
 * 🔴 **임의 코드 실행(`EXPRESS`)이 여기 있는 이유다.** 그것은 `rawPage()`로 드라이버 원본을
 * 꺼내야 하므로 이 패키지가 지키는 드라이버 격리를 깨뜨린다 — 필요한 호출자만 주입하고,
 * 주입하지 않은 호출자에게는 그대로 거절된다.
 */
export interface MacroExtension {
  readonly action: string;
  execute(page: CrawlerPage, macro: BaseMacro): Promise<MacroExecutionDetails | undefined>;
}

/** 매크로 실행기를 구성하는 값이다. */
export interface BrowserMacroOptions {
  condition?: BrowserCondition;
  /**
   * `TYPE` 매크로의 입력 텍스트를 확정한다. 기본은 그대로 쓴다.
   *
   * 🔴 **템플릿 치환을 이 패키지가 갖지 않기 위한 자리다.** 웹 크롤러의 `${...}`는 `eval`로
   * 평가되는데, 그것을 공용 패키지에 두면 모든 호출자가 임의 코드 실행 경로를 갖게 된다.
   */
  resolveText?: (text: string) => string;
  extensions?: readonly MacroExtension[];
  /** `LOGIN`의 계정 값을 꺼낸다. 기본은 앱이 정한 기본 resolver(처음엔 `process.env`)다. */
  secrets?: SecretResolver;
}

/**
 * 매크로 실행 공개 계약을 정의한다.
 *
 * 🔴 **매크로 목록을 제네릭으로 받는다.** `BaseMacro[]`로 고정하면 호출자가 넘기는 구체 매크로
 * 리터럴이 초과 속성으로 거절되고, 확장이 자기 모양의 매크로를 넘길 수도 없다.
 */
export interface BrowserMacro {
  invoke<M extends BaseMacro>(
    page: CrawlerPage,
    trigger: MacroTriggerType,
    macroSpecs?: readonly M[],
    phase?: CollectionMacroPhase,
  ): Promise<MacroExecutionResult[]>;
}

const delay = async (milliseconds: number): Promise<void> => {
  await new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
};

/** 선언적 매크로를 실행하는 기본 구현이다. */
export class DefaultBrowserMacro implements BrowserMacro {
  private readonly condition: BrowserCondition;
  private readonly resolveText: (text: string) => string;
  private readonly extensions: Map<string, MacroExtension>;
  private readonly secrets: SecretResolver | undefined;

  constructor(options: BrowserMacroOptions = {}) {
    this.condition = options.condition ?? new DefaultBrowserCondition();
    this.resolveText = options.resolveText ?? ((text) => text);
    this.secrets = options.secrets;
    this.extensions = new Map((options.extensions ?? []).map((extension) => [extension.action, extension]));
  }

  private readonly isClickMacro = (macro: BaseMacro): macro is ClickMacro => macro.action === 'CLICK';
  private readonly isTypeMacro = (macro: BaseMacro): macro is TypeMacro => macro.action === 'TYPE';
  private readonly isAutoScrollMacro = (macro: BaseMacro): macro is AutoScrollMacro =>
    macro.action === 'AUTO-SCROLL-DOWN';
  private readonly isDismissOverlayMacro = (macro: BaseMacro): macro is DismissOverlayMacro =>
    macro.action === 'DISMISS-OVERLAY';
  private readonly isLoginMacro = (macro: BaseMacro): macro is LoginMacro => macro.action === 'LOGIN';

  private async waitForSuccess(page: CrawlerPage, macro: BaseMacro): Promise<void> {
    if (!macro.successCondition) return;
    const timeout = 10_000;
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeout) {
      if (await this.condition.matches(page, macro.successCondition)) return;
      await delay(250);
    }
    throw new BrowserMacroError('MACRO_SUCCESS_CONDITION_FAILED', `${macro.action} 성공 조건을 충족하지 못했습니다.`);
  }

  private async dismissOverlay(page: CrawlerPage, macro: DismissOverlayMacro): Promise<void> {
    for (const strategy of macro.strategies) {
      if (strategy === 'CLICK' && macro.closeSelector) {
        await page.waitForSelector(macro.closeSelector, { visible: true });
        await page.click(macro.closeSelector);
      } else if (strategy === 'ESCAPE') {
        await page.press('Escape');
      } else if (strategy === 'REMOVE' || strategy === 'HIDE') {
        await page.evaluate(
          (selectors, hide) => {
            for (const selector of selectors) {
              if (!selector) continue;
              for (const element of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
                if (hide) element.style.setProperty('display', 'none', 'important');
                else element.remove();
              }
            }
          },
          [macro.selector, macro.backdropSelector],
          strategy === 'HIDE',
        );
      } else if (strategy === 'RESTORE_SCROLL') {
        await page.evaluate(() => {
          for (const element of [document.documentElement, document.body]) {
            if (!element) continue;
            element.style.removeProperty('overflow');
            element.style.removeProperty('position');
            element.style.removeProperty('height');
          }
        });
      }
    }
  }

  /** 계정 값을 resolver로 읽는다. 없으면 기존 코드(`LOGIN_SECRET_MISSING`), 허용 범위 밖이면 `SECRET_NOT_ALLOWED`다. */
  private async loginSecrets(macro: LoginMacro): Promise<{ username: string; password: string }> {
    const resolver = this.secrets ?? getDefaultSecretResolver();
    const target = { kind: 'domain', host: hostOf(macro.loginUrl) } as const;
    try {
      return {
        username: await resolver.resolve(macro.usernameSecret, target),
        password: await resolver.resolve(macro.passwordSecret, target),
      };
    } catch (error) {
      if (!(error instanceof SecretError)) throw error;
      if (error.code === 'SECRET_MISSING') {
        throw new BrowserMacroError('LOGIN_SECRET_MISSING', '로그인 Secret이 없습니다.');
      }
      throw new BrowserMacroError(error.code, error.message);
    }
  }

  private async login(page: CrawlerPage, macro: LoginMacro): Promise<void> {
    const { username, password } = await this.loginSecrets(macro);

    const originalUrl = page.url();
    if (originalUrl !== macro.loginUrl) await page.goto(macro.loginUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(macro.usernameSelector, { visible: true });
    await page.type(macro.usernameSelector, username);
    await page.waitForSelector(macro.passwordSelector, { visible: true });
    await page.type(macro.passwordSelector, password);
    await page.waitForSelector(macro.submitSelector, { visible: true });
    await page.click(macro.submitSelector);
    await this.waitForSuccess(page, macro);
    if (page.url() !== originalUrl) await page.goto(originalUrl, { waitUntil: 'networkidle' });
  }

  private async execute(page: CrawlerPage, macro: BaseMacro): Promise<MacroExecutionDetails | undefined> {
    if (this.isClickMacro(macro)) {
      if (macro.text !== undefined && macro.text.length > 0) {
        await page.clickByText(macro.selector, macro.text);
      } else {
        await page.waitForSelector(macro.selector, { visible: true });
        await page.click(macro.selector);
      }
    } else if (this.isTypeMacro(macro)) {
      await page.waitForSelector(macro.selector, { visible: true });
      await page.type(macro.selector, this.resolveText(macro.text));
    } else if (this.isAutoScrollMacro(macro)) {
      const result = await scrollPageToBottom(page, macro);
      const hasMinimumItems = result.finalItemCount >= (macro.minimumItemCount ?? 0);
      const hasMinimumGrowth = result.finalItemCount - result.initialItemCount >= (macro.minimumGrowth ?? 0);
      if (result.reason === 'BLOCKED') {
        throw new BrowserMacroError('SCROLL_BLOCKED', '페이지 또는 컨테이너가 스크롤되지 않습니다.');
      }
      if (!hasMinimumItems || !hasMinimumGrowth) {
        throw new BrowserMacroError('AUTO_SCROLL_INCOMPLETE', '오토스크롤 최소 수집 조건을 충족하지 못했습니다.');
      }
      return { ...result };
    } else if (this.isDismissOverlayMacro(macro)) {
      await this.dismissOverlay(page, macro);
    } else if (this.isLoginMacro(macro)) {
      await this.login(page, macro);
      return { loginRecovered: true };
    } else {
      const extension = this.extensions.get(macro.action);
      if (!extension) {
        throw new BrowserMacroError('UNSUPPORTED_MACRO_ACTION', `${macro.action} 매크로를 실행할 수 없습니다.`);
      }
      const details = await extension.execute(page, macro);
      await this.waitForSuccess(page, macro);
      return details;
    }

    await this.waitForSuccess(page, macro);
    return undefined;
  }

  public async invoke<M extends BaseMacro>(
    page: CrawlerPage,
    trigger: MacroTriggerType,
    macroSpecs?: readonly M[],
    phase?: CollectionMacroPhase,
  ): Promise<MacroExecutionResult[]> {
    const results: MacroExecutionResult[] = [];
    for (const macro of macroSpecs ?? []) {
      if (macro.trigger !== trigger) continue;
      if (trigger === 'COLLECTION' && (macro.phase ?? 'BEFORE_WAIT') !== (phase ?? 'BEFORE_WAIT')) continue;

      const startedAt = Date.now();
      if (!(await this.condition.matches(page, macro.when))) {
        results.push({
          action: macro.action,
          trigger,
          status: 'SKIPPED',
          attempts: 0,
          elapsedMs: Date.now() - startedAt,
        });
        continue;
      }

      const maxAttempts = Math.max(1, macro.maxAttempts ?? 1);
      let lastError: unknown;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          const details = await this.execute(page, macro);
          const result: MacroExecutionResult = {
            action: macro.action,
            trigger,
            status: 'SUCCEEDED',
            attempts: attempt,
            elapsedMs: Date.now() - startedAt,
            details,
          };
          console.info('browser macro', result);
          results.push(result);
          lastError = undefined;
          break;
        } catch (error) {
          lastError = error;
          if (attempt < maxAttempts) await delay(250);
        }
      }

      if (lastError) {
        const reason = lastError instanceof BrowserMacroError ? lastError.code : 'MACRO_EXECUTION_FAILED';
        const result: MacroExecutionResult = {
          action: macro.action,
          trigger,
          status: 'FAILED',
          reason,
          attempts: maxAttempts,
          elapsedMs: Date.now() - startedAt,
        };
        console.warn('browser macro failed', result);
        results.push(result);
        if ((macro.onFailure ?? 'ERROR') === 'ERROR') throw lastError;
      }
    }
    return results;
  }
}
