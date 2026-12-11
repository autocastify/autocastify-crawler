#!/usr/bin/env node
/**
 * 하이브 「앱 묶음」을 만든다 — 서버를 node만으로 도는 한 파일로 번들하고 hive-app.json과 함께
 * `dist/release/web-crawler-<os>-<arch>.zip`(+ `.sha256`)로 묶는다. 맥·리눅스·윈도우 어디서나 돈다.
 *
 * 사용법: node scripts/pack-hive-app.mjs [--version 1.2.3] [--skip-build]
 *   버전 우선순위: --version → 환경 변수 RELEASE_VERSION → GITHUB_REF_NAME(태그 `v1.2.3`) → 루트 hive-app.json.
 *   Chrome은 담지 않는다(`requires`로 하이브가 안내한다). 운영 의존성은 전부 번들에 들어간다.
 *
 * @author Seok Kyun. Choi.
 * @since 2026-12-11
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'dist', 'release');
const stageDir = join(root, 'dist', 'hive-app');
const BUNDLE = 'server.mjs';
const OSES = ['darwin', 'linux', 'windows'];
const ARCHES = ['arm64', 'amd64'];

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** 태그 이름(`v1.2.3`)이나 버전 문자열에서 접두 v를 뗀다. 버전 꼴이 아니면 undefined. */
function normalizeVersion(raw) {
  const v = (raw ?? '').trim().replace(/^v/, '');
  return /^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/.test(v) ? v : undefined;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 일반 파일만 담는 최소 zip 작성기다 — 심링크·절대 경로·`..` 항목을 만들 수 없다. */
function makeZip(entries) {
  const DOS_TIME = 0;
  const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // 재현 가능한 고정 시각
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    if (name.startsWith('/') || name.includes('..') || name.includes('\\')) throw new Error(`zip 항목 이름이 안전하지 않다: ${name}`);
    const nameBuf = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 이름
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, packed);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE((3 << 8) | 20, 4); // unix 만든 쪽
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(DOS_TIME, 12);
    cd.writeUInt16LE(DOS_DATE, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(packed.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE((0o100644 << 16) >>> 0, 38); // 일반 파일 0644
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += local.length + nameBuf.length + packed.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cdBuf, end]);
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} 실패`);
}

async function main() {
  const manifest = JSON.parse(readFileSync(join(root, 'hive-app.json'), 'utf8'));
  const version =
    normalizeVersion(arg('version')) ??
    normalizeVersion(process.env.RELEASE_VERSION) ??
    normalizeVersion(process.env.GITHUB_REF_NAME) ??
    manifest.version;
  if (!process.argv.includes('--skip-build')) run('pnpm', ['build']);

  rmSync(stageDir, { recursive: true, force: true });
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  await build({
    entryPoints: [join(root, 'apps/server/dist/main.js')],
    outfile: join(stageDir, BUNDLE),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    // 번들 안 CJS 의존성이 require를 쓴다.
    banner: { js: "import{createRequire as __hiveCreateRequire}from'node:module';const require=__hiveCreateRequire(import.meta.url);" },
    logLevel: 'error',
  });

  const bundled = {
    ...manifest,
    version,
    run: { command: 'node', args: [BUNDLE, 'mcp', '--with-http'] },
    requires: ['node', 'chrome'],
  };
  const files = [
    { name: 'hive-app.json', data: Buffer.from(`${JSON.stringify(bundled, null, 2)}\n`) },
    { name: BUNDLE, data: readFileSync(join(stageDir, BUNDLE)) },
  ];
  writeFileSync(join(stageDir, 'hive-app.json'), files[0].data);

  const zip = makeZip(files);
  const sha = createHash('sha256').update(zip).digest('hex');
  for (const os of OSES) {
    for (const arch of ARCHES) {
      const asset = `${manifest.id}-${os}-${arch}.zip`;
      writeFileSync(join(outDir, asset), zip);
      writeFileSync(join(outDir, `${asset}.sha256`), `${sha}  ${asset}\n`);
    }
  }
  console.log(`묶음 ${OSES.length * ARCHES.length}개를 만들었다 (version ${version}, ${(zip.length / 1048576).toFixed(1)} MiB): ${outDir}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
