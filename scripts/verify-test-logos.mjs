#!/usr/bin/env node
// 테스트 세트 로고가 전부 에러 없이 로드되는지 확인하고 결과표를 출력한다.
//   PLAYWRIGHT_DIR=<playwright-core 가 설치된 폴더> node scripts/verify-test-logos.mjs
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'verification', 'test-logos');
mkdirSync(outDir, { recursive: true });
const require = createRequire(join(process.env.PLAYWRIGHT_DIR || root, 'noop.js'));
const { chromium } = require('playwright-core');

const manifest = JSON.parse(readFileSync(join(root, 'test-logos', 'manifest.json'), 'utf8'));
const expected = manifest.groups.flatMap((g) => g.items.map((i) => ({ group: g.id, ...i })));

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--force-color-profile=srgb'] });
const page = await (await browser.newContext({ viewport: { width: 1840, height: 1000 } })).newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(pathToFileURL(join(root, 'index.html')).href);
await page.waitForFunction(() => document.body.dataset.ready === '1' || document.body.dataset.ready === 'error', null, { timeout: 60000 });

const rows = [];
for (const item of expected) {
  const sel = `.test-row[data-name="${item.file}"]`;
  const row = { group: item.group, file: item.file, label: item.label, ok: false, note: '' };
  if (!(await page.$(sel))) { row.note = '목록에 없음'; rows.push(row); continue; }
  await page.click(sel);
  await page.waitForTimeout(350);
  const r = await page.evaluate(async () => {
    const l = window.logoEditor.activeLogo();
    const mask = document.querySelector('#headerLogo'), img = document.querySelector('#headerLogoImg');
    const shown = mask.hidden ? img : mask;
    const box = shown.getBoundingClientRect();
    // 헤더에 실제로 쓰인 이미지(마스크 소스 또는 <img>)가 디코드되는지
    const src = mask.hidden ? img.src : l.maskSrc;
    let decoded = false;
    try { const t = new Image(); t.src = src; await t.decode(); decoded = t.naturalWidth > 0; } catch (e) {}
    const row = document.querySelector('.test-row[aria-pressed="true"]');
    return {
      active: l.name, error: l.error, type: l.type, w: l.w, h: l.h,
      transparent: Math.round(l.analysis.stats.transparentFrac * 100), colors: l.analysis.colors,
      mode: document.querySelector('#device').dataset.logoMode, boxW: +box.width.toFixed(1), boxH: +box.height.toFixed(1), decoded,
      darkThumb: row.querySelector('.thumb').classList.contains('dark'),
      thumbOk: row.querySelector('.thumb img')?.naturalWidth > 0,
      analysisGone: !document.querySelector('#secAnalysis'),
    };
  });
  Object.assign(row, r);
  const problems = [];
  if (r.active !== item.file) problems.push('선택 안 됨');
  if (r.error) problems.push('에러: ' + r.error);
  if (!r.decoded) problems.push('헤더 이미지 디코드 실패');
  if (!r.thumbOk) problems.push('썸네일 실패');
  if (!(r.boxW > 0 && Math.abs(r.boxH - 30) < 0.6)) problems.push(`헤더 크기 이상 ${r.boxW}×${r.boxH}`);
  if (!!item.white !== r.darkThumb) problems.push('썸네일 배경 불일치');
  if (!r.analysisGone) problems.push('분석 결과 영역이 남아 있음');
  row.ok = problems.length === 0;
  row.note = problems.join(', ');
  rows.push(row);
  const hb = await page.locator('#siteHeader').boundingBox();
  await page.screenshot({ path: join(outDir, item.file.replace(/\.png$/, '') + '.png'), clip: { x: hb.x + hb.width / 2 - 260, y: hb.y, width: 520, height: 63 } });
}
await page.locator('.panel').screenshot({ path: join(outDir, '_panel.png') });
await browser.close();

const KO = { mask: '마스크', unmix: '배경 분리', multi: '원래 색만' };
console.log('| 그룹 | 파일 | 판별 | 투명 | 감지한 색 | 해상도 | 비율 | 헤더 표시 | 로드 |');
console.log('|---|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  const ratio = r.w ? (r.w / r.h).toFixed(2) : '-';
  console.log(`| ${r.group} | ${r.file} | ${KO[r.type] || '-'} | ${r.transparent ?? '-'}% | ${(r.colors || []).join(' ')} | ${r.w}×${r.h} | ${ratio} | ${r.boxW}×${r.boxH} ${r.mode} | ${r.ok ? 'OK' : 'FAIL: ' + r.note} |`);
}
const fail = rows.filter((r) => !r.ok);
console.log(`\n로드 ${rows.length - fail.length}/${rows.length} · 콘솔 오류 ${errors.length}건${errors.length ? ': ' + errors.join(' | ') : ''}`);
writeFileSync(join(outDir, 'results.json'), JSON.stringify({ rows: rows, consoleErrors: errors }, null, 2));
process.exit(fail.length || errors.length ? 1 : 0);
