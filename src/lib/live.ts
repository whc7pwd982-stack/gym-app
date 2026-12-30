import { useSyncExternalStore } from 'react';
import { tidy } from './coachPrompt';

/**
 * 지금 써지고 있는 코치 답. 서버에서 오는 글을 모아 두고 글자가 차례로 나타나게 조금씩 보여준다.
 * 답 자체는 다 받는 즉시 DB에 저장되므로, 도중에 화면을 나가거나 앱을 닫아도 잃지 않는다.
 */
interface Live { t: number; shown: string }
let live: Live | null = null;
let target = '', done = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const TICK = 16;

/** 아직 덜 온 글에서 곧 지워질 기호(**, 괄호 날짜, 줄 앞 #·*)가 잠깐 보였다 사라지지 않게 뺀다 */
export function tidyPart(raw: string) {
  return tidy(raw.replace(/\([^)\n]{0,12}$/, '').replace(/(^|\n)[ \t]*[#*-]+[ \t]*$/, '$1').replace(/\*+$/, '')).replace(/\*\*/g, '');
}

function tick() {
  timer = undefined;
  if (!live) return;
  const left = target.length - live.shown.length;
  if (left <= 0 && target.startsWith(live.shown)) {
    if (done) { live = null; emit(); }
    return; // 다음 글이 오면 push가 다시 깨운다
  }
  // 1초에 60자쯤. 많이 밀려 있으면 조금 빠르게
  // 앱을 내려 두면 타이머가 1초에 한 번만 돌아서, 안 보일 땐 바로 다 채운다
  const n = document.hidden ? target.length : left > 300 ? 3 : left > 120 ? 2 : 1;
  let end = Math.min(target.length, live.shown.length + n);
  const c = target.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end++; // 이모지를 반으로 자르지 않게
  live = { ...live, shown: target.slice(0, end) };
  emit();
  wake(end >= target.length && done ? 200 : TICK); // 저장된 답이 화면에 온 뒤에 바꿔치기
}
function wake(ms = TICK) { timer ??= setTimeout(tick, ms); }

/** 지금까지 받은 글 전체를 넘긴다 */
export function pushLive(t: number, raw: string) {
  const text = tidyPart(raw);
  if (!text) return;
  if (live?.t !== t) { live = { t, shown: '' }; done = false; }
  target = text;
  wake();
}
/** 다 받아서 저장까지 끝났을 때. 남은 글자를 마저 보여주고 끝낸다 */
export function finishLive(t: number, text: string) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { stopLive(); return; }
  if (live?.t !== t) live = { t, shown: '' };
  target = text; done = true;
  emit(); wake();
}
export function stopLive() {
  clearTimeout(timer); timer = undefined;
  live = null; target = ''; done = false;
  emit();
}

const onLive = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** 써지고 있는 답의 번호(메시지의 t). 없으면 null */
export const useLiveT = () => useSyncExternalStore(onLive, () => live?.t ?? null);
export const useLiveText = () => useSyncExternalStore(onLive, () => live?.shown ?? '');
