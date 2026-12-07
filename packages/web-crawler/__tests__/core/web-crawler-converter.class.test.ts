/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import {
  ConcatConverter,
  ExpressLangConverter,
  ReplaceConverter,
  WebCrawlerConverterFactory,
} from '../../src/core/web-crawler-converter.class.js';
import { ConcatConverterSpec, ConverterSpec, ExpressLangConverterSpec, ReplaceConverterSpec } from '../../src/index.js';

describe('WebCrawlerConverterFactory', () => {
  let factory: WebCrawlerConverterFactory;

  beforeEach(() => {
    factory = new WebCrawlerConverterFactory();
  });

  it('should process EXPRESS converter with value parameter', () => {
    const converter: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'return value + " processed"',
      context: {},
    };

    const result = factory.process(converter, 'test');
    expect(result).toBe('test processed');
  });

  it('should process CONCAT converter with AFTER position', () => {
    const converter: ConcatConverterSpec = {
      action: 'CONCAT',
      text: ' World',
    };

    const result = factory.process(converter, 'Hello');
    expect(result).toBe('Hello World');
  });

  it('should process CONCAT converter with BEFORE position', () => {
    const converter: ConcatConverterSpec = {
      action: 'CONCAT',
      text: 'Hello ',
      position: 'BEFORE',
    };

    const result = factory.process(converter, 'World');
    expect(result).toBe('Hello World');
  });

  it('should process REPLACE converter correctly', () => {
    const converter: ReplaceConverterSpec = {
      action: 'REPLACE',
      pattern: 'World',
      replacement: 'TypeScript',
    };

    const result = factory.process(converter, 'Hello World');
    expect(result).toBe('Hello TypeScript');
  });

  it('should throw error for unsupported action', () => {
    const converter = {
      action: 'INVALID',
    } as unknown as ConverterSpec;

    expect(() => factory.process(converter, 'test')).toThrow('Unsupported converter action: INVALID');
  });
});

describe('ExpressLangConverter', () => {
  let converter: ExpressLangConverter;

  beforeEach(() => {
    converter = new ExpressLangConverter();
  });

  it('should evaluate expression with value parameter', () => {
    const spec: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'return value.toUpperCase()',
      context: {},
    };

    const result = converter.process(spec, 'hello');
    expect(result).toBe('HELLO');
  });

  it('should evaluate arithmetic expression with value', () => {
    const spec: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'return parseInt(value) + 10',
      context: {},
    };

    const result = converter.process(spec, '5');
    expect(result).toBe(15);
  });

  it('should use context variables along with value', () => {
    const spec: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'return value + " - " + greeting',
      context: { greeting: 'Hello' },
    };

    const result = converter.process(spec, 'World');
    expect(result).toBe('World - Hello');
  });

  it('should have access to luxon library (real luxon test)', () => {
    const spec: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'return typeof luxon.DateTime.now',
      context: {},
    };

    const result = converter.process(spec, 'test');
    expect(result).toBe('function');
  });

  it('should handle current year with luxon', () => {
    const spec: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'return luxon.DateTime.now().year >= 2025',
      context: {},
    };

    const result = converter.process(spec, 'test');
    expect(result).toBe(true);
  });

  it('should handle complex expressions with object manipulation', () => {
    const spec: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'return JSON.parse(value).items.map(item => item.name).join(", ")',
      context: {},
    };

    const jsonValue = JSON.stringify({
      items: [{ name: 'Apple' }, { name: 'Banana' }, { name: 'Orange' }],
    });

    const result = converter.process(spec, jsonValue);
    expect(result).toBe('Apple, Banana, Orange');
  });

  it('should throw error for invalid expression', () => {
    const spec: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'invalidVariable.undefinedMethod()',
      context: {},
    };

    expect(() => converter.process(spec, 'test')).toThrow('Expression evaluation failed');
  });

  it('should throw error for wrong converter type', () => {
    const spec = {
      action: 'CONCAT',
      text: 'test',
    } as unknown as ExpressLangConverterSpec;

    expect(() => converter.process(spec, 'value')).toThrow('Invalid converter type for ExpressLang');
  });

  it('should handle empty context', () => {
    const spec: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'return value.length',
      context: undefined,
    };

    const result = converter.process(spec, 'hello');
    expect(result).toBe(5);
  });

  it('should handle string operations with context', () => {
    const spec: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'return prefix + value.substring(0, maxLength)',
      context: { prefix: 'Result: ', maxLength: 3 },
    };

    const result = converter.process(spec, 'hello world');
    expect(result).toBe('Result: hel');
  });
});

describe('ConcatConverter', () => {
  let converter: ConcatConverter;

  beforeEach(() => {
    converter = new ConcatConverter();
  });

  it('should concatenate with BEFORE position', () => {
    const spec: ConcatConverterSpec = {
      action: 'CONCAT',
      text: 'Hello ',
      position: 'BEFORE',
    };

    const result = converter.process(spec, 'World');
    expect(result).toBe('Hello World');
  });

  it('should concatenate with AFTER position', () => {
    const spec: ConcatConverterSpec = {
      action: 'CONCAT',
      text: ' World',
      position: 'AFTER',
    };

    const result = converter.process(spec, 'Hello');
    expect(result).toBe('Hello World');
  });

  it('should default to AFTER position when not specified', () => {
    const spec: ConcatConverterSpec = {
      action: 'CONCAT',
      text: ' World',
    };

    const result = converter.process(spec, 'Hello');
    expect(result).toBe('Hello World');
  });

  it('should handle empty strings', () => {
    const spec: ConcatConverterSpec = {
      action: 'CONCAT',
      text: 'Hello',
      position: 'BEFORE',
    };

    const result = converter.process(spec, '');
    expect(result).toBe('Hello');
  });

  it('should handle special characters', () => {
    const spec: ConcatConverterSpec = {
      action: 'CONCAT',
      text: '\n\t',
      position: 'BEFORE',
    };

    const result = converter.process(spec, 'content');
    expect(result).toBe('\n\tcontent');
  });

  it('should throw error for wrong converter type', () => {
    const spec = {
      action: 'EXPRESS',
      syntax: 'test',
    } as unknown as ConcatConverterSpec;

    expect(() => converter.process(spec, 'value')).toThrow('Invalid converter type for Concat');
  });
});

describe('ReplaceConverter', () => {
  let converter: ReplaceConverter;

  beforeEach(() => {
    converter = new ReplaceConverter();
  });

  it('should handle undefined replacement as empty string', () => {
    const spec: ReplaceConverterSpec = {
      action: 'REPLACE',
      pattern: 'undefined',
      replacement: undefined as unknown as string,
    };

    const result = converter.process(spec, '두산에너빌리티undefined');
    expect(result).toBe('두산에너빌리티');
  });

  it('should handle missing replacement property', () => {
    const spec = {
      action: 'REPLACE',
      pattern: 'undefined',
      // replacement 속성이 없음
    } as ReplaceConverterSpec;

    const result = converter.process(spec, '두산에너빌리티undefined');
    expect(result).toBe('두산에너빌리티');
  });

  it('should handle null replacement as empty string', () => {
    const spec: ReplaceConverterSpec = {
      action: 'REPLACE',
      pattern: 'test',
      replacement: null as unknown as string,
    };

    const result = converter.process(spec, 'hello test world');
    expect(result).toBe('hello  world');
  });

  it('should handle undefined replacement with regex pattern', () => {
    const spec: ReplaceConverterSpec = {
      action: 'REPLACE',
      pattern: '\\d+',
      replacement: undefined as unknown as string,
    };

    const result = converter.process(spec, 'Product123Code456');
    expect(result).toBe('ProductCode');
  });

  it('should handle empty string replacement explicitly', () => {
    const spec: ReplaceConverterSpec = {
      action: 'REPLACE',
      pattern: ' World',
      replacement: '',
    };

    const result = converter.process(spec, 'Hello World');
    expect(result).toBe('Hello');
  });

  it('should replace simple string', () => {
    const spec: ReplaceConverterSpec = {
      action: 'REPLACE',
      pattern: 'World',
      replacement: 'TypeScript',
    };

    const result = converter.process(spec, 'Hello World');
    expect(result).toBe('Hello TypeScript');
  });

  it('should replace first occurrence only (without global flag)', () => {
    const spec: ReplaceConverterSpec = {
      action: 'REPLACE',
      pattern: 'test',
      replacement: 'demo',
    };

    const result = converter.process(spec, 'test test test');
    expect(result).toBe('demo demo demo');
  });

  it('should handle regex patterns', () => {
    const spec: ReplaceConverterSpec = {
      action: 'REPLACE',
      pattern: '\\d+',
      replacement: 'X',
    };

    const result = converter.process(spec, 'Hello123World456');
    expect(result).toBe('HelloXWorldX');
  });

  it('should handle case when pattern not found', () => {
    const spec: ReplaceConverterSpec = {
      action: 'REPLACE',
      pattern: 'NotFound',
      replacement: 'Replacement',
    };

    const result = converter.process(spec, 'Hello World');
    expect(result).toBe('Hello World');
  });

  it('should handle empty replacement', () => {
    const spec: ReplaceConverterSpec = {
      action: 'REPLACE',
      pattern: ' World',
      replacement: '',
    };

    const result = converter.process(spec, 'Hello World');
    expect(result).toBe('Hello');
  });

  it('should handle special regex characters', () => {
    const spec: ReplaceConverterSpec = {
      action: 'REPLACE',
      pattern: '\\.',
      replacement: '!',
    };

    const result = converter.process(spec, 'Hello. World.');
    expect(result).toBe('Hello! World!');
  });

  it('should throw error for wrong converter type', () => {
    const spec = {
      action: 'EXPRESS',
      syntax: 'test',
    } as unknown as ReplaceConverterSpec;

    expect(() => converter.process(spec, 'value')).toThrow('Invalid converter type for Replace');
  });
});

describe('Integration Tests', () => {
  let factory: WebCrawlerConverterFactory;

  beforeEach(() => {
    factory = new WebCrawlerConverterFactory();
  });

  it('should handle chained operations through manual calls', () => {
    const replaceSpec: ReplaceConverterSpec = {
      action: 'REPLACE',
      pattern: 'World',
      replacement: 'Universe',
    };

    const firstResult = factory.process(replaceSpec, 'Hello World');
    expect(firstResult).toBe('Hello Universe');

    const concatSpec: ConcatConverterSpec = {
      action: 'CONCAT',
      text: '!',
      position: 'AFTER',
    };

    const finalResult = factory.process(concatSpec, firstResult);
    expect(finalResult).toBe('Hello Universe!');
  });

  it('should handle complex JSON processing with ExpressLang', () => {
    const spec: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'return JSON.parse(value).users.filter(user => user.active).map(user => user.name).join(", ")',
      context: {},
    };

    const jsonData = JSON.stringify({
      users: [
        { name: 'Alice', active: true },
        { name: 'Bob', active: false },
        { name: 'Charlie', active: true },
      ],
    });

    const result = factory.process(spec, jsonData);
    expect(result).toBe('Alice, Charlie');
  });

  it('should handle mathematical operations', () => {
    const spec: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'return Math.round(parseFloat(value) * multiplier)',
      context: { multiplier: 1.5 },
    };

    const result = factory.process(spec, '10.7');
    expect(result).toBe(16);
  });
});

describe('Error Handling', () => {
  let factory: WebCrawlerConverterFactory;

  beforeEach(() => {
    factory = new WebCrawlerConverterFactory();
  });

  it('should handle syntax errors in expressions gracefully', () => {
    const spec: ExpressLangConverterSpec = {
      action: 'EXPRESS',
      code: 'invalid syntax [',
      context: {},
    };

    expect(() => factory.process(spec, 'test')).toThrow('Expression evaluation failed');
  });
});
