// public/ 아이콘 PNG 생성 (iOS·안드로이드 홈 화면용). iOS가 모서리를 직접 둥글게 깎으므로 PNG는 꽉 찬 정사각형으로 만든다.
// 로고: 계단 N(F4) — 왼쪽 기둥에서 오른쪽 기둥으로 갈수록 진해진다(성장). 반투명 대신 남색 위에 섞은 단색을 써서 겹친 곳이 진해지지 않게 한다.
import sharp from 'sharp';
import fs from 'node:fs';

const BG = '#14172e';
export const MARK = `
  <rect x="31" y="30" width="15" height="60" fill="#666877"/>
  <rect x="45" y="30" width="11" height="23" fill="#8a8b97"/>
  <rect x="55" y="48.5" width="10" height="23" fill="#b9b9c0"/>
  <rect x="64" y="67" width="11" height="23" fill="#dcdce0"/>
  <rect x="74" y="30" width="15" height="60" fill="#ffffff"/>`;
const mark = (scale = 1) => `<g transform="translate(${60 - 60 * scale} ${60 - 60 * scale}) scale(${scale})">${MARK}</g>`;
const square = (scale) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="${BG}"/>${mark(scale)}</svg>`);

fs.writeFileSync('public/icon-v3.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">\n  <rect width="120" height="120" rx="27" fill="${BG}"/>${MARK}\n</svg>\n`);
const out = [
  ['apple-touch-icon-v3.png', 180, 1],
  ['icon-v3-64.png', 64, 1],
  ['icon-v3-192.png', 192, 1],
  ['icon-v3-512.png', 512, 1],
  ['icon-v3-maskable-512.png', 512, 0.8], // 안드로이드 마스크 안전 영역
];
for (const [name, size, scale] of out) {
  await sharp(square(scale), { density: 600 }).resize(size, size).png().toFile(`public/${name}`);
}
// favicon.ico 대신 48px PNG를 ico 이름으로 둔다(브라우저는 PNG 아이콘도 읽음)
await sharp(fs.readFileSync('public/icon-v3.svg'), { density: 300 }).resize(48, 48).png().toFile('public/favicon.ico');
console.log('icons ok');
