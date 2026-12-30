import { useEffect, useRef, useState } from 'react';
import { dateKey, dayStartOf } from './session';

/** 오늘 0시. 앱을 켜 둔 채 날이 바뀌거나 다음 날 다시 열면 새 날짜로 바뀐다 */
export function useToday(): number {
  const [t, setT] = useState(() => dayStartOf(Date.now()));
  useEffect(() => {
    const check = () => setT(dayStartOf(Date.now()));
    const id = setInterval(check, 60000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check); };
  }, []);
  return t;
}

/** 고른 날짜. '오늘'을 보고 있었으면 날이 바뀔 때 새 오늘로 따라간다(지난 날짜를 골라 둔 건 그대로) */
export function useSelectedDay(initial?: number): [number, (t: number) => void, number] {
  const today = useToday();
  const [day, setDay] = useState(initial ?? today);
  const was = useRef(today);
  useEffect(() => {
    const old = was.current;
    was.current = today;
    if (old !== today) setDay((d) => (dateKey(d) === dateKey(old) ? today : d));
  }, [today]);
  return [day, setDay, today];
}
