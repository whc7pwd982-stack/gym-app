// 사진 식단 분석 정확도 테스트 (앱과 같은 코드: src/lib/mealAi.ts)
// test-photos/ 에 사진을 넣는다. 파일 이름 = 음식_실제kcal[_실제단백질].jpg  (예: 싸이버거세트_873_32.jpg)
// 파일 이름은 채점에만 쓰고 AI에게 보내지 않는다. 정답을 모르면 음식 이름만 적어도 된다.
// 암호는 환경변수 NEXTREP_PASS로만 받는다. --dry 를 붙이면 서버에 보내지 않고 사진 준비만 확인한다.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { analyzeMeal, type AskFn } from '../src/lib/mealAi';

// 폴더를 안 주면 test-photos. 고친 뒤 확인은 test-photos/new 로
const DIR = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'test-photos';
const DRY = process.argv.includes('--dry');
const SERVER = process.env.NEXTREP_URL ?? 'https://nextrep-ai.pyprog07.workers.dev';
const PASS = process.env.NEXTREP_PASS;
if (!DRY && !PASS) { console.error('NEXTREP_PASS(서버 암호) 환경변수가 없어요'); process.exit(1); }

// 앱(imageToBase64)처럼 긴 변 1024px JPEG 품질 82로 줄인다
const PY = `import sys,io,base64
from PIL import Image,ImageOps
im=ImageOps.exif_transpose(Image.open(sys.argv[1])).convert('RGB')
im.thumbnail((1024,1024))
b=io.BytesIO(); im.save(b,'JPEG',quality=82)
print(base64.b64encode(b.getvalue()).decode())`;
const load = (f: string) => ({ mimeType: 'image/jpeg', data: execFileSync('py', ['-I', '-c', PY, `${DIR}/${f}`], { maxBuffer: 5e7, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim() });

let calls = 0;
let next = 0; // 다음 호출을 시작해도 되는 시각
const ask: AskFn = async (parts, opts) => {
  // 사진은 동시에 처리하되, 호출 시작은 4.3초 간격(분당 14회)으로 → 무료 한도 분당 15회를 안 넘는다
  calls++;
  const at = Math.max(Date.now(), next);
  next = at + (/^http:\/\/127\.0\.0\.1/.test(SERVER) ? 0 : 4300); // 가짜 로컬 서버면 안 쉼
  await new Promise((r) => setTimeout(r, at - Date.now()));
  const r = await fetch(SERVER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-App-Pass': PASS! },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      systemInstruction: { parts: [{ text: opts.system }] },
      generationConfig: { temperature: opts.temperature, responseMimeType: 'application/json', responseSchema: opts.schema },
    }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d?.error?.message ?? d?.error ?? `서버 오류 ${r.status}`);
  return (d?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('');
};

const files = readdirSync(DIR).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
const skipped = readdirSync(DIR).filter((f) => f.includes('.') && !files.includes(f));
if (skipped.length) console.log(`건너뜀(jpg·png·webp만 됨): ${skipped.join(', ')}`);
if (!files.length) { console.log(`${DIR} 폴더에 사진이 없어요`); process.exit(0); }

const errs: number[] = [];
let fail = 0;
await Promise.all(files.map(async (f) => {
  const out: string[] = []; // 사진별로 모아서 한 번에 출력(섞이지 않게)
  const [name, k, p] = f.replace(/\.[^.]+$/, '').split('_');
  const want = Number(k) || 0, wantP = Number(p) || 0;
  try {
    const ph = load(f);
    if (DRY) { console.log(`${f}: 준비됨 ${Math.round(ph.data.length / 1365)}KB, 정답 ${want || '없음'}kcal 단백질 ${wantP || '없음'}g`); return; }
    const r = await analyzeMeal('', ph, ask);
    const items = r.items ?? [];
    const sum = (key: 'kcal' | 'protein') => Math.round(items.reduce((a, x) => a + (Number(x[key]) || 0), 0));
    const got = sum('kcal');
    const e = want ? ((got - want) / want) * 100 : null;
    if (e != null) errs.push(Math.abs(e));
    out.push(`\n■ ${name} → ${r.title} · ${got}kcal · 단백질 ${sum('protein')}g${e != null ? `  | 정답 ${want}kcal${wantP ? ` ${wantP}g` : ''} | 오차 ${e > 0 ? '+' : ''}${e.toFixed(0)}%` : ''}`);
    for (const i of items) out.push(`   - ${i.name} ${i.amount ?? ''}: ${Math.round(i.kcal)}kcal, 단백질 ${Math.round(i.protein)}g`);
    if (!items.length) { fail++; out.push('   ✗ 음식 목록이 비었음'); }
  } catch (e) { fail++; out.push(`\n■ ${name} → ✗ 오류: ${(e as Error).message.split('\n')[0]}`); }
  if (out.length) console.log(out.join('\n'));
}));
if (!DRY) console.log(`\n끝: ${files.length}장, 실패 ${fail}장, AI 호출 ${calls}번${errs.length ? `, 평균 오차 ${(errs.reduce((a, b) => a + b, 0) / errs.length).toFixed(0)}% (정답 있는 ${errs.length}장)` : ''}`);
