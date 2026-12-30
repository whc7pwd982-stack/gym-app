/**
 * nextrep AI 중계 서버 (Cloudflare Worker)
 * - 앱 → 이 서버 → Gemini. Gemini 키는 이 서버에만 있고 앱·GitHub에는 없다.
 * - 아무나 못 쓰게 앱에서 보낸 암호(X-App-Pass)가 APP_PASS와 같을 때만 통과.
 *
 * Cloudflare 대시보드 → 이 Worker → Settings → Variables and Secrets 에 넣을 것:
 *   GEMINI_KEY   (Secret) : Google AI Studio에서 받은 키
 *   APP_PASS     (Secret) : 앱에 넣을 암호 (나와 친구만 아는 값)
 *   GEMINI_MODEL (선택)   : 특정 모델로 고정하고 싶을 때만 (예: gemini-3.6-flash)
 */
// 무료 키로 실제로 잘 답하는 모델만: 3.5 Flash-Lite → 3.1 Flash-Lite → 2.5 Flash
// (3.5·3.7·3.8 Flash는 무료 한도 초과, 3.6 Flash는 자주 붐빔)
// 맨 뒤 latest는 Google이 항상 그때의 최신 Flash-Lite로 연결 → 앞 모델들이 종료돼도 계속 동작
// (2.5 Flash는 2026-12 기준 신규 사용자에게 종료돼 뺌)
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'];
// 무료 키의 Google 검색은 Gemini 2.x에서만 된다(3.x는 0회). 검색 요청은 이 모델들로 먼저 보내고,
// 안 되면(종료 404·한도 429) 위 3.x 모델로 검색 없이 답한다
// 2026-12 확인: 이 키에선 2.x가 전부 종료(404) → 지금은 비워 둠(검색 없이 답함). 검색 되는 모델이 생기면 여기에 넣기
const SEARCH_MODELS = [];
const ORIGINS = ['https://whc7pwd982-stack.github.io', 'http://localhost:5173'];

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-App-Pass',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });

    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return json({ ok: true, hint: 'nextrep AI 서버가 켜져 있어요' });
    if (!env.GEMINI_KEY || !env.APP_PASS) return json({ error: '서버에 GEMINI_KEY 또는 APP_PASS가 설정되지 않았어요' }, 500);
    if (req.headers.get('X-App-Pass') !== env.APP_PASS) return json({ error: '암호가 맞지 않아요' }, 401);

    let body;
    try { body = await req.json(); } catch { return json({ error: '요청 형식이 잘못됐어요' }, 400); }
    const payload = JSON.stringify({ contents: body.contents, generationConfig: body.generationConfig, systemInstruction: body.systemInstruction });
    if (payload.length > 8_000_000) return json({ error: '사진이 너무 커요' }, 413);

    // 모델이 없거나(404)·붐비거나(503)·한도(429)·오류(500)·너무 오래 걸리면(12초) 다음 모델로.
    // 한도 초과·붐빈 모델은 잠시 맨 뒤로 미룬다. 답하기 전 "생각"은 최소로(속도).
    const models = env.GEMINI_MODEL ? [env.GEMINI_MODEL, ...MODELS.filter((m) => m !== env.GEMINI_MODEL)] : MODELS;
    const cool = (globalThis.__cool ??= new Map());
    const now = Date.now();
    const order = [...models.filter((m) => !(cool.get(m) > now)), ...models.filter((m) => cool.get(m) > now)];
    const RETRY = new Set([404, 429, 500, 503, 504]);
    // 검색 요청: 2.x 모델에 검색을 붙여 먼저 → 실패하면 3.x로 검색 없이. 종료된 모델(404)은 기억해 두고 건너뜀
    const gone = (globalThis.__gone ??= new Set());
    const tools = [{ google_search: {} }];
    const searchFirst = body.search ? SEARCH_MODELS.filter((m) => !gone.has(m) && !(cool.get(m) > now)).map((m) => [m, true]) : [];
    const plan = [...searchFirst, ...order.map((m) => [m, false])];
    // stream: 답을 다 기다리지 않고 Gemini가 쓰는 대로 앱에 흘려보낸다(코치 대화)
    const stream = !!body.stream;
    const call = async (m, gc, timeout, useTools) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeout);
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_KEY },
          body: JSON.stringify({ contents: body.contents, generationConfig: gc, systemInstruction: body.systemInstruction, tools: useTools ?? undefined }),
          signal: ctrl.signal,
        });
        if (stream && r.status === 200) return { status: 200, text: '', body: r.body };
        return { status: r.status, text: await r.text() };
      } catch {
        return { status: 504, text: 'timeout' };
      } finally {
        clearTimeout(timer);
      }
    };
    let last = null, dayLimit = false;
    for (const [i, [m, withSearch]] of plan.entries()) {
      const useTools = withSearch ? tools : null;
      const t0 = Date.now();
      // 생각 수준: 앱이 요청한 값(코치 질문은 low), 없으면 minimal(빠르게)
      const lv = ['minimal', 'low', 'medium'].includes(body.thinking) ? body.thinking : 'minimal';
      const thinking = m.startsWith('gemini-2') ? { thinkingBudget: { minimal: 0, low: 1024, medium: 4096 }[lv] } : { thinkingLevel: lv };
      const timeout = i === plan.length - 1 ? 40000 : lv === 'minimal' ? 12000 : 25000;
      let res = await call(m, { ...(body.generationConfig ?? {}), thinkingConfig: thinking }, timeout, useTools);
      // 이 모델이 생각 설정을 모르면 설정 없이 한 번 더
      if (res.status === 400 && /thinking/i.test(res.text)) res = await call(m, body.generationConfig, timeout, useTools);
      if (res.status === 404) gone.add(m);
      // 검색 모델이 실패하면(어떤 이유든) 다음으로 — 마지막엔 3.x가 검색 없이 답한다
      if (withSearch && res.status !== 200) {
        if (res.status === 429) cool.set(m, Date.now() + 30 * 60 * 1000);
        console.log(JSON.stringify({ model: m, search: true, status: res.status, ms: Date.now() - t0, err: res.text.slice(0, 160) }));
        continue;
      }
      // 로그(키·암호·내용은 남기지 않음): 모델, 상태, 걸린 시간, 오류 메시지 앞부분
      // 한도 종류(하루/분당) — 429 응답의 quotaId에 들어 있다
      let quota;
      if (res.status === 429) { try { const e = JSON.parse(res.text).error; quota = [(e.details ?? []).flatMap((d) => d.violations ?? []).map((v) => `${v.quotaId}=${v.quotaValue}`).join(','), String(e.message).replace(/^You exceeded[^.]*\.[^.]*\.?\s*For more information[^.]*\.?/, '').slice(0, 400)].join(' | '); } catch { /* 무시 */ } }
      let use;
      try { const u = JSON.parse(res.text).usageMetadata; use = u && { in: u.promptTokenCount, out: u.candidatesTokenCount, think: u.thoughtsTokenCount ?? 0 }; } catch { /* 무시 */ }
      console.log(JSON.stringify({ model: m, search: withSearch, status: res.status, ms: Date.now() - t0, use, quota, err: res.status === 200 ? undefined : res.text.slice(0, 200) }));
      // 한도 초과는 10분, 붐빔·시간 초과는 2분 동안 뒤로 미룬다 → 다음 요청은 바로 되는 모델부터
      if (res.status === 429) { cool.set(m, Date.now() + 10 * 60 * 1000); if (/PerDay|per day|_daily/i.test(quota ?? '')) dayLimit = true; }
      else if (res.status === 503 || res.status === 504) cool.set(m, Date.now() + 2 * 60 * 1000);
      // 지역 제한(홍콩 등에서 실행됐을 때)은 알아볼 수 있는 한국어로
      if (res.status === 400 && /location is not supported/i.test(res.text)) return json({ error: 'Gemini가 지금 서버 위치에서 막혔어요. 잠시 후 다시 해 주세요' }, 400);
      if (res.body) return new Response(res.body, { headers: { ...cors, 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Model': m } });
      if (res.status === 200 || !RETRY.has(res.status)) return new Response(res.text, { status: res.status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'X-Model': m } });
      last = res;
    }
    if (last && last.status !== 404) {
      const busy = last.status === 503 || last.status === 500 || last.status === 504;
      return json({ error: busy ? 'Gemini가 지금 붐벼요. 잠시 후 다시 해 주세요' : last.status === 429 ? (dayLimit ? '오늘 Gemini 무료 사용량을 다 썼어요. 한국 시간 오후 5시쯤 다시 풀려요' : 'Gemini 무료 사용량이 찼어요. 1분 뒤에도 안 되면 오늘 사용량을 다 쓴 거라 한국 시간 오후 5시쯤 풀려요') : 'Gemini 오류' }, last.status);
    }
    return json({ error: '쓸 수 있는 Gemini 모델을 못 찾았어요. GEMINI_MODEL 값을 넣어 주세요' }, 502);
  },
};
