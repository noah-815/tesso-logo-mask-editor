#!/usr/bin/env node
// 테스트 세트 로고(test-logos/)와 히어로 이미지를 data URL로 바꿔 test-logos.js, hero-image.js 를 만든다.
// (file:// 로 열어도 동작하도록 fetch 대신 <script src> 로 불러오기 위함)
//
// 사용법:
//   node scripts/build-default-logos.mjs
//
// Node 기본 모듈만 사용한다.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, '..');

/** 확장자가 아니라 파일 앞부분 바이트(매직 넘버)로 실제 포맷을 판별한다. */
function sniff(buf) {
  const ascii = (from, to) => buf.subarray(from, to).toString('latin1');
  if (buf.length >= 8 && buf[0] === 0x89 && ascii(1, 4) === 'PNG') return { format: 'PNG', mime: 'image/png' };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { format: 'JPEG', mime: 'image/jpeg' };
  if (ascii(0, 4) === 'GIF8') return { format: 'GIF', mime: 'image/gif' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { format: 'WebP', mime: 'image/webp' };
  if (ascii(4, 8) === 'ftyp') {
    const brands = ascii(8, Math.min(buf.length, 64));
    if (/avif|avis/.test(brands)) return { format: 'AVIF', mime: 'image/avif' };
    if (/heic|heix|mif1|msf1/.test(brands)) return { format: 'HEIC', mime: 'image/heic' };
  }
  const head = buf.subarray(0, 2048).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (/^(<\?xml[\s\S]*?\?>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[\s\S]*?>\s*)?<svg[\s>]/i.test(head)) {
    return { format: 'SVG', mime: 'image/svg+xml' };
  }
  return null;
}

function toDataUrl(buf, mime) {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

const banner = '// 자동 생성 파일 — scripts/build-default-logos.mjs 로 다시 만드세요. 직접 고치지 마세요.\n';

// 테스트 세트: test-logos/manifest.json(그룹·라벨) + 같은 폴더의 파일 → test-logos.js
const testDir = join(projectRoot, 'test-logos');
const manifestPath = join(testDir, 'manifest.json');
if (existsSync(manifestPath)) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  let count = 0;
  const groups = manifest.groups.map((group) => ({
    id: group.id,
    title: group.title,
    items: group.items.flatMap((item) => {
      const filePath = join(testDir, item.file);
      if (!existsSync(filePath)) { console.warn(`  테스트 로고 없음: ${item.file}`); return []; }
      const buf = readFileSync(filePath);
      const kind = sniff(buf);
      if (!kind || kind.format === 'SVG') { console.warn(`  테스트 로고 건너뜀: ${item.file}`); return []; }
      count++;
      return [{ name: item.file, label: item.label, white: !!item.white, format: kind.format, dataUrl: toDataUrl(buf, kind.mime) }];
    }),
  }));
  writeFileSync(join(projectRoot, 'test-logos.js'), `${banner}window.TEST_LOGO_GROUPS = ${JSON.stringify(groups, null, 1)};\n`);
  console.log(`test-logos.js: 그룹 ${groups.length}개, 로고 ${count}개`);
}

// 히어로 이미지도 같은 이유(file:// 에서 canvas 샘플링)로 data URL로 넣어 둔다.
const heroPath = join(projectRoot, 'assets/hero.jpg');
if (existsSync(heroPath)) {
  const buf = readFileSync(heroPath);
  const kind = sniff(buf) || { mime: 'image/jpeg' };
  writeFileSync(
    join(projectRoot, 'hero-image.js'),
    `${banner}window.HERO_IMAGE = ${JSON.stringify(toDataUrl(buf, kind.mime))};\n`
  );
  console.log(`hero-image.js: ${(buf.length / 1024).toFixed(0)} KB`);
} else {
  console.log('assets/hero.jpg 없음 — 히어로는 그라디언트 대체 배경을 씁니다.');
}
