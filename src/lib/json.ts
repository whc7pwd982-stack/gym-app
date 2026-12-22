/** AI가 가끔 ```json 으로 감싸서 답하므로 { … } 부분만 꺼내서 읽는다 */
export function parseJson(t: string) {
  try { return JSON.parse(t); } catch { /* 아래에서 다시 */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  try { if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1)); } catch { /* 아래 안내로 */ }
  throw new Error('AI 답을 읽지 못했어요. 다시 해 주세요');
}
