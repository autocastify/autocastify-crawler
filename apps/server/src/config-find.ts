/**
 * @author Seok Kyun. Choi.
 * @since 2026-12-08
 */

/** 찾기 대상 — 저장된 설정의 이름·제목·주소 템플릿이다. */
export interface ConfigSummary {
  name: string;
  title: string;
  url: string;
}

/** 찾은 설정과 맞은 까닭이다. 점수가 높을수록 더 잘 맞는다. */
export interface ConfigMatch extends ConfigSummary {
  score: number;
  /** `url`(주소가 설정의 주소 템플릿에 맞음) · `host`(같은 호스트) · `word`(낱말이 이름·제목·주소에 있음) */
  by: 'url' | 'host' | 'word';
}

/** 주소 템플릿 `${name}`을 자리표시자로 바꿔 URL로 읽는다. 못 읽으면 `undefined`. */
function parseTemplate(url: string): URL | undefined {
  try {
    return new URL(url.replace(/\$\{[^}]*\}/g, 'x'));
  } catch {
    return undefined;
  }
}

/** 설정의 주소 템플릿이 이 주소의 경로·질의와 맞는가(`${이름}` 자리는 아무 값이나). 호스트는 호출자가 이미 맞춰 봤다. */
function templateMatches(template: string, target: URL): boolean {
  const rest = template.replace(/^[a-z]+:\/\/[^/?#]+/i, '') || '/';
  const source = rest
    .split(/\$\{[^}]*\}/)
    .map((part) => part.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'))
    .join('[^/?#&]*');
  return new RegExp(`^${source}$`).test(`${target.pathname}${target.search}`);
}

/**
 * 주소·호스트·낱말로 저장된 설정을 찾는다. 모델을 부르지 않는다 — 문자열 비교뿐이다.
 * 점수: 주소가 설정의 주소 템플릿에 맞음 3 · 같은 호스트 2 · 낱말이 이름·제목·주소에 있음 1. 높은 순으로 돌려주고 하나도 없으면 빈 목록이다(호출자가 「없음」으로 낸다).
 */
export function findConfigs(configs: ConfigSummary[], query: { url?: string; host?: string; word?: string }): ConfigMatch[] {
  let target: URL | undefined;
  if (query.url) {
    try {
      target = new URL(query.url);
    } catch {
      target = undefined;
    }
  }
  const host = (query.host ?? target?.hostname ?? '').trim().toLowerCase();
  const word = query.word?.trim().toLowerCase() ?? '';
  const matches: ConfigMatch[] = [];

  for (const config of configs) {
    const template = parseTemplate(config.url);
    const sameHost = host !== '' && template !== undefined && template.hostname.toLowerCase() === host;
    let score = 0;
    let by: ConfigMatch['by'] = 'word';
    if (target !== undefined && sameHost && templateMatches(config.url, target)) {
      score = 3;
      by = 'url';
    } else if (sameHost) {
      score = 2;
      by = 'host';
    } else if (word !== '' && [config.name, config.title, config.url].some((text) => text.toLowerCase().includes(word))) score = 1;
    if (score > 0) matches.push({ ...config, score, by });
  }
  return matches.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}
