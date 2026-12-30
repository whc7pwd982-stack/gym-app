import { useLiveQuery } from 'dexie-react-hooks';
import { db, getSettings } from '../db';
import { askGeminiChat, type Turn } from './ai';
import { coachSystem, tidy } from './coachPrompt';
import { runJob } from './jobs';
import { finishLive, pushLive, stopLive } from './live';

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

/** 질문 보내기: 내 질문은 바로 저장, 답은 뒤에서 받아 저장(다른 화면에 가도 계속) */
export async function sendChat(text: string, facts: () => string, onError: (m: string) => void) {
  const q = text.trim();
  if (!q) return;
  const history = await load();
  await append({ role: 'user', text: q, t: Date.now() });
  const msgs: ChatMsg[] = [...history.slice(-SEND), { role: 'user', text: q, t: 0 }];
  const contents: Turn[] = msgs.map((m) => ({ role: m.role, parts: [{ text: m.text }] }));
  const system = coachSystem((await getSettings()).coachTone, facts());
  runJob({ kind: 'coach', label: 'AI 코치 답변' }, async () => {
    const t = Date.now();
    try {
      const a = tidy(await askGeminiChat(contents, { system, temperature: 0.7, thinking: 'low', onText: (x) => pushLive(t, x) }));
      await append({ role: 'model', text: a, t });
      finishLive(t, a);
    } catch (e) { stopLive(); throw e; }
  }, onError);
}
