import { MUSCLES } from '../data/muscles';
import type { Exercise, MuscleCode, RoutineItem } from '../types';
import { askGeminiChat, type Part, type Turn } from './ai';
import { fmtDur } from './cardio';
import { parseJson } from './json';

/**
 * 이름을 모르는 종목을 말로 설명하면 앱에 있는 종목 중에서 찾아 준다.
 * AI는 "어떤 종목 같은지"만 판단한다. 넣기·되돌리기는 앱이 하고, 넣기 전에 항상 사용자에게 확인받는다.
 */
export interface FindMsg {
  id: number; role: 'user' | 'model'; text: string;
  /** 비슷한 후보(고르면 제안으로 바뀐다) */
  options?: string[];
  /** 사용자가 말한 세트 수(후보를 고를 때 쓴다) */
  sets?: number;
  /** 넣을지 물어보는 종목 하나 */
  proposal?: { exId: string; sets: number; state: 'open' | 'dropped' | 'added' | 'undone'; uid?: string };
  /** 앱에 없는 종목 이름 */
  missing?: string;
  error?: boolean;
}
export interface FindReply { heard: string; intent: 'yes' | 'no' | 'other'; say: string; propose: string | null; options: string[]; sets: number | null; missing: string | null }

const muscles = (e: Exercise) => Object.keys(e.primary).map((m) => MUSCLES[m as MuscleCode]?.ko ?? m).join(',');
const catalog = (all: Exercise[]) => all.map((e) => [e.id, e.name, e.aliases.join(','), e.en, e.equipment, muscles(e)].join('|')).join('\n');

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    heard: { type: 'STRING', description: '음성이면 들린 말을 그대로 받아 적은 것. 사람 말이 안 들리면 빈 문자열. 글이면 빈 문자열' },
    intent: { type: 'STRING', enum: ['yes', 'no', 'other'], description: '방금 물어본 종목을 넣자는 말이면 yes, 아니라는 말이면 no, 그 밖엔 other' },
    say: { type: 'STRING', description: '사용자에게 할 말. 1~2문장' },
    propose: { type: 'STRING', nullable: true, description: '하나로 좁혀졌을 때 그 종목 id. 아니면 null' },
    options: { type: 'ARRAY', items: { type: 'STRING' }, description: '아직 헷갈리는 후보 id 2~3개. 없으면 빈 배열' },
    sets: { type: 'INTEGER', nullable: true, description: '사용자가 세트 수를 말했을 때만' },
    missing: { type: 'STRING', nullable: true, description: '설명한 운동이 분명한데 목록에 없을 때 그 운동의 흔한 한국어 이름' },
  },
  required: ['heard', 'intent', 'say', 'propose', 'options', 'sets', 'missing'],
};

const system = (all: Exercise[], inRoutine: string[]) => `너는 헬스장 종목 찾기 도우미야. 사용자는 운동 이름을 몰라서 동작·기구·자극 부위를 말로 설명해. 아래 종목 목록에서 무엇인지 찾아 줘.

[대화법]
- 해요체로 짧게 1~2문장. 소리 내어 읽어 주니 기호·목록·영어 이름·id는 say에 쓰지 마.
- 설명만으로 하나로 좁혀지면 propose에 그 id를 넣고, say에는 왜 그 종목 같은지만 말해. "넣을까요?"는 앱이 물으니 쓰지 마.
- 여러 개가 비슷하면 options에 2~3개를 넣고, 그걸 가르는 질문 하나만 해(기구, 앉는지 서는지, 당기는지 미는지, 손잡이 방향, 어디가 자극되는지).
- 단서가 거의 없으면 options는 비우고 질문 하나만 해. 질문은 두 번까지만 하고, 그다음엔 가장 비슷한 후보를 보여 줘.
- 사용자가 제안한 종목에 대해 더 물어보면 답하고, 여전히 그 종목이면 propose에 다시 넣어.
- 사용자가 아니라고 하면 같은 종목을 다시 제안하지 말고 다른 점을 물어봐.
- 목록에 정말 없으면 missing에 이름을 쓰고, 비슷한 대신할 종목이 있으면 options에 넣어. 억지로 다른 종목을 맞는 척하지 마.
- 확실하지 않으면 확실하지 않다고 해. 이미 넣었다거나 넣겠다고 말하지 마.
- 운동 찾기와 상관없는 말이면 짧게 답하고 어떤 운동을 찾는지 물어봐.
- 음성은 헬스장 소음이 섞일 수 있어. 음악이나 남의 말만 들리면 heard를 비워. 안 들린 말을 지어내지 마.

[이미 넣어 둔 종목]
${inRoutine.join(', ') || '없음'}

[종목 목록: id|이름|다른 이름|영어|기구|주로 쓰는 근육]
${catalog(all)}`;

const SEND = 14;
/** 대화 → AI. 앞 대화는 글로만 보내고, 마지막 말만 음성일 수 있다 */
export async function askFinder(msgs: FindMsg[], audio: string | null, all: Exercise[], inRoutine: string[], signal?: AbortSignal, ask: typeof askGeminiChat = askGeminiChat): Promise<FindReply> {
  const name = new Map(all.map((e) => [e.id, e.name]));
  const contents: Turn[] = [];
  const add = (role: Turn['role'], part: Part) => {
    const last = contents[contents.length - 1];
    if (last?.role === role) last.parts.push(part); else contents.push({ role, parts: [part] });
  };
  for (const m of msgs.filter((x) => !x.error).slice(-SEND)) {
    const p = m.proposal, note = [
      m.options?.length && `후보: ${m.options.map((i) => name.get(i)).join(', ')}`,
      p && `제안: ${name.get(p.exId)}${p.state === 'added' ? ' → 넣음' : p.state === 'undone' ? ' → 넣었다가 뺌' : ''}`,
    ].filter(Boolean).join(' / ');
    add(m.role, { text: note ? `${m.text} (${note})` : m.text });
  }
  if (audio) add('user', { inlineData: { mimeType: 'audio/wav', data: audio } });
  // 대화는 사용자 말로 시작해야 한다
  while (contents[0]?.role === 'model') contents.shift();
  const j = parseJson(await ask(contents, { system: system(all, inRoutine), schema: SCHEMA, temperature: 0.2, thinking: 'low', signal }));
  return cleanReply(j, name);
}

/** 넣는 일과 "넣을까요?"는 앱이 하므로, AI가 넣었다고 하거나 따로 묻는 말은 뺀다(앱 말과 어긋나지 않게) */
export function cleanSay(s: string, proposing: boolean) {
  const out = (s.match(/(?:\d\.\d|[^.!?])+[.!?]*/g) ?? []).map((x) => x.trim()).filter((x) => !/(넣|추가|담|등록)(았|었|했|됐|되었|을게|을까|할게|할까|아 ?드|어 ?드|해 ?드)/.test(x));
  // 하나를 제안할 땐 앱이 바로 뒤에 물어보니, 되묻는 말은 풀어 쓰거나 뺀다
  return (proposing ? out.map((x) => x.replace(/일까요\?$/, '인 것 같아요.')).filter((x) => !x.endsWith('?')) : out).join(' ');
}

/** AI 답에서 앱이 믿고 쓸 수 있는 것만 남긴다(없는 id는 버린다) */
export function cleanReply(j: Record<string, unknown>, known: Map<string, string>): FindReply {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const ok = (v: unknown): v is string => typeof v === 'string' && known.has(v);
  let propose = ok(j.propose) ? j.propose : null;
  let options = propose ? [] : [...new Set(Array.isArray(j.options) ? j.options.filter(ok) : [])].slice(0, 3);
  if (options.length === 1) { propose = options[0]; options = []; }
  const n = Number(j.sets);
  const missing = propose ? null : str(j.missing).slice(0, 30) || null;
  return {
    heard: str(j.heard), intent: j.intent === 'yes' || j.intent === 'no' ? j.intent : 'other', propose, options, missing,
    sets: j.sets != null && n >= 1 && n <= 10 ? Math.round(n) : null,
    say: cleanSay(str(j.say), !!propose) || (propose || options.length ? '이 종목 같아요.' : '딱 맞는 종목을 못 찾았어요. 기구나 자세를 조금 더 말해 주세요.'),
  };
}

const YES = '(?:네+|넵|넹|넴|예|응+|엉|어|웅|ㅇ+|ㅇㅋ|ㄱ+|오케이|오키|ok|okay|yes|그래요?|그러자|좋아요?|좋네요?|맞[아어]요?|맞네요?)';
// 혼자서는 승낙이 아니고, 승낙이나 '넣어줘'와 같이 있을 때만 뜻이 통하는 말
const MOD = '(?:그거|이거|그걸로|이걸로|이대로|그대로|바로)';
const ADD = '(?:(?:루틴에|기록에)?(?:넣어|추가해|넣자|추가|추가하자|담아)(?:줘요?|주세요|요)?)';
const YES_RE = new RegExp(`^(?=(?:${MOD})*(?:${YES}|${ADD}))(?:${YES}|${MOD})*(?:${ADD})?$`, 'i');
/** "응, 넣어줘"처럼 승낙만 있는 말인지. "네 근데 다른 거요"처럼 딴말이 섞이거나 "맞아?"처럼 되묻는 말은 아니다 */
export function isYes(t: string) {
  if (/[?？]/.test(t)) return false;
  const s = t.replace(/[\s.,!?~…"'’]/g, '');
  return s.length > 0 && s.length <= 20 && YES_RE.test(s);
}

/** 루틴에 들어갈 모습: "4세트 × 8회" */
export function itemText(it: RoutineItem) {
  const x = it.plan?.[0];
  const one = x?.seconds ? fmtDur(x.seconds) : x?.distance ? `${x.distance}m` : x?.reps ? `${x.reps}회` : '';
  return [`${it.sets}세트`, one].filter(Boolean).join(' × ');
}
