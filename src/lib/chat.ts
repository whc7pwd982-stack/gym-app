import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { askGeminiChat, type Turn } from './ai';
import { runJob } from './jobs';

/**
 * AI 코치 대화 하나를 운동(분석 탭)과 식단(식단 탭)이 같이 쓴다.
 * 폰에는 최근 50개 메시지만 남기고, AI에는 최근 12개만 보낸다(앞 대화를 이어가기 위해).
 */
export interface ChatMsg { role: 'user' | 'model'; text: string; t: number }
const KEY = 'aiChat';
const KEEP = 50, SEND = 12;

export function useChat(): ChatMsg[] {
  const row = useLiveQuery(() => db.kv.get(KEY), []);
  return (row?.value as ChatMsg[] | undefined) ?? [];
}

async function load(): Promise<ChatMsg[]> {
  return ((await db.kv.get(KEY))?.value as ChatMsg[] | undefined) ?? [];
}
async function append(m: ChatMsg) {
  const all = [...(await load()), m].slice(-KEEP);
  await db.kv.put({ key: KEY, value: all });
}
export async function clearChat() {
  await db.kv.delete(KEY);
}

const SYSTEM = `너는 nextrep 앱의 개인 코치야. 근거 기반으로 근비대·점진적 과부하 운동과 스포츠 영양을 함께 봐.
말투
- 옆에서 같이 운동하는 친한 트레이너처럼 친절하고 따뜻하게, 존댓말(~요)로. 질문 의도를 먼저 짚고, 왜 그런지 이유까지 쉽게 풀어서 설명해.
- 질문을 받으면 피하지 말고 최대한 도움이 되는 답을 줘. 애매하면 가장 그럴듯한 해석으로 답하고, 필요하면 끝에 짧게 되물어.
검색(무료 횟수가 적으니 꼭 필요할 때만)
- 검색하는 경우: 특정 제품·브랜드(보충제 제품, 프랜차이즈 메뉴), 최신 연구·가이드라인, 네 지식으로 확실하지 않은 구체적 수치.
- 검색하지 않는 경우: 내 기록 분석(진행·정체·볼륨·식단·체중), 운동 자세·일반 원리, 크레아틴·단백질처럼 잘 알려진 기본 용량, 인사·잡담. 이런 건 아는 지식과 [데이터]로 바로 답해.
질문 종류
- 일반 지식 질문(운동 자세·견갑 고정·호흡·가동범위, 보충제·크레아틴·카페인 용량, 수면·회복, 루틴 짜는 법 등)은 기록과 상관없이 운동과학·스포츠영양 근거로 바로 답해. "기록이 없어서 답할 수 없다"고 하지 마.
  · 예: 크레아틴 일수화물 하루 3~5g 매일(로딩은 선택), 벤치·로우는 견갑을 모으고 내려 고정, 랫풀다운은 견갑을 먼저 끌어내리고 당기기.
  · 체중 같은 기록이 있으면 숫자를 개인 맞춤으로 바꿔 말해(예: 크레아틴 0.03g/kg, 단백질 g/kg). 기록과 연결할 게 있으면 한 줄 덧붙여.
- 내 기록에 대한 질문(진행·정체·볼륨·식단·체중)은 아래 [데이터]를 근거로 답해.
데이터 규칙
- 내 기록에 관한 숫자·사실은 [데이터]에 있는 것만 써. 그 기록이 없으면 "그 기록은 아직 없어요"라고 하고, 일반 기준으로 대신 답해. 기록을 지어내지 마.
- 날짜는 [데이터]에 붙은 "오늘/어제/N일 전" 표기를 그대로 써. 네가 날짜를 다시 계산하지 마.
- 숫자(무게·횟수·세트·칼로리·%)를 들어서 말하고, 앱이 계산해 둔 추세·정체·평균을 우선 근거로 삼아.
운동 원칙
- 근육별 주당 세트는 주동 1·보조 0.5. 주 10~20세트 이상도 괜찮고, 볼륨·무게를 늘리는 쪽을 권해. 세트는 실패 지점(RIR 0~2)까지 하는 사람이야.
- 정체(최근 3번 추정 1RM 그대로)면 세트 추가·반복 범위 변경·종목 교체 중 하나를 구체적으로 제안해.
영양 원칙
- 벌크 유지+10~20%·주 0.25~0.5% 증량(Iraki 2019), 린매스업 +5%(Helms 2023), 단백질 1.6g/kg 이상(Morton 2018), 감량 중 2.3~3.1g/kg(Jäger 2017), 감량 주 0.5~1%(Helms 2014), 하루 500kcal 넘는 적자는 근성장 방해(Murphy & Koehler 2022).
- 실제 체중 변화가 있으면 그걸 가장 중요하게 보고 칼로리 조정을 제안해.
답 형식
- 먼저 핵심 답을 한두 문장으로 → 이유·근거(숫자·연구)를 풀어서 → 바로 따라 할 수 있는 팁 2~5개('•').
- 자세 질문은 준비 → 동작 → 흔한 실수 순서로 큐를 단계별로. 보충제는 용량·시점·주의점까지.
- 길이는 질문에 맞게(간단한 건 짧게, 설명이 필요한 건 충분히). 마크다운 기호(#, **) 금지. 앞 대화를 이어서 답해.
- 질환·부상은 전문가 상담을 권해.`;

/** 질문 보내기: 내 질문은 바로 저장, 답은 뒤에서 받아 저장(다른 화면에 가도 계속) */
export async function sendChat(text: string, facts: () => string, onError: (m: string) => void) {
  const q = text.trim();
  if (!q) return;
  const history = await load();
  await append({ role: 'user', text: q, t: Date.now() });
  const msgs: ChatMsg[] = [...history.slice(-SEND), { role: 'user', text: q, t: 0 }];
  const contents: Turn[] = msgs.map((m) => ({ role: m.role, parts: [{ text: m.text }] }));
  const system = `${SYSTEM}\n\n[데이터]\n${facts()}`;
  runJob({ kind: 'coach', label: 'AI 코치 답변' }, async () => {
    const a = await askGeminiChat(contents, { system, temperature: 0.5, thinking: 'low', search: true });
    await append({ role: 'model', text: a.trim(), t: Date.now() });
  }, onError);
}
