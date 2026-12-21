#!/usr/bin/env node
// Playwright 검증 스크립트. index.html 을 file:// 로 열어 확인하고 verification/ 에 스크린샷을 남긴다.
//
//   PLAYWRIGHT_DIR=<playwright-core 가 설치된 폴더> node scripts/verify.mjs
//
// (프로젝트에 node_modules 를 두지 않으려고 Playwright 위치를 환경변수로 받는다. 설치된 Chrome 을 사용.)

import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outDir = join(root, 'verification');
mkdirSync(outDir, { recursive: true });

const require = createRequire(join(process.env.PLAYWRIGHT_DIR || root, 'noop.js'));
const { chromium } = require('playwright-core');

const EXPECTED = {
  'osulloc.webp': 'mask', 'innisfree.png': 'mask', 'kiehls_white.png': 'mask',
  'gentlemonster_on-white-bg.png': 'unmix', 'matinkim_on-dark-bg.png': 'unmix',
  'benjerry_actually-avif.png': 'multi', 'starbucks_75px.png': 'multi', 'diptyque_white-box.png': 'multi',
};
const TOTAL = Object.keys(EXPECTED).length;
// 기본 로고는 에디터에서 뺐다. 같은 파일들을 업로드 경로로 넣어 판별·색 변경을 확인한다.
const LOGO_DIR = process.env.LOGO_DIR || join(process.env.HOME, 'Library/Mobile Documents/com~apple~CloudDocs/Tesso/logo_svg_test/logos');
const TYPE_KO = { mask: '단색+투명 → 마스크', unmix: '단색+배경 → 배경 분리 후 마스크', multi: '다색/불투명 → 원래 색만', error: '읽기 실패' };

const results = [];
const check = (name, pass, detail) => { results.push({ name, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--force-color-profile=srgb'] });
const context = await browser.newContext({ viewport: { width: 1840, height: 1000 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const pixelPage = await context.newPage();           // 스크린샷 PNG 를 픽셀로 읽는 용도
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));

const url = pathToFileURL(join(root, 'index.html')).href;
await page.goto(url);
await page.waitForFunction(() => document.body.dataset.ready === '1' || document.body.dataset.ready === 'error', null, { timeout: 30000 });
await page.bringToFront();
const settle = () => page.waitForTimeout(450);        // transition 0.2s 가 끝날 때까지

/** 스크린샷(Buffer)을 브라우저 canvas 로 풀어 색 통계를 낸다 */
async function pixelStats(buf, targetHex) {
  return pixelPage.evaluate(async ({ b64, targetHex }) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const hex = (p) => '#' + [d[p], d[p + 1], d[p + 2]].map((v) => v.toString(16).padStart(2, '0')).join('');
    const counts = new Map();
    let exact = 0;
    const target = targetHex ? targetHex.toLowerCase() : null;
    for (let p = 0; p < d.length; p += 4) {
      const h = hex(p);
      counts.set(h, (counts.get(h) || 0) + 1);
      if (h === target) exact++;
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const at = (x, y) => hex((y * c.width + x) * 4);
    return {
      w: c.width, h: c.height, total: c.width * c.height, exact, top,
      corners: [at(0, 0), at(c.width - 1, 0), at(0, c.height - 1), at(c.width - 1, c.height - 1)],
    };
  }, { b64: buf.toString('base64'), targetHex });
}
const selectLogo = async (name) => { await page.click(`.logo-card[data-name="${name}"]`); };
const setMode = async (mode) => { await page.check(`input[name="mode"][value="${mode}"]`); };
const setSeg = async (group, value) => { await page.click(`.seg[data-group="${group}"] button[data-value="${value}"]`); };
const setHeight = async (px) => {
  await page.$eval('#heightRange', (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, px);
};
const scrollTo = async (y) => { await page.$eval('#scroller', (el, v) => { el.scrollTop = v; }, y); await settle(); };
const headerColors = () => page.evaluate(() => {
  const logo = document.querySelector('#headerLogo');
  return {
    hstate: document.querySelector('#device').dataset.hstate,
    nav: getComputedStyle(document.querySelector('.hd-item')).color,
    logo: getComputedStyle(logo).backgroundColor,
    logoHidden: logo.hidden,
    headerBg: getComputedStyle(document.querySelector('#siteHeader')).backgroundColor,
  };
});
const shotLogo = async (file) => {
  const buf = await page.locator('#logoSlot').screenshot();
  if (file) writeFileSync(join(outDir, file), buf);
  return buf;
};
const shotHeader = async (file) => {
  const box = await page.locator('#siteHeader').boundingBox();
  await page.screenshot({ path: join(outDir, file), clip: { x: box.x, y: box.y, width: box.width, height: 140 } });
};

/* ───────── 0. 로드 상태 ───────── */
const boot = await page.evaluate(() => ({
  ready: document.body.dataset.ready,
  protocol: location.protocol,
  count: document.querySelectorAll('.logo-card').length,
  hasRestore: !!document.querySelector('#restoreDefaults'), hasAnalysis: !!document.querySelector('#secAnalysis'), hasDropzone: !!document.querySelector('#dropzone #fileInput'),
  activeId: window.logoEditor.state.activeId,
  goldEmblem: !!document.querySelector('.test-row[data-name*="augustinusbader"]'), doron: !!document.querySelector('.test-row[data-name*="doron"]'), tests: document.querySelectorAll('.test-row').length,
  hasSvg: [...document.querySelectorAll('.logo-card')].some((el) => el.dataset.format === 'SVG'),
  active: (document.querySelector('.logo-card[aria-pressed="true"]') || {}).dataset?.name,
  defaultBadges: document.querySelectorAll('.logo-card .badge.dflt').length,
  scale: document.querySelector('#device').style.transform,
  headerH: document.querySelector('#siteHeader').offsetHeight,
  font: getComputedStyle(document.querySelector('.hd-item')).fontFamily,
}));
check('file:// 로 열림', boot.protocol === 'file:' && boot.ready === '1', url);
check('첫 실행 시 로고 목록은 비어 있고 업로드만 있음 (기본 로고·복구 버튼·분석 결과 영역 없음)', boot.count === 0 && boot.defaultBadges === 0 && !boot.hasRestore && !boot.hasAnalysis && boot.hasDropzone, `${boot.count}개`);
check('올린 로고가 없으면 테스트 세트 첫 로고가 헤더에 적용된 상태로 시작', /^test:/.test(boot.activeId || ''), boot.activeId);
check('헤더 높이 63px, 프리뷰 100% 배율', boot.headerH === 63 && boot.scale === 'none', `${boot.headerH}px, transform=${boot.scale}`);
check('테스트 세트에 금색 그라데이션 엠블럼·doron 없음', !boot.goldEmblem && !boot.doron && boot.tests === 32, `테스트 로고 ${boot.tests}개`);
await page.screenshot({ path: join(outDir, '00-initial.png') });
await page.setInputFiles('#fileInput', Object.keys(EXPECTED).map((name) => join(LOGO_DIR, name)));
await page.waitForFunction((t) => document.querySelectorAll('.logo-card').length === t, TOTAL);
await page.screenshot({ path: join(outDir, '01-uploaded.png') });
const def = await page.evaluate(() => ({ slider: document.querySelector('#heightRange').value, out: document.querySelector('#heightOut').textContent, h: (document.querySelector('#headerLogo').hidden ? document.querySelector('#headerLogoImg') : document.querySelector('#headerLogo')).getBoundingClientRect().height }));
check('로고 높이 기본값 30px (슬라이더·헤더)', def.slider === '30' && def.out === '30px' && Math.abs(def.h - 30) < 0.6, `슬라이더 ${def.slider}, 헤더 ${def.h}px`);
await setHeight(15);

/* ───────── 1. 자동 분석 결과 vs 기대 판별 ───────── */
const cards = await page.$$eval('.logo-card', (els) => els.map((el) => ({
  name: el.dataset.name, type: el.dataset.type, format: el.dataset.format, mismatch: el.dataset.mismatch === 'true',
  badges: [...el.querySelectorAll('.badge')].map((b) => b.textContent),
})));
const stats = await page.evaluate(() => window.logoEditor.state.logos.map((l) => ({
  name: l.name, colors: l.analysis ? l.analysis.colors : [], s: l.analysis ? l.analysis.stats : null,
})));
const table = cards.map((c) => {
  const exp = EXPECTED[c.name];
  const st = stats.find((s) => s.name === c.name);
  return { ...c, expected: exp, pass: exp === c.type, colors: st.colors, s: st.s };
});
console.log('\n| 파일 | 실제 포맷 | 기대 판별 | 실제 판별 | 뚜렷한 색 | 투명 | 결과 |');
console.log('|---|---|---|---|---|---|---|');
for (const r of table) {
  console.log(`| ${r.name} | ${r.format} | ${TYPE_KO[r.expected]} | ${TYPE_KO[r.type]} | ${r.colors.join(' ')} | ${Math.round(r.s.transparentFrac * 100)}% | ${r.pass ? 'PASS' : 'FAIL'} |`);
}
console.log('');
check(`분석 결과 ${TOTAL}개가 기대 판별과 일치`, table.length === TOTAL && table.every((r) => r.pass), `${table.filter((r) => r.pass).length}/${TOTAL}`);
const avif = table.find((r) => r.name === 'benjerry_actually-avif.png');
check('benjerry: "실제 포맷: AVIF" 배지', avif.badges.includes('실제 포맷: AVIF'), avif.badges.join(', '));
const otherMismatch = table.filter((r) => r.mismatch && r.name !== avif.name).map((r) => r.name);
check('나머지 로고는 포맷 배지 없음', otherMismatch.length === 0, otherMismatch.join(', ') || '없음');

/* ───────── 2. 직접 선택 레드 → 로고 안쪽 픽셀이 정확히 #D7261E ───────── */
await selectLogo('osulloc.webp');
await page.click('#chips .chip[data-color="#D7261E"]');
await settle();
const modeNow = await page.$eval('input[name="mode"]:checked', (el) => el.value);
check('레드 칩을 누르면 직접 선택 모드', modeNow === 'custom', modeNow);
let c = await headerColors();
check('직접 선택 레드: computed background-color', c.logo === 'rgb(215, 38, 30)', c.logo);
let st = await pixelStats(await shotLogo('02-custom-red-osulloc-15px-on-hero.png'), '#D7261E');
check('레드 @15px, 히어로 위: 정확히 #D7261E 인 픽셀 존재', st.exact > 0, `${st.exact}px / ${st.total}px (${st.w}×${st.h})`);
await shotHeader('02-custom-red-header-on-hero.png');
await scrollTo(400);
st = await pixelStats(await shotLogo('02-custom-red-osulloc-15px-scrolled.png'), '#D7261E');
check('레드 @15px, 스크롤 후(흰 헤더): 정확히 #D7261E 인 픽셀 존재', st.exact > 0, `${st.exact}px / ${st.total}px`);
c = await headerColors();
check('직접 선택은 헤더 상태가 바뀌어도 레드 유지', c.logo === 'rgb(215, 38, 30)' && c.hstate === 'solid', `${c.hstate}, ${c.logo}`);
await setHeight(40);
await settle();
st = await pixelStats(await shotLogo('02-custom-red-osulloc-40px-scrolled.png'), '#D7261E');
const top2 = st.top.slice(0, 2).map((t) => t[0]);
check('레드 @40px: 가장 많은 두 색이 흰 배경과 #d7261e', top2.includes('#d7261e') && top2.includes('#ffffff'), st.top.map((t) => `${t[0]}×${t[1]}`).join(' '));
const redAll = [];
for (const name of Object.keys(EXPECTED).filter((n) => EXPECTED[n] !== 'multi')) {
  await selectLogo(name);
  await settle();
  const s = await pixelStats(await shotLogo(null), '#D7261E');
  redAll.push({ name, exact: s.exact, total: s.total, corners: s.corners });
}
check(`마스크 가능한 로고 ${redAll.length}개 모두 레드로 칠해짐 (@40px)`, redAll.every((r) => r.exact > 0), redAll.map((r) => `${r.name}:${r.exact}`).join(' '));
await setHeight(15);
await scrollTo(0);

/* ───────── 3. 메뉴 색과 맞추기: 스크롤 전/후 로고 색 = 메뉴 글자색 ───────── */
await selectLogo('osulloc.webp');
await setMode('match');
check('겹침 색상 기본값: 밝은 글씨', await page.evaluate(() => window.logoEditor.state.overlapColor === 'light' && document.querySelector('[data-group="overlapColor"] [data-value="light"]').getAttribute('aria-pressed') === 'true'));
await setSeg('overlapColor', 'auto');   // 아래 자동 판정 검사는 자동으로 바꿔서 본다
const matchRows = [];
for (const hero of ['dark', 'bright']) {
  await setSeg('hero', hero);
  await scrollTo(0);
  const before = await headerColors();
  await shotHeader(`03-match-${hero}-hero-top.png`);
  const stTop = await pixelStats(await shotLogo(null), before.nav === 'rgb(255, 255, 255)' ? '#ffffff' : '#111111');
  await scrollTo(400);
  const after = await headerColors();
  await shotHeader(`03-match-${hero}-hero-scrolled.png`);
  const stAfter = await pixelStats(await shotLogo(null), '#111111');
  matchRows.push({ hero, before, after, exactTop: stTop.exact, exactAfter: stAfter.exact });
  check(`맞추기 · ${hero === 'dark' ? '어두운' : '밝은'} 히어로 · 맨 위: 로고 색 = 메뉴 색`, before.logo === before.nav && stTop.exact > 0,
    `${before.hstate} 메뉴 ${before.nav} / 로고 ${before.logo} / 헤더 배경 ${before.headerBg} / 일치 픽셀 ${stTop.exact}`);
  check(`맞추기 · ${hero === 'dark' ? '어두운' : '밝은'} 히어로 · 스크롤 후: 로고 색 = 메뉴 색`, after.logo === after.nav && after.nav === 'rgb(17, 17, 17)' && after.headerBg === 'rgb(255, 255, 255)' && stAfter.exact > 0,
    `${after.hstate} 메뉴 ${after.nav} / 로고 ${after.logo} / 헤더 배경 ${after.headerBg} / #111111 픽셀 ${stAfter.exact}`);
}
check('자동 판정: 어두운 히어로 → 밝은 글씨, 밝은 히어로 → 어두운 글씨',
  matchRows[0].before.hstate === 'media-light' && matchRows[1].before.hstate === 'media-dark',
  matchRows.map((r) => `${r.hero}:${r.before.hstate}`).join(', '));
// 수동 선택 / 겹침 off / 강제 보기
await scrollTo(0);
await setSeg('overlapColor', 'light'); await settle();
c = await headerColors();
check('수동 · 밝은 글씨: 로고도 흰색', c.nav === 'rgb(255, 255, 255)' && c.logo === c.nav, `${c.nav} / ${c.logo}`);
await setSeg('overlapColor', 'auto');
await setSeg('force', 'scrolled'); await settle();
c = await headerColors();
check('강제 보기 · 스크롤됨: 맨 위에서도 흰 헤더 + #111 로고', c.hstate === 'solid' && c.logo === 'rgb(17, 17, 17)' && c.logo === c.nav, `${c.hstate} ${c.logo}`);
await setSeg('force', 'auto');
await setSeg('overlap', 'off'); await settle();
c = await headerColors();
check('겹침 off 고정: 흰 배경 + #111, 로고 = 메뉴 색', c.hstate === 'solid' && c.headerBg === 'rgb(255, 255, 255)' && c.logo === c.nav, `${c.headerBg} ${c.logo}`);
await setSeg('overlap', 'on'); await settle();

/* ───────── 4. 배경 분리 / 색 변경 잠금 ───────── */
await setSeg('hero', 'dark');
await setHeight(40);
await page.click('#chips .chip[data-color="#D7261E"]');
for (const name of ['gentlemonster_on-white-bg.png', 'matinkim_on-dark-bg.png']) {
  await selectLogo(name);
  await scrollTo(400);
  const buf = await page.locator('#headerLogo').screenshot();
  writeFileSync(join(outDir, `04-unmix-${name.replace(/\.[^.]+$/, '')}-red-40px.png`), buf);
  const s = await pixelStats(buf, '#D7261E');
  const white = (s.top.find((t) => t[0] === '#ffffff') || [0, 0])[1];
  const redShare = s.exact / s.total, whiteShare = white / s.total;
  check(`배경 분리 · ${name}: 사각형이 아니라 로고 모양만 칠해짐`,
    s.exact > 0 && redShare < 0.6 && whiteShare > 0.3,
    `레드 ${(redShare * 100).toFixed(1)}% · 흰 배경 그대로 ${(whiteShare * 100).toFixed(1)}% · ${s.w}×${s.h}`);
  await scrollTo(0);
  await shotHeader(`04-unmix-${name.replace(/\.[^.]+$/, '')}-header-on-hero.png`);
  const info = await page.evaluate(() => ({
    bg: window.logoEditor.activeLogo().analysis.bg, ink: window.logoEditor.activeLogo().analysis.ink,
    blob: window.logoEditor.activeLogo().unmixUrl.slice(0, 5),
  }));
  check(`배경 분리 · ${name}: 분리 결과가 blob URL 마스크로 쓰임`, info.blob === 'blob:', `배경 rgb(${info.bg}) → 로고 rgb(${info.ink})`);
}


for (const name of Object.keys(EXPECTED).filter((n) => EXPECTED[n] === 'multi')) {
  await selectLogo(name);
  await settle();
  const info = await page.evaluate(() => ({
    matchDisabled: document.querySelector('input[name="mode"][value="match"]').disabled,
    customDisabled: document.querySelector('input[name="mode"][value="custom"]').disabled,
    checked: document.querySelector('input[name="mode"]:checked').value,
    chipsDisabled: [...document.querySelectorAll('#chips .chip')].every((b) => b.disabled),
    pickerDisabled: document.querySelector('#colorPicker').disabled && document.querySelector('#hexInput').disabled,
    maskHidden: document.querySelector('#headerLogo').hidden,
    imgShown: !document.querySelector('#headerLogoImg').hidden,
    note: document.querySelector('#lockNote').hidden ? '' : document.querySelector('#lockNote').textContent,
    reason: document.querySelector('#lockNote').textContent,
  }));
  // 잠긴 상태에서 칩을 억지로 눌러도 바뀌지 않는지
  await page.click('#chips .chip[data-color="#1F4FD8"]', { force: true }).catch(() => {});
  const still = await page.evaluate(() => ({ mode: document.querySelector('#device').dataset.logoMode, imgShown: !document.querySelector('#headerLogoImg').hidden }));
  check(`색 변경 잠금 · ${name}`,
    info.matchDisabled && info.customDisabled && info.checked === 'original' && info.chipsDisabled && info.pickerDisabled && info.maskHidden && info.imgShown && info.note && still.mode === 'original' && still.imgShown,
    info.reason);
  await shotHeader(`04-locked-${name.replace(/\.[^.]+$/, '')}-header.png`);
}
await page.locator('#secColor').screenshot({ path: join(outDir, '04-locked-color-panel.png') });

/* ───────── 그 밖: 원래 색 대비 경고, 삭제/복구, 업로드 저장, 모바일 ───────── */
await setHeight(15);
await selectLogo('kiehls_white.png');
await setMode('original');
await setSeg('hero', 'bright');
await scrollTo(400);
let warn = await page.evaluate(() => ({ hidden: document.querySelector('#contrastWarn').hidden, ratio: document.querySelector('#contrastWarn').dataset.ratio, text: document.querySelector('#contrastWarn').textContent }));
check('원래 색 유지: 흰 로고 + 흰 헤더 → 대비 경고', !warn.hidden && +warn.ratio < 3, warn.text);
await page.locator('#secColor').screenshot({ path: join(outDir, '05-original-contrast-warning.png') });
await selectLogo('innisfree.png');
await settle();
warn = await page.evaluate(() => ({ hidden: document.querySelector('#contrastWarn').hidden, ratio: document.querySelector('#contrastWarn').dataset.ratio }));
check('원래 색 유지: 검은 로고 + 흰 헤더 → 경고 없음', warn.hidden && +warn.ratio >= 3, `대비 ${warn.ratio}:1`);
await scrollTo(0);
await setMode('match');

await page.click('.logo-card[data-name="starbucks_75px.png"] .logo-del', { force: true });
let n = await page.$$eval('.logo-card', (els) => els.length);
check('올린 로고 삭제', n === TOTAL - 1, `삭제 후 ${n}개`);

// 업로드: 확장자를 속인 파일(JPEG 인데 .png) + 깨진 파일
const fakeJpeg = await pixelPage.evaluate(async () => {
  const c = document.createElement('canvas'); c.width = 240; c.height = 60;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 240, 60);
  g.fillStyle = '#0a2a6b'; g.font = 'bold 40px sans-serif'; g.textBaseline = 'middle'; g.fillText('UPLOAD', 14, 32);
  return c.toDataURL('image/jpeg', 0.92).split(',')[1];
});
await page.setInputFiles('#fileInput', [
  { name: 'uploaded_actually-jpeg.png', mimeType: 'image/png', buffer: Buffer.from(fakeJpeg, 'base64') },
  { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('this is not an image') },
  { name: 'vector.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="20"><rect width="80" height="20"/></svg>') },
  { name: 'svg_renamed.png', mimeType: 'image/png', buffer: Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 20"><rect width="80" height="20"/></svg>') },
]);
await page.waitForSelector('.logo-card[data-name="uploaded_actually-jpeg.png"]');
const up = await page.$eval('.logo-card[data-name="uploaded_actually-jpeg.png"]', (el) => ({
  type: el.dataset.type, pressed: el.getAttribute('aria-pressed'), badges: [...el.querySelectorAll('.badge')].map((b) => b.textContent),
}));
const msg = await page.$eval('#uploadMsg', (el) => (el.hidden ? '' : el.textContent));
check('업로드: .png 로 올린 JPEG → "실제 포맷: JPEG" 배지, 배경 분리, 바로 적용, "기본" 배지 없음',
  up.type === 'unmix' && up.pressed === 'true' && up.badges.includes('실제 포맷: JPEG') && !up.badges.includes('기본'), up.badges.join(', '));
check('업로드: 이미지가 아닌 파일은 안내 후 건너뜀', /broken\.png/.test(msg), msg);
const svgCards = await page.$$eval('.logo-card', (els) => els.filter((el) => el.dataset.format === 'SVG' || /vector\.svg|svg_renamed/.test(el.dataset.name)).length);
const accept = await page.getAttribute('#fileInput', 'accept');
check('업로드: SVG는 막힘 (.svg, 그리고 .png 로 이름만 바꾼 SVG 도)', svgCards === 0 && /vector\.svg: SVG는/.test(msg) && /svg_renamed\.png: SVG는/.test(msg) && !/svg/i.test(accept), `목록의 SVG ${svgCards}개`);
await page.screenshot({ path: join(outDir, '06-upload.png') });
await page.reload();
await page.waitForFunction(() => document.body.dataset.ready === '1');
n = await page.$$eval('.logo-card', (els) => els.length);
check('업로드한 로고는 새로고침 후에도 유지 (localStorage)', n === TOTAL && await page.isVisible('.logo-card[data-name="uploaded_actually-jpeg.png"]'), `${n}개`);
await page.click('.logo-card[data-name="uploaded_actually-jpeg.png"] .logo-del', { force: true });

await setSeg('device', 'mobile');
await settle();
const mob = await page.evaluate(() => {
  const dev = document.querySelector('#device').getBoundingClientRect();
  const slot = document.querySelector('#logoSlot').getBoundingClientRect();
  return {
    width: document.querySelector('#device').offsetWidth,
    navHidden: getComputedStyle(document.querySelector('.hd-nav')).display === 'none',
    burger: getComputedStyle(document.querySelector('.hd-container > .hd-icon-btn')).display !== 'none',
    offCenter: Math.abs((slot.left + slot.width / 2) - (dev.left + dev.width / 2)),
  };
});
check('모바일 390: 메뉴는 햄버거로 접히고 로고는 중앙', mob.width === 390 && mob.navHidden && mob.burger && mob.offCenter <= 0.5, `폭 ${mob.width}, 중앙 오차 ${mob.offCenter.toFixed(2)}px`);
await page.screenshot({ path: join(outDir, '07-mobile.png') });
await setSeg('device', 'desktop');

const css = await page.$eval('#cssCode', (el) => el.dataset.plain);
check('CSS 코드 블록에 마스크 규칙 표시', /-webkit-mask: var\(--logo-src\) center \/ contain no-repeat;/.test(css) && /--logo-color: var\(--nav-color\)/.test(css));
check('콘솔 오류 없음', consoleErrors.length === 0, consoleErrors.join(' | ') || '0건');

await page.screenshot({ path: join(outDir, '08-final-desktop.png') });
await browser.close();

const failed = results.filter((r) => !r.pass);
writeFileSync(join(outDir, 'results.json'), JSON.stringify({ url, analysis: table, checks: results }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
