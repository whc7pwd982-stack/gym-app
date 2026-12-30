// 운동 찾기를 실제 AI로 시험: 글 설명, 이어지는 대화, 컴퓨터 목소리로 만든 음성
// 암호는 터미널에서 직접 입력 → 환경변수 NEXTREP_PASS로만 받는다.  결과: test-photos/finder-result.txt (git에 안 올라감)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { BUILTIN } from '../src/lib/exercises';
import { askFinder, isYes, type FindMsg, type FindReply } from '../src/lib/finder';
import type { Turn } from '../src/lib/ai';
import { toWav } from '../src/lib/voice';

const URL = process.env.NEXTREP_URL ?? 'https://nextrep-ai.pyprog07.workers.dev';
const PASS = process.env.NEXTREP_PASS;
if (!PASS) { console.error('NEXTREP_PASS(서버 암호) 환경변수가 없어요'); process.exit(1); }
const DIR = 'test-photos/voice/', OUT = 'test-photos/finder-result.txt';
const name = (id: string) => BUILTIN.find((e) => e.id === id)?.name ?? id;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 앱의 askGeminiChat과 같은 요청(앱 저장소가 없는 환경이라 주소·암호만 따로 받는다)
let next = 0;
async function ask(contents: Turn[], o: { system?: string; schema?: object; temperature?: number; thinking?: string }) {
  const at = Math.max(Date.now(), next); next = at + 4600; await wait(at - Date.now()); // 1분 15번 제한
  const r = await fetch(URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App-Pass': PASS! }, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ contents, thinking: o.thinking, systemInstruction: { parts: [{ text: o.system }] }, generationConfig: { temperature: o.temperature, responseMimeType: 'application/json', responseSchema: o.schema } }) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) { console.error('암호가 맞지 않아요'); process.exit(1); }
  if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(d.error ?? d).slice(0, 150)}`);
  return (d.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('');
}
const apply = (msgs: FindMsg[], r: FindReply) => msgs.push({ id: msgs.length, role: 'model', text: r.say, options: r.options.length ? r.options : undefined, proposal: r.propose ? { exId: r.propose, sets: r.sets ?? 4, state: 'open' } : undefined });
const show = (r: FindReply) => `${r.propose ? `제안=${name(r.propose)}` : r.options.length ? `후보=${r.options.map(name).join('/')}` : r.missing ? `없음=${r.missing}` : '질문'}${r.sets ? ` ${r.sets}세트` : ''} | ${r.say}`;
const log: string[] = []; let good = 0, total = 0;
const line = (ok: boolean, s: string) => { total++; if (ok) good++; const t = `${ok ? 'OK ' : 'XX '} ${s}`; log.push(t); console.log(t); };

// [설명들, 맞는 종목 id들(제안이나 후보에 있으면 됨)]
const TEXT: [string[], string[]][] = [
  [['앉아서 위에 있는 봉 가슴으로 당기는거'], ['ex66', 'ex72']],
  [['양쪽 손잡이 가운데로 모으는 가슴 머신'], ['ex23']],
  [['누워서 엉덩이 들어올리는거'], ['ex195', 'ex196', 'ex197']],
  [['덤벨 옆으로 드는 어깨운동'], ['ex39']],
  [['앉아서 다리 벌리는 기계'], ['ex200']],
  [['밧줄 얼굴쪽으로 당기는거'], ['ex51']],
  [['엎드려서 다리 뒤로 접는 기구'], ['ex190']],
  [['뒷발 의자에 올려놓고 한다리로 앉는거'], ['ex167']],
  [['그 케이블로 팔 펴서 허벅지까지 쭉 내리는 등운동'], ['ex73']],
  [['삼두 하는건데 누워서 이마쪽으로 내리는거 3세트로'], ['ex132', 'ex133', 'ex134']],
  [['등운동인데', '기구에 앉아서 하는거', '앞에서 배쪽으로 당겨'], ['ex87', 'ex90', 'ex88', 'ex81']],
  [['소서스쿼트 말고 그 발 어깨보다 넓게 벌리고 덤벨 하나 가슴앞에 안고 앉는거'], ['ex152', 'ex162']],
  [['수영장에서 물 잡아당기는 기계같은거 서서 하는데 스키타는 동작'], [BUILTIN.find((e) => e.name === '스키에르그')!.id]],
];
// 음성: [파일, 앞에 제안이 있었는지, 맞는지 보는 함수, 소음]
const V: [string, boolean, (r: FindReply) => boolean, number][] = [
  ['desc1', false, (r) => ['ex66', 'ex72'].some((i) => r.propose === i || r.options.includes(i)), 0],
  ['desc1', false, (r) => ['ex66', 'ex72'].some((i) => r.propose === i || r.options.includes(i)), 0.05],
  ['desc2', false, (r) => ['ex200'].some((i) => r.propose === i || r.options.includes(i)), 0],
  ['yes', true, (r) => isYes(r.heard) && r.intent === 'yes', 0],
  ['yes', true, (r) => isYes(r.heard) && r.intent === 'yes', 0.05],
  ['short', true, (r) => isYes(r.heard) && r.intent === 'yes', 0],
  ['no', true, (r) => !isYes(r.heard) && r.intent !== 'yes', 0],
  ['but', true, (r) => !isYes(r.heard) && r.sets === 3, 0],
  ['none', true, (r) => !r.heard, 0.05],
];
function wav(f: string, noise: number) {
  let s: Float32Array;
  if (f === 'none') s = new Float32Array(32000);
  else { const b = readFileSync(`${DIR}${f}.wav`), at = b.indexOf('data') + 8; s = new Float32Array(Math.floor((b.length - at) / 2)).map((_, i) => b.readInt16LE(at + i * 2) / 32768); }
  // 헬스장 비슷한 소음: 잡음 + 쿵쿵거리는 음악 소리
  if (noise) s = s.map((v, i) => { const t = i / 16000, beat = Math.exp(-((t * 2) % 1) * 6); return v * 0.6 + (Math.random() - 0.5) * noise + Math.sin(t * 2 * Math.PI * 110) * beat * noise + Math.sin(t * 2 * Math.PI * 392) * noise * 0.3; });
  return toWav([s], 16000);
}

const jobs: Promise<void>[] = [];
for (const [says, want] of TEXT) jobs.push((async () => {
  const msgs: FindMsg[] = [], out: string[] = []; let ok = false;
  try {
    for (const t of says) {
      msgs.push({ id: msgs.length, role: 'user', text: t });
      const r = await askFinder(msgs, null, BUILTIN, ['스쿼트'], undefined, ask as never);
      apply(msgs, r); out.push(`"${t}" → ${show(r)}`);
      ok = want.length ? want.some((i) => r.propose === i || r.options.includes(i)) : !r.propose;
      if (r.propose) break;
    }
  } catch (e) { out.push(String(e)); }
  line(ok, out.join('\n      '));
})());
for (const [f, asked, good1, noise] of V) jobs.push((async () => {
  if (f !== 'none' && !existsSync(`${DIR}${f}.wav`)) return line(false, `음성 파일 없음 ${f}`);
  const msgs: FindMsg[] = asked ? [{ id: 0, role: 'user', text: '엎드려서 다리 접는 거' }, { id: 1, role: 'model', text: '햄스트링 운동이에요. 라잉 레그컬, 4세트 × 13회로 넣을까요?', proposal: { exId: 'ex190', sets: 4, state: 'open' } }] : [];
  try {
    const r = await askFinder(msgs, wav(f, noise), BUILTIN, ['스쿼트'], undefined, ask as never);
    line(good1(r), `[음성 ${f}${noise ? '+소음' : ''}] 들음="${r.heard}" 뜻=${r.intent} ${show(r)}`);
  } catch (e) { line(false, `[음성 ${f}] ${e}`); }
})());
await Promise.all(jobs);
log.push(`\n${good}/${total}`); writeFileSync(OUT, log.join('\n'), 'utf8');
console.log(`\n${good}/${total}  결과 저장: ${OUT}`);
