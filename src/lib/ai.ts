import { db } from '../db';

/** AI 중계 서버 연결 정보 (이 기기에만 저장, 백업 파일에는 빠짐) */
export interface AiConfig { url: string; pass: string }
export const AI_KEY = 'ai';

export async function getAiConfig(): Promise<AiConfig | null> {
  const row = await db.kv.get(AI_KEY);
  const v = row?.value as AiConfig | undefined;
  return v?.url && v?.pass ? v : null;
}
export async function saveAiConfig(c: AiConfig | null) {
  if (!c) await db.kv.delete(AI_KEY);
  else await db.kv.put({ key: AI_KEY, value: { url: c.url.trim().replace(/\/+$/, ''), pass: c.pass } });
}

/** 연결이 도중에 끊긴 것(서버가 답한 오류나 잘못된 답과 구분). 앱을 나갔다 온 경우에만 자동으로 다시 한다 */
export class CutError extends Error {}

export type Part = { text: string } | { inlineData: { mimeType: string; data: string } };
export type Turn = { role: 'user' | 'model'; parts: Part[] };
type Opts = { system?: string; schema?: object; temperature?: number; thinking?: 'minimal' | 'low' | 'medium'; search?: boolean; /** 답이 오는 대로 지금까지의 글 전체를 받는다 */ onText?: (soFar: string) => void; /** 필요 없어진 요청을 끊을 때 */ signal?: AbortSignal };

/** Gemini 호출 (중계 서버 경유). json이면 JSON 응답을 파싱해서 돌려준다 */
export async function askGemini(parts: Part[], opts: Opts = {}): Promise<string> {
  return askGeminiChat([{ role: 'user', parts }], opts);
}

/** 여러 턴 대화(앞 대화 포함)로 Gemini 호출 */
export async function askGeminiChat(contents: Turn[], opts: Opts = {}): Promise<string> {
  const cfg = await getAiConfig();
  if (!cfg) throw new Error('프로필 → AI 연결에서 서버 주소와 암호를 먼저 넣어 주세요');
  // 검색 + 정해진 JSON 형식은 같이 못 쓰는 모델이 있어서(그러면 서버가 검색을 빼 버림),
  // 검색할 땐 형식을 지시문으로 알려 주고 답에서 JSON만 꺼낸다 → 어떤 모델이든 검색이 된다
  const jsonByPrompt = !!(opts.search && opts.schema);
  const system = jsonByPrompt
    ? `${opts.system ?? ''}\n\n출력: 필요하면 먼저 검색한 뒤, 마지막 답은 아래 JSON 스키마에 맞는 JSON 하나만 출력해(설명·코드블록 없이).\n${JSON.stringify(opts.schema)}`
    : opts.system;
  let r: Response;
  // 답이 영영 안 오면 '분석 중'에 갇히므로 2분에서 끊는다(서버가 모델을 차례로 시도해도 길어야 90초쯤)
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  if (opts.signal?.aborted) ctrl.abort(); else opts.signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
  try {
    r = await fetch(cfg.url, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'X-App-Pass': cfg.pass },
      body: JSON.stringify({
        contents,
        thinking: opts.thinking,
        search: opts.search || undefined,
        stream: opts.onText ? true : undefined,
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        generationConfig: {
          temperature: opts.temperature ?? 0.4,
          ...(opts.schema && !jsonByPrompt ? { responseMimeType: 'application/json', responseSchema: opts.schema } : {}),
        },
      }),
    });
  } catch {
    clearTimeout(timer);
    throw new CutError(ctrl.signal.aborted ? 'AI 답이 너무 오래 걸려서 멈췄어요. 다시 해 주세요' : 'AI 서버에 연결하지 못했어요. 인터넷 연결이나 서버 주소를 확인해 주세요');
  }
  // 서버가 조금씩 보내 주면 오는 대로 읽는다(예전 서버는 한 번에 보내므로 아래로 간다)
  if (opts.onText && r.ok && r.body && r.headers.get('Content-Type')?.includes('text/event-stream')) {
    try { return await readStream(r.body, opts.onText); } finally { clearTimeout(timer); }
  }
  let cut = false;
  const data = await r.json().catch((e) => { cut = !(e instanceof SyntaxError); return {}; });
  clearTimeout(timer);
  if (cut && r.ok) throw new CutError('AI 답을 받다가 연결이 끊겼어요. 다시 해 주세요');
  if (!r.ok) throw new Error(data?.error?.message ?? data?.error ?? `AI 서버 오류 (${r.status})`);
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('');
  if (!text) throw new Error('AI가 답을 주지 않았어요. 잠시 후 다시 해 주세요');
  // JSON으로 받는 요청(식단 분석 등)엔 출처를 붙이지 않는다
  if (jsonByPrompt) {
    const a = text.indexOf('{'), b = text.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('AI 답을 읽지 못했어요. 다시 해 주세요');
    return text.slice(a, b + 1);
  }
  if (!opts.search) return text;
  // 검색해서 답했으면 참고한 사이트 이름을 끝에 붙인다(최대 3곳)
  const chunks: { web?: { title?: string } }[] = data?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const sites = [...new Set(chunks.map((c) => c.web?.title).filter((t): t is string => !!t))].slice(0, 3);
  return sites.length ? `${text.trim()}\n\n참고: ${sites.join(' · ')}` : text;
}

/** Gemini가 조금씩 보내는 답(SSE)을 모은다. 도중에 끊기면 받은 데까지 쓰고 끊겼다고 적는다 */
export async function readStream(body: ReadableStream<Uint8Array>, onText: (soFar: string) => void): Promise<string> {
  const reader = body.getReader(), dec = new TextDecoder();
  let buf = '', text = '', ended = false;
  const line = (l: string) => {
    if (!l.startsWith('data:')) return;
    let j;
    try { j = JSON.parse(l.slice(5)); } catch { return; }
    const c = j?.candidates?.[0];
    const add = (c?.content?.parts ?? []).map((p: { text?: string; thought?: boolean }) => (p.thought ? '' : p.text ?? '')).join('');
    if (c?.finishReason) ended = true;
    if (add) { text += add; onText(text); }
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buf += done ? dec.decode() : dec.decode(value, { stream: true });
      const lines = buf.split(/\r?\n/);
      buf = done ? '' : lines.pop()!;
      lines.forEach(line);
      if (done) break;
    }
  } catch { ended = false; }
  if (!text) throw new Error('AI가 답을 주지 않았어요. 잠시 후 다시 해 주세요');
  return ended ? text : `${text}\n\n(답이 중간에 끊겼어요. 다시 물어봐 주세요)`;
}

/** 사진을 긴 변 maxPx로 줄여 JPEG base64로 (전송량·요금 절약) */
export async function imageToBase64(file: Blob, maxPx = 1024, quality = 0.82): Promise<{ data: string; mimeType: string; dataUrl: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const k = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL('image/jpeg', quality);
    return { data: dataUrl.split(',')[1], mimeType: 'image/jpeg', dataUrl };
  } finally {
    URL.revokeObjectURL(url);
  }
}
