/**
 * @author Seok Kyun. Choi.
 * @since 2026-07-14
 */
import { applyArgsToUrl } from '../../src/index.js';

const toSearchParams = (urlOrPath: string) => {
  const u = new URL(urlOrPath, 'http://localhost');
  return u.searchParams;
};

describe('applyArgsToUrl', () => {
  test('args가 없으면 원본 그대로', () => {
    expect(applyArgsToUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(applyArgsToUrl('/a')).toBe('/a');
    expect(applyArgsToUrl('/a', {})).toBe('/a');
  });

  test('템플릿 변수 ${key}를 args 값으로 치환한다', () => {
    const out = applyArgsToUrl('https://example.com/search?q=${query}', { query: 'hello' });
    const p = toSearchParams(out);

    expect(p.get('q')).toBe('hello');
  });

  test('여러 개의 템플릿 변수를 치환한다', () => {
    const out = applyArgsToUrl('https://example.com/search?q=${query}&page=${page}', {
      query: 'test',
      page: 5,
    });
    const p = toSearchParams(out);

    expect(p.get('q')).toBe('test');
    expect(p.get('page')).toBe('5');
  });

  test('같은 템플릿 변수가 여러 번 나오면 모두 치환된다', () => {
    const out = applyArgsToUrl('https://example.com/search?q=${query}&backup=${query}', {
      query: 'hello',
    });
    const p = toSearchParams(out);

    expect(p.get('q')).toBe('hello');
    expect(p.get('backup')).toBe('hello');
  });

  test('템플릿 변수에 한글 값을 치환하면 인코딩된다', () => {
    const out = applyArgsToUrl('https://search.naver.com/search.naver?query=${query}', {
      query: '삼성',
    });
    const p = toSearchParams(out);

    expect(p.get('query')).toBe('삼성');
  });

  test('상대경로에서도 템플릿 변수 치환이 작동한다', () => {
    const out = applyArgsToUrl('/search?q=${query}', { query: 'test' });

    expect(out.startsWith('/search?')).toBe(true);
    const p = toSearchParams(out);
    expect(p.get('q')).toBe('test');
  });

  test('템플릿 변수에 해당하는 args가 null이면 치환하지 않는다', () => {
    const out = applyArgsToUrl('https://example.com/search?q=${query}', { query: null });
    const p = toSearchParams(out);

    expect(p.get('q')).toBe('${query}');
  });

  test('템플릿 변수에 해당하는 args가 undefined이면 치환하지 않는다', () => {
    const out = applyArgsToUrl('https://example.com/search?q=${query}', { query: undefined });
    const p = toSearchParams(out);

    expect(p.get('q')).toBe('${query}');
  });

  test('path에도 템플릿 변수를 사용할 수 있다', () => {
    const out = applyArgsToUrl('https://example.com/users/${userId}/posts', { userId: '123' });
    const u = new URL(out);

    expect(u.pathname).toBe('/users/123/posts');
  });

  test('템플릿에 없는 args 키는 무시된다', () => {
    const out = applyArgsToUrl('https://example.com/search?q=${query}', {
      query: 'hello',
      page: 1,
      size: 20,
    });
    const p = toSearchParams(out);

    expect(p.get('q')).toBe('hello');
    // 템플릿에 없는 키는 추가되지 않음
    expect(p.has('page')).toBe(false);
    expect(p.has('size')).toBe(false);
  });

  test('템플릿 변수로 사용된 키는 쿼리 파라미터에 추가되지 않는다', () => {
    const out = applyArgsToUrl('https://search.daum.net/search?w=news&q=${query}&p=${page_number}', {
      query: '삼성전자',
      page_number: 3,
    });
    const p = toSearchParams(out);

    expect(p.get('q')).toBe('삼성전자');
    expect(p.get('p')).toBe('3');
    expect(p.has('query')).toBe(false);
    expect(p.has('page_number')).toBe(false);
  });

  test('여러 템플릿 변수를 사용하면 중복 추가되지 않는다', () => {
    const out = applyArgsToUrl('https://example.com/api/${version}/users/${userId}?id=${userId}', {
      version: 'v1',
      userId: '123',
      extra: 'data',
    });
    const u = new URL(out);
    const p = u.searchParams;

    expect(u.pathname).toBe('/api/v1/users/123');
    expect(p.get('id')).toBe('123');
    expect(p.has('version')).toBe(false);
    expect(p.has('userId')).toBe(false);
    // 템플릿에 없는 키는 무시됨
    expect(p.has('extra')).toBe(false);
  });

  test('hash(#)는 유지된다', () => {
    const out = applyArgsToUrl('https://example.com/search?q=${query}#section', { query: 'test' });
    const u = new URL(out);

    expect(u.hash).toBe('#section');
    expect(u.searchParams.get('q')).toBe('test');
  });

  test('이미 URL 인코딩된 템플릿 변수도 치환된다', () => {
    const out = applyArgsToUrl('https://search.daum.net/search?q=%EC%82%BC%EC%84%B1&p=%24%7Bpage_number%7D', {
      page_number: 5,
    });
    const p = toSearchParams(out);

    expect(p.get('q')).toBe('삼성');
    expect(p.get('p')).toBe('5');
    expect(p.has('page_number')).toBe(false);
  });

  test('부분적으로 인코딩된 URL에서 템플릿 치환이 작동한다', () => {
    const out = applyArgsToUrl(
      'https://example.com/search?q=%EC%82%BC%EC%84%B1%EC%A0%84%EC%9E%90&page=%24%7Bpage%7D&size=%24%7Bsize%7D',
      { page: 2, size: 20 },
    );
    const p = toSearchParams(out);

    expect(p.get('q')).toBe('삼성전자');
    expect(p.get('page')).toBe('2');
    expect(p.get('size')).toBe('20');
  });

  test('인코딩된 템플릿만 치환된다', () => {
    const out = applyArgsToUrl('https://search.daum.net/search?w=news&q=%24%7Bquery%7D&p=%24%7Bpage_number%7D', {
      query: '삼성전자',
      page_number: 3,
      extra: 'data',
    });
    const p = toSearchParams(out);

    expect(p.get('w')).toBe('news');
    expect(p.get('q')).toBe('삼성전자');
    expect(p.get('p')).toBe('3');
    expect(p.has('query')).toBe(false);
    expect(p.has('page_number')).toBe(false);
    // 템플릿에 없는 키는 무시
    expect(p.has('extra')).toBe(false);
  });

  test('인코딩과 비인코딩 템플릿이 섞여있어도 모두 치환된다', () => {
    const out = applyArgsToUrl('https://example.com/api?id=${userId}&name=%24%7BuserName%7D', {
      userId: '123',
      userName: 'John',
    });
    const p = toSearchParams(out);

    expect(p.get('id')).toBe('123');
    expect(p.get('name')).toBe('John');
    expect(p.has('userId')).toBe(false);
    expect(p.has('userName')).toBe(false);
  });
});
