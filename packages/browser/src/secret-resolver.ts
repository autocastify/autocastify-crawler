/**
 * @author Seok Kyun. Choi.
 * @since 2026-10-25
 */

/** 시크릿을 꺼내 쓰려는 자리다. 브라우저는 주소의 host, 안드로이드는 앞에 떠 있는 앱 패키지다. */
export type SecretTarget = { kind: 'domain'; host: string } | { kind: 'android'; package: string };

/** 시크릿 조회 실패다. 🔴 값은 어떤 문구에도 넣지 않는다 — 이름과 자리만 적는다. */
export class SecretError extends Error {
  constructor(
    public readonly code: 'SECRET_MISSING' | 'SECRET_NOT_ALLOWED',
    message: string,
  ) {
    super(message);
    this.name = 'SecretError';
  }
}

/**
 * 이름으로 비밀값을 꺼내는 계약이다. 녹화·크롤러 `LOGIN`이 값을 직접 읽지 않고 이것을 거친다.
 * 구현이 허용 범위(`target`)를 검사한다 — 범위 밖이면 `SECRET_NOT_ALLOWED`, 없으면 `SECRET_MISSING`.
 */
export interface SecretResolver {
  resolve(name: string, target: SecretTarget): Promise<string>;
}

/** `host`가 허용 도메인 목록 중 하나이거나 그 하위 도메인인가. 빈 목록이면 어디에서도 못 쓴다. */
export function isHostAllowed(host: string, allowedDomains: readonly string[]): boolean {
  const normalized = host.trim().toLowerCase();
  return allowedDomains.some((domain) => {
    const allowed = domain.trim().toLowerCase().replace(/^\.+/, '');
    return allowed.length > 0 && (normalized === allowed || normalized.endsWith(`.${allowed}`));
  });
}

/** `loginUrl` 같은 주소에서 host를 뽑는다. 주소가 아니면 빈 문자열이라 허용 범위 검사에서 걸린다. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/** 기본 구현이다. `process.env`에서 읽고 허용 범위 검사는 없다(기존 크롤러 설정 호환). */
export class EnvSecretResolver implements SecretResolver {
  async resolve(name: string): Promise<string> {
    const value = process.env[name];
    if (!value) throw new SecretError('SECRET_MISSING', `시크릿 ${name}이(가) 없습니다.`);
    return value;
  }
}

let defaultResolver: SecretResolver = new EnvSecretResolver();

/** 매크로 실행기가 따로 받지 않았을 때 쓰는 resolver다. */
export function getDefaultSecretResolver(): SecretResolver {
  return defaultResolver;
}

/** 앱이 부팅할 때 저장소를 먼저 보는 resolver로 바꾼다. 🔴 앱 프로세스마다 한 번만 부른다. */
export function setDefaultSecretResolver(resolver: SecretResolver): void {
  defaultResolver = resolver;
}
