// AI 코치 답을 실제 AI로 비교: 예전 지시문(배포된 커밋) vs 새 지시문, 그리고 성격별 답
// 암호는 터미널에서 직접 입력 → 환경변수 NEXTREP_PASS로만 받는다.  결과: test-photos/coach-result.txt (git에 안 올라감)
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { coachSystem, tidy, TONES, type CoachTone } from '../src/lib/coachPrompt';

const URL = process.env.NEXTREP_URL ?? 'https://nextrep-ai.pyprog07.workers.dev';
const PASS = process.env.NEXTREP_PASS;
if (!PASS) { console.error('NEXTREP_PASS(서버 암호) 환경변수가 없어요'); process.exit(1); }
const OLD = execSync('git show 8be80cb:src/lib/chat.ts').toString().match(/const SYSTEM = `([\s\S]*?)`;/)![1];

// 지어낸 예시 기록 (실제 사용자 기록 아님)
const FACTS = `[기준]
지금: 오늘(12/22 화). 아래 날짜는 모두 이 기준의 상대 날짜야.

[프로필]
성별 남, 나이 25, 키 175cm, 체중 72kg
운동 경력 중급, 운동 목표 근비대, 세트 강도 실패까지
식단 목표 린매스업, 하루 목표 2750kcal · 단백질 140g · 탄수 370g · 지방 75g, 유지 칼로리 2620kcal

[운동 빈도]
최근 4주 13일 운동 (주 평균 3.3회). 마지막 운동: 3일 전(12/19 토)

[최근 2주 운동 기록]
6일 전(12/16 수) 하체: 스쿼트(100kg×6, 100kg×5, 95kg×6) / 레그 컬(45kg×12, 45kg×10)
3일 전(12/19 토) 가슴·삼두: 벤치프레스(70kg×8, 70kg×7, 70kg×6) / 인클라인 덤벨 프레스(26kg×9, 26kg×8)

[종목별 추정 1RM 추세 (최근 8주)]
벤치프레스: 9회 기록, 54일 전(10/29 목) 86kg → 3일 전(12/19 토) 88.5kg (+2.9%) · 최근 3번 정체
스쿼트: 7회 기록, 50일 전(11/2 월) 112kg → 6일 전(12/16 수) 120kg (+7.1%)

[근육별 세트 (주동 1·보조 0.5)]
가슴: 이번 주 0 / 지난주 9
등: 이번 주 0 / 지난주 5
대퇴사두: 이번 주 0 / 지난주 8

[식단 (최근 7일)]
오늘(12/22 화): 640kcal, 단백질 38g (오늘은 아직 진행 중)
어제(12/21 월): 2380kcal, 단백질 118g
기록한 날 평균: 2410kcal, 단백질 116g (목표 2750kcal · 140g)

[체중]
14일 전(12/8 화) 71.9kg, 오늘(12/22 화) 72kg
주간 변화: 실제 0.1%, 목표 0.1~0.25%`;

type Turn = { role: 'user' | 'model'; text: string };
const CASES: Turn[][] = [
  [{ role: 'user', text: '오늘 뭐하지' }],
  [{ role: 'user', text: '벤치 왜 안늘어' }],
  [{ role: 'user', text: '오늘 단백질 충분해?' }],
  [{ role: 'user', text: '랫풀다운 등에 자극이 안와' }],
  [{ role: 'user', text: '크레아틴 먹어야돼?' }, { role: 'model', text: '필수는 아니지만 효과가 꽤 확실한 편이에요. 하루 3~5g씩 매일 드시면 돼요.' }, { role: 'user', text: '그럼 쉬는날도?' }],
  [{ role: 'user', text: '아 오늘 진짜 가기싫다' }],
  [{ role: 'user', text: 'ㅇㅋ 고마워' }],
];

async function ask(system: string, turns: Turn[], temperature: number, thinking: string) {
  const t0 = Date.now();
  try {
    const r = await fetch(URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App-Pass': PASS! },
      body: JSON.stringify({ contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })), thinking, systemInstruction: { parts: [{ text: system }] }, generationConfig: { temperature } }),
    });
    const d = await r.json().catch(() => ({}));
    const a = r.ok ? (d?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('') : `✗ ${d?.error?.message ?? d?.error ?? r.status}`;
    return { a, s: ((Date.now() - t0) / 1000).toFixed(1), m: r.headers.get('x-model') };
  } catch (e) { return { a: `✗ ${(e as Error).message}`, s: '-', m: null }; }
}

const jobs: { label: string; run: () => ReturnType<typeof ask> }[] = [];
for (const c of CASES) {
  const q = c[c.length - 1].text;
  jobs.push({ label: `Q. ${q}\n[예전]`, run: () => ask(`${OLD}\n\n[데이터]\n${FACTS}`, c, 0.5, 'low') });
  jobs.push({ label: `Q. ${q}\n[새로]`, run: async () => { const r = await ask(coachSystem('trainer', FACTS), c, 0.7, 'low'); return { ...r, a: tidy(r.a) }; } });
}
for (const t of TONES.slice(1)) for (const i of [1, 5]) {
  jobs.push({ label: `Q. ${CASES[i][0].text}\n[${t.name}]`, run: async () => { const r = await ask(coachSystem(t.id as CoachTone, FACTS), CASES[i], 0.7, 'low'); return { ...r, a: tidy(r.a) }; } });
}
// 무료 한도(분당 15회) 때문에 4.3초 간격으로 출발, 답은 겹쳐서 기다린다
const out = await Promise.all(jobs.map(async (j, i) => {
  await new Promise((r) => setTimeout(r, i * 4300));
  const r = await j.run();
  console.log(`${i + 1}/${jobs.length} ${r.a.startsWith('✗') ? r.a : 'ok'} ${r.s}초`);
  return `${j.label} ${r.a.length}자 · ${r.s}초 · ${r.m ?? ''}\n${r.a}\n`;
}));
writeFileSync('test-photos/coach-result.txt', out.join('\n----------\n'));
console.log('끝! 이 창은 그대로 두고 Claude에게 "다 됐어"라고 말해 주세요');
