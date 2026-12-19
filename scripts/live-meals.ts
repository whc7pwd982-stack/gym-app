// 실제 AI 서버로 식단 분석을 돌려 보는 테스트 (앱과 같은 코드: src/lib/mealAi.ts)
// 암호는 파일에 적지 않는다. 실행하는 사람이 터미널에서 직접 입력 → 환경변수 NEXTREP_PASS로만 받는다.
//   npx tsx scripts/live-meals.ts            (기본 문장들)
//   npx tsx scripts/live-meals.ts "더오치세트" "싸이버거"
import { analyzeMeal, type AskFn } from '../src/lib/mealAi';

const URL = process.env.NEXTREP_URL ?? 'https://nextrep-ai.pyprog07.workers.dev';
const PASS = process.env.NEXTREP_PASS;
if (!PASS) { console.error('NEXTREP_PASS(서버 암호) 환경변수가 없어요'); process.exit(1); }

const CASES = process.argv.slice(2).length ? process.argv.slice(2) : [
  '더오치세트',
  '더오치 맥시멈2 세트 제로콜라',
  '싸이버거 세트 제로콜라',
  '롯데리아 핫크리스피버거 세트',
  '버거킹 롱버거 단품',
  '몬스터와퍼 세트 콜라',
  'kfc 징거버거 세트',
  '모짜렐라인더버거',
  '신타6 2스쿱 물에 타서',
  '김치찌개랑 밥 한공기',
  '닭가슴살 100g 고구마 150g',
  '스타벅스 카페라떼 톨',
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let calls = 0;
// 무료 한도(분당 15회)를 넘지 않게 호출 사이 5초 쉰다
const ask: AskFn = async (parts, opts) => {
  if (calls++) await sleep(5000);
  const r = await fetch(URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-App-Pass': PASS },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      systemInstruction: { parts: [{ text: opts.system }] },
      generationConfig: { temperature: opts.temperature, responseMimeType: 'application/json', responseSchema: opts.schema },
    }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error?.message ?? data?.error ?? `서버 오류 ${r.status}`);
  return (data?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('');
};

let fail = 0;
for (const memo of CASES) {
  try {
    const r = await analyzeMeal(memo, null, ask);
    const kcal = Math.round(r.items.reduce((a, x) => a + (Number(x.kcal) || 0), 0));
    const prot = Math.round(r.items.reduce((a, x) => a + (Number(x.protein) || 0), 0));
    console.log(`\n■ ${memo}  →  ${r.title} · ${kcal}kcal · 단백질 ${prot}g  (공식표 ${r.table.length}줄 붙임)`);
    for (const i of r.items) console.log(`   - ${i.name} ${i.amount ?? ''}: ${Math.round(i.kcal)}kcal, 단백질 ${Math.round(i.protein)}g`);
    if (!r.items.length) { fail++; console.log('   ✗ 음식 목록이 비었음'); }
  } catch (e) {
    fail++;
    console.log(`\n■ ${memo}  →  ✗ 오류: ${(e as Error).message}`);
  }
}
console.log(`\n끝: ${CASES.length}개 중 실패 ${fail}개, AI 호출 ${calls}번`);
