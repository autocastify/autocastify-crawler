/**
 * @author Seok Kyun. Choi.
 * @since 2026-09-05
 */
import type { TextBlock } from '../corpus/golden.js';

/** 문단으로 볼 수 없는 조각의 하한. */
const MIN_BLOCK_LENGTH = 12;

/**
 * 본문이 아닌 것이 명백한 블록.
 *
 * 🔴 **길이 상한을 함께 건다.** "저작권자"·"기자" 같은 말은 실제 기사 문장 안에도 나온다 —
 * 패턴만 보고 지우면 본문을 잃는다. 이 문구들이 **단독 블록으로 설 때만** 노린다.
 */
const NOISE_RULES: readonly { name: string; maxLength: number; test: RegExp }[] = [
  { name: '이메일만', maxLength: 60, test: /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/iu },
  // 직함이 '기자'만은 아니다 — 칼럼·사설은 `신진호 온라인뉴스부 차장`처럼 끝난다.
  {
    name: '바이라인',
    maxLength: 100,
    test: /기자\s*[\w.+-]+@|^[가-힣]{2,4}\s*(?:기자|차장|부장|위원|논설위원|국장|대표|칼럼니스트)$|^[가-힣]{2,4}\s+[가-힣]{2,10}(?:부|팀|실)\s*(?:차장|부장|위원|국장)$/u,
  },
  { name: '저작권', maxLength: 200, test: /무단\s*전재|재배포\s*금지|저작권자|ⓒ|©/u },
  { name: '사진캡션', maxLength: 200, test: /^\[[^\]]*(제공|사진|자료)[^\]]*\]$|^사진\s*=|\(사진\s*=[^)]*\)/u },
  { name: '기사끝표시', maxLength: 30, test: /^\(끝\)$|^\/?끝$/u },
  { name: '구독유도', maxLength: 150, test: /구독하기|앱 다운로드|네이버에서.*구독|카카오톡.*추가|먼저 보기|채널 추가/u },
  // 출처 링크만 남은 블록. 본문이 아니라 참고 자료다.
  { name: 'URL만', maxLength: 300, test: /^https?:\/\/\S+$/u },
  { name: '매체서명', maxLength: 80, test: /[\w.+-]+@[\w.-]+\.[a-z]{2,}\s*$/iu },
  { name: '캡션(괄호없음)', maxLength: 40, test: /(제공|촬영|자료사진)\s*$/u },
  // `…인사말을 하고 있다./사진=경남도` 꼴. 슬래시 뒤 출처 표기가 붙는 서식이다.
  { name: '사진캡션(슬래시 출처)', maxLength: 200, test: /\/\s*사진\s*=\s*\S+\s*$/u },
  { name: '링크텍스트', maxLength: 80, test: /영문기사|View English|원문 보기|기사 전문|더보기\s*$/iu },
  // 문서 사이트가 본문 끝에 붙이는 갱신 이력. 기사에는 없고 위키·레퍼런스 문서에 흔하다.
  {
    name: '최종수정일',
    maxLength: 120,
    test: /^(?:This page was |문서는 )?last modified on |마지막으로 (?:편집|수정)(?:되었|했)|최종 수정일/iu,
  },
  // 사진 설명은 흔히 통신사·매체 이름으로 끝난다 — `…둘러보고 있다. 연합뉴스`.
  { name: '사진캡션(매체명 끝)', maxLength: 140, test: /(연합뉴스|뉴시스|뉴스1|게티이미지|로이터|AP|AFP)\s*$/u },
];

/**
 * 블록 앞에 눌어붙는 조각.
 *
 * 🔴 **블록을 통째로 버리지 않고 이 부분만 떼어낸다.** 접두 하나 때문에 같은 문장이 오탐과
 * 누락 양쪽으로 세어져 손해가 두 배가 된다(2026-09-05 실측: 한국경제의 `ADVERTISEMENT`
 * 접두 4건이 precision·recall을 동시에 반토막 냈다).
 */
const NOISE_PREFIXES: readonly RegExp[] = [
  /^ADVERTISEMENT\s*/iu,
  /^AD\s+/u,
  /^\[속보\]\s*/u,
  /^사진\s*=\s*\S+\s+/u,
  // 사진 설명이 본문 첫 문장에 **한 블록으로 붙어 오는** 경우가 있다 —
  // `…둘러보고 있다. 연합뉴스 오세훈 시장은 4일…`. 문장 종결(`다.`) + 매체명 + 공백까지를
  // 캡션으로 보고 떼어낸다. 종결 어미를 요구해 "연합뉴스에 따르면" 같은 본문은 건드리지 않는다.
  /^.{10,120}?[다음]\.\s*(?:연합뉴스|뉴시스|뉴스1|게티이미지|로이터|AP|AFP)\s+(?=\S)/u,
  // 데이트라인 `(서울=연합뉴스) 차민지 기자 = `. 본문이 아니라 출처·기자 메타데이터다.
  /^[[(][^\])]{0,20}=[^\])]{0,12}[\])]\s*[가-힣]{2,4}\s*기자\s*=\s*/u,
  // 등호 없는 변형 — `[아이뉴스24 정예진 기자] `. 매체명과 기자명이 대괄호 안에 함께 온다.
  /^\[[^\]]{0,24}\s[가-힣]{2,4}\s*기자\]\s*/u,
];

/**
 * 기사 데이트라인.
 *
 * 🔴 **첫 번째만 본문이고 그 뒤에 또 나오면 사진 캡션이다.** 사진 설명도 같은 형식에 사진기자
 * 이름이 붙어 구조만으로는 구분되지 않는다 — 등장 순서가 유일한 단서다.
 */
const DATELINE = /^[[(][^\])]{0,20}=[^\])]{0,12}[\])]\s*[가-힣]{2,4}\s*기자\s*=/u;

/** 걷어낸 블록과 그 이유. */
export interface RemovedBlock {
  readonly reason: string;
  readonly text: string;
}

/** 노이즈 제거 결과. */
export interface DenoiseResult {
  readonly kept: readonly TextBlock[];
  /** 🔴 지운 것을 남기지 않으면 결과가 왜 그 모양인지 아무도 알 수 없다. */
  readonly removed: readonly RemovedBlock[];
}

/**
 * 본문 블록에서 노이즈를 걷어낸다.
 *
 * 🔴 **이 규칙은 엔진이 소유하고 정답 저작 도구가 가져다 쓴다.** 두 곳에 따로 두면 곧 어긋나서
 * 같은 문장이 한쪽에만 남아 지표가 거짓이 된다. 노이즈 제거는 **제품 요구사항**("광고·메뉴를
 * 걷어내고 핵심만")이지 정답 유출이 아니다 — 그래서 평가가 실제로 재는 것은 **어느 컨테이너가
 * 본문인지 고르는 능력**이며, 그쪽이 진짜 어려운 부분이다.
 */
export function denoiseBlocks(blocks: readonly TextBlock[]): DenoiseResult {
  const kept: TextBlock[] = [];
  const removed: RemovedBlock[] = [];
  let datelineSeen = false;

  for (const block of blocks) {
    // 🔴 데이트라인 판정을 접두 제거보다 먼저 한다. 순서를 바꾸면 접두가 떨어진 뒤라
    // 두 번째 데이트라인(사진 캡션)을 알아볼 수 없게 되어 캡션이 본문으로 들어온다.
    if (DATELINE.test(block.text)) {
      if (datelineSeen) {
        removed.push({ reason: '사진캡션(데이트라인 반복)', text: block.text });
        continue;
      }
      datelineSeen = true;
    }

    let text = block.text;
    for (const prefix of NOISE_PREFIXES) {
      text = text.replace(prefix, '');
    }
    text = text.trim();

    const rule = NOISE_RULES.find(
      (candidate) => text.length <= candidate.maxLength && candidate.test.test(text),
    );
    if (rule !== undefined) {
      removed.push({ reason: rule.name, text });
      continue;
    }
    if (text.length < MIN_BLOCK_LENGTH) {
      removed.push({ reason: '너무 짧음', text });
      continue;
    }

    kept.push({ text });
  }

  return { kept, removed };
}
