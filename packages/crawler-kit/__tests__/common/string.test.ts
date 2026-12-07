/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { toBoolean, toNumber, toString } from '../../src/common/string.js';

describe('toNumber', () => {
  describe('정상 변환', () => {
    it('유효한 숫자 문자열을 숫자로 변환', () => {
      expect(toNumber('3000', 0)).toBe(3000);
      expect(toNumber('42', 0)).toBe(42);
      expect(toNumber('-100', 0)).toBe(-100);
      expect(toNumber('3.14', 0)).toBe(3.14);
      expect(toNumber('0', 999)).toBe(0);
    });

    it('앞뒤 공백이 있는 숫자 문자열 처리', () => {
      expect(toNumber('  3000  ', 0)).toBe(3000);
      expect(toNumber('\t42\n', 0)).toBe(42);
    });
  });

  describe('기본값 반환', () => {
    it('빈 문자열은 기본값 반환', () => {
      expect(toNumber('', 8080)).toBe(8080);
      expect(toNumber('   ', 8080)).toBe(8080);
      expect(toNumber('\t\n', 8080)).toBe(8080);
    });

    it('undefined는 기본값 반환', () => {
      expect(toNumber(undefined, 3000)).toBe(3000);
    });

    it('null은 기본값 반환', () => {
      expect(toNumber(null, 3000)).toBe(3000);
    });

    it('숫자로 변환 불가능한 문자열은 기본값 반환', () => {
      expect(toNumber('abc', 100)).toBe(100);
      expect(toNumber('hello', 100)).toBe(100);
      expect(toNumber('123abc', 100)).toBe(100);
    });
  });

  describe('특수 케이스', () => {
    it('음수 처리', () => {
      expect(toNumber('-42', 0)).toBe(-42);
    });

    it('소수점 처리', () => {
      expect(toNumber('3.14159', 0)).toBe(3.14159);
    });

    it('지수 표기법 처리', () => {
      expect(toNumber('1e3', 0)).toBe(1000);
      expect(toNumber('2.5e2', 0)).toBe(250);
    });
  });
});

describe('toBoolean', () => {
  describe('true 변환', () => {
    it('true 문자열을 true로 변환', () => {
      expect(toBoolean('true', false)).toBe(true);
      expect(toBoolean('TRUE', false)).toBe(true);
      expect(toBoolean('True', false)).toBe(true);
      expect(toBoolean('  true  ', false)).toBe(true);
    });

    it('1을 true로 변환', () => {
      expect(toBoolean('1', false)).toBe(true);
      expect(toBoolean('  1  ', false)).toBe(true);
    });

    it('yes를 true로 변환', () => {
      expect(toBoolean('yes', false)).toBe(true);
      expect(toBoolean('YES', false)).toBe(true);
      expect(toBoolean('Yes', false)).toBe(true);
    });

    it('on을 true로 변환', () => {
      expect(toBoolean('on', false)).toBe(true);
      expect(toBoolean('ON', false)).toBe(true);
      expect(toBoolean('On', false)).toBe(true);
    });
  });

  describe('false 변환', () => {
    it('false 문자열을 false로 변환', () => {
      expect(toBoolean('false', true)).toBe(false);
      expect(toBoolean('FALSE', true)).toBe(false);
      expect(toBoolean('False', true)).toBe(false);
      expect(toBoolean('  false  ', true)).toBe(false);
    });

    it('0을 false로 변환', () => {
      expect(toBoolean('0', true)).toBe(false);
      expect(toBoolean('  0  ', true)).toBe(false);
    });

    it('no를 false로 변환', () => {
      expect(toBoolean('no', true)).toBe(false);
      expect(toBoolean('NO', true)).toBe(false);
      expect(toBoolean('No', true)).toBe(false);
    });

    it('off를 false로 변환', () => {
      expect(toBoolean('off', true)).toBe(false);
      expect(toBoolean('OFF', true)).toBe(false);
      expect(toBoolean('Off', true)).toBe(false);
    });
  });

  describe('기본값 반환', () => {
    it('빈 문자열은 기본값 반환', () => {
      expect(toBoolean('', false)).toBe(false);
      expect(toBoolean('', true)).toBe(true);
      expect(toBoolean('   ', false)).toBe(false);
    });

    it('undefined는 기본값 반환', () => {
      expect(toBoolean(undefined, false)).toBe(false);
      expect(toBoolean(undefined, true)).toBe(true);
    });

    it('null은 기본값 반환', () => {
      expect(toBoolean(null, false)).toBe(false);
      expect(toBoolean(null, true)).toBe(true);
    });

    it('알 수 없는 값은 기본값 반환', () => {
      expect(toBoolean('invalid', false)).toBe(false);
      expect(toBoolean('invalid', true)).toBe(true);
      expect(toBoolean('2', false)).toBe(false);
      expect(toBoolean('maybe', true)).toBe(true);
    });
  });
});

describe('toString', () => {
  describe('정상 변환', () => {
    it('유효한 문자열 반환', () => {
      expect(toString('hello', 'default')).toBe('hello');
      expect(toString('world', 'default')).toBe('world');
    });

    it('앞뒤 공백 제거', () => {
      expect(toString('  hello  ', 'default')).toBe('hello');
      expect(toString('\t\nworld\t\n', 'default')).toBe('world');
    });
  });

  describe('기본값 반환', () => {
    it('빈 문자열은 기본값 반환', () => {
      expect(toString('', 'default')).toBe('default');
      expect(toString('   ', 'default')).toBe('default');
      expect(toString('\t\n', 'default')).toBe('default');
    });

    it('undefined는 기본값 반환', () => {
      expect(toString(undefined, 'default')).toBe('default');
    });

    it('null은 기본값 반환', () => {
      expect(toString(null, 'default')).toBe('default');
    });
  });

  describe('특수 케이스', () => {
    it('숫자로 보이는 문자열도 문자열로 반환', () => {
      expect(toString('123', 'default')).toBe('123');
      expect(toString('3.14', 'default')).toBe('3.14');
    });

    it('특수 문자 포함 문자열 처리', () => {
      expect(toString('hello@world.com', 'default')).toBe('hello@world.com');
      expect(toString('path/to/file', 'default')).toBe('path/to/file');
    });
  });
});
