// 공식 영양표 매칭 전수조사 (npx tsx scripts/audit-foods.ts)
// 메뉴마다 사람들이 쓸 법한 말투로 찾아보고, 그 메뉴가 AI에게 넘어가는 표에 들어가는지 본다
import { FOOD_TABLE } from '../src/data/foods';
import { matchFoods, foodTableText, GENERIC } from '../src/lib/foodTable';

const rows = FOOD_TABLE.split('\n').map((l) => { const [brand, name] = l.split('|'); return { brand, name }; });
const nick: Record<string, string[]> = { KFC: ['kfc', '케이에프씨'], 맘스터치: ['맘스터치', '맘터'], 버거킹: ['버거킹'], 롯데리아: ['롯데리아', '롯리'], 마이프로틴: ['마이프로틴'], 옵티멈뉴트리션: ['옵티멈'], 머슬팜: ['머슬팜'], BSN: ['bsn'] };
const variants = (core: string) => [...new Set([
  core, core.replace(/\s/g, ''), core.replace(/^리아\s*/, ''), core.replace(/^리아\s*/, '') + '버거',
  core.replace(/치킨버거$/, '버거'), core.replace(/버거$/, ''), core.split(' ')[0], `${core} 세트`, `${core} 하나`,
])].filter((v) => v.replace(/\s/g, '').length >= 2);

let bt = 0, bo = 0, nt = 0, no = 0, maxLen = 0;
const brandFails: string[] = [], plainFails: string[] = [];
for (const r of rows) {
  const core = r.name.replace(/\([^)]*\)/g, '').trim();
  const has = (q: string) => { const m = matchFoods(q); maxLen = Math.max(maxLen, foodTableText(m).length); return m.some((x) => x.brand === r.brand && x.name === r.name); };
  // 1) 브랜드를 적은 경우: 어떤 말투든 그 메뉴가 표에 들어가야 함
  for (const b of nick[r.brand]) for (const v of variants(core)) { bt++; if (has(`${b} ${v}`)) bo++; else brandFails.push(`${r.brand}|${r.name} ← ${b} ${v}`); }
  // 2) 브랜드 없이: 공식 이름, 띄어쓰기 없이, 앞 단어+세트(예: "더오치세트") — 앞 단어가 흔한 말이 아닐 때
  const fw = core.split(' ')[0];
  const plain = [core, core.replace(/\s/g, '')];
  if (fw !== core && fw.length >= 3 && !GENERIC.has(fw.toLowerCase())) plain.push(`${fw}세트`);
  if (core.replace(/\s/g, '').length >= 4) for (const v of plain) { nt++; if (has(`${v} 먹음`)) no++; else plainFails.push(`${r.brand}|${r.name} ← ${v}`); }
}
const pct = (a: number, b: number) => `${a}/${b} (${((a / b) * 100).toFixed(1)}%)`;
console.log(`브랜드 적은 경우: ${pct(bo, bt)}`);
brandFails.slice(0, 30).forEach((x) => console.log('  ✗', x));
console.log(`브랜드 없이 공식 이름만: ${pct(no, nt)}`);
plainFails.slice(0, 30).forEach((x) => console.log('  ✗', x));
// 3) 표에 없는 음식이 엉뚱하게 잡히면 안 됨
const neg = ['스타벅스 아이스 아메리카노', '편의점 불고기 도시락', '집밥 김치찌개', '닭가슴살 샐러드', '이탈리아 파스타', '맥도날드 빅맥 세트', '교촌 허니콤보', '삼겹살 200g 소주', '서브웨이 에그마요', '라면 하나', '사이즈 큰 아메리카노', '치즈 김밥'];
const bad = neg.map((q) => [q, matchFoods(q).length] as const).filter(([, n]) => n > 0);
console.log(`표에 없는 음식이 잘못 잡힘: ${bad.length}/${neg.length}`, bad.map(([q, n]) => `${q}(${n})`).join(', '));
console.log(`AI에게 넘어가는 표 최대 크기: ${(maxLen / 1024).toFixed(1)}KB`);
