/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import * as luxon from 'luxon';
import {
  ConcatConverterSpec,
  ConverterSpec,
  DateTimeConverterSpec,
  ExpressLangConverterSpec,
  ReplaceConverterSpec,
} from '../types/web-crawler.type.js';

/** WebCrawlerConverter 공개 계약을 정의한다. */
export interface WebCrawlerConverter {
  process(converter: ConverterSpec, value: string): string;
}

/** WebCrawlerConverterFactory 구현을 제공한다. */
export class WebCrawlerConverterFactory implements WebCrawlerConverter {
  private readonly _converters: Record<string, WebCrawlerConverter>;

  constructor() {
    this._converters = {
      EXPRESS: new ExpressLangConverter(),
      CONCAT: new ConcatConverter(),
      REPLACE: new ReplaceConverter(),
      DATETIME: new DateTimeConverter(),
    };
  }

  public process(converter: ConverterSpec, value: string): string {
    if (this.isValidAction(converter.action)) {
      const converterInstance = this._converters[converter.action];
      return converterInstance.process(converter, value);
    }

    throw new Error(`Unsupported converter action: ${converter.action}`);
  }

  private isValidAction(action: string): action is keyof typeof this._converters {
    return action in this._converters;
  }
}

/** ExpressLangConverter 구현을 제공한다. */
export class ExpressLangConverter implements WebCrawlerConverter {
  private isExpressLangConverter(converter: ConverterSpec): converter is ExpressLangConverterSpec {
    return converter.action === 'EXPRESS';
  }

  public process(converter: ExpressLangConverterSpec, value: string): string {
    if (!this.isExpressLangConverter(converter)) {
      throw new Error('Invalid converter type for ExpressLang');
    }

    try {
      const { code, context } = converter;
      const mergedContext = { luxon, value, ...context };
      const keys = Object.keys(mergedContext);
      const values = Object.values(mergedContext);
      const syncFunction = new Function(...keys, code);
      return syncFunction(...values) as string;
    } catch (error) {
      throw new Error('Expression evaluation failed', { cause: error });
    }
  }
}

/** ConcatConverter 구현을 제공한다. */
export class ConcatConverter implements WebCrawlerConverter {
  private isConcatConverter(converter: ConverterSpec): converter is ConcatConverterSpec {
    return converter.action === 'CONCAT';
  }

  public process(converter: ConcatConverterSpec, value: string): string {
    if (!this.isConcatConverter(converter)) {
      throw new Error('Invalid converter type for Concat');
    }

    const { text, position = 'AFTER' } = converter;
    return position === 'BEFORE' ? `${text}${value}` : `${value}${text}`;
  }
}

/** ReplaceConverter 구현을 제공한다. */
export class ReplaceConverter implements WebCrawlerConverter {
  private isReplaceConverter(converter: ConverterSpec): converter is ReplaceConverterSpec {
    return converter.action === 'REPLACE';
  }

  public process(converter: ReplaceConverterSpec, value: string): string {
    if (!this.isReplaceConverter(converter)) {
      throw new Error('Invalid converter type for Replace');
    }

    const { pattern, replacement } = converter;
    // undefined를 명시적으로 빈 문자열로 변환
    const replacementStr = replacement ?? '';

    let regex: RegExp;
    try {
      regex = new RegExp(pattern, 'g');
    } catch {
      return value.replace(pattern, replacementStr);
    }

    return value.replace(regex, replacementStr);
  }
}

/** DateTimeConverter 구현을 제공한다. */
export class DateTimeConverter implements WebCrawlerConverter {
  private isDateTimeConverter(converter: ConverterSpec): converter is DateTimeConverterSpec {
    return converter.action === 'DATETIME';
  }


  public process(converter: DateTimeConverterSpec, value: string): string {
    try {
      if (!this.isDateTimeConverter(converter)) {
        throw new Error('[DateTimeConverter] Invalid converter type for DateTime');
      }


      // 빈 값이면 그대로 반환 (변환 안 함)
      if (!value || value.trim() === '') {
        return value;
      }


      const { format } = converter;


      // 지정된 format으로 파싱
      const dateTime = luxon.DateTime.fromFormat(value, format, { zone: 'Asia/Seoul' });


      if (!dateTime.isValid) {
        throw new Error(`[DateTimeConverter] Unable to parse date with format "${format}": ${value}`);
      }


      // UTC로 변환 후 ISO 8601 형식 (Z 표기)
      const isoString = dateTime.toUTC().toISO({ suppressMilliseconds: true });


      if (!isoString) {
        throw new Error(`[DateTimeConverter] Unable to convert date to ISO format: ${value}`);
      }


      return isoString;
    } catch (error) {
      console.error('[DateTimeConverter] Error occurred:', error instanceof Error ? error.message : String(error));
      return value;
    }
  }
}
