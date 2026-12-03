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
const MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'];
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

    // 모델이 없거나(404) 붐비거나(503 "high demand")·한도(429)·일시 오류(500)면 다음 모델로 넘어간다.
    // 한 바퀴 다 실패하면 잠깐 쉬고 한 번 더 시도.
    const models = env.GEMINI_MODEL ? [env.GEMINI_MODEL, ...MODELS.filter((m) => m !== env.GEMINI_MODEL)] : MODELS;
    const RETRY = new Set([404, 429, 500, 503]);
    let last = null;
    for (let round = 0; round < 2; round++) {
      if (round) await new Promise((ok) => setTimeout(ok, 1500));
      for (const m of models) {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_KEY },
          body: payload,
        });
        if (r.ok || !RETRY.has(r.status)) return new Response(await r.text(), { status: r.status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
        last = { status: r.status, text: await r.text() };
      }
    }
    if (last && last.status !== 404) {
      const busy = last.status === 503 || last.status === 500;
      return json({ error: busy ? 'Gemini가 지금 붐벼요. 잠시 후 다시 해 주세요' : last.status === 429 ? 'Gemini 사용 한도에 걸렸어요. 잠시 후(또는 내일) 다시 해 주세요' : 'Gemini 오류' }, last.status);
    }
    return json({ error: '쓸 수 있는 Gemini 모델을 못 찾았어요. GEMINI_MODEL 값을 넣어 주세요' }, 502);
  },
};
