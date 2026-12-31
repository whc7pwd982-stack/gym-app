import { useEffect, useRef, useState, type RefObject } from 'react';

const TOUCH = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

/**
 * 채팅 입력창에서 키보드가 열렸을 때(아이폰) 화면을 '보이는 영역'에 맞추기 위한 위치·높이. 닫혀 있으면 null.
 * 키보드가 떠 있는 동안 뒤 페이지를 통째로 고정해서, 아이폰이 화면을 끌어올려 내용이 위로 사라지거나 떨리지 않게 한다.
 * on: 입력창이 화면에 있는지. onClose(y): 닫힌 뒤 페이지 위치 맞추기(없으면 원래 자리로)
 */
export function useKeyboardView(ta: RefObject<HTMLTextAreaElement | null>, on = true, onClose?: (y: number) => void) {
  const [kb, setKb] = useState<{ top: number; height: number } | null>(null);
  const closed = useRef(onClose);
  useEffect(() => { closed.current = onClose; });
  useEffect(() => {
    const vv = window.visualViewport;
    const el = ta.current;
    if (!on || !vv || !el || !TOUCH) return;
    // 입력창을 누르는 순간부터 키보드 모드. 높이는 키보드가 올라오는 만큼 줄어든다
    const sync = () => setKb(document.activeElement === el ? { top: vv.offsetTop, height: vv.height } : null);
    const b = document.body.style;
    let y = 0, locked = false;
    const lock = () => { if (locked) return; locked = true; y = window.scrollY; Object.assign(b, { position: 'fixed', top: `-${y}px`, left: '0', right: '0' }); };
    const unlock = () => {
      if (!locked) return;
      locked = false;
      Object.assign(b, { position: '', top: '', left: '', right: '' });
      if (closed.current) closed.current(y); else window.scrollTo(0, y);
    };
    const onFocus = () => { lock(); sync(); };
    const onBlur = () => { setKb(null); unlock(); };
    // 탭할 때 기본 동작(스크롤하며 포커스) 대신 스크롤 없이 포커스
    const onTouchEnd = (e: TouchEvent) => { if (document.activeElement !== el) { e.preventDefault(); el.focus({ preventScroll: true }); } };
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    el.addEventListener('focus', onFocus);
    el.addEventListener('blur', onBlur);
    el.addEventListener('touchend', onTouchEnd, { passive: false });
    return () => { setKb(null); unlock(); vv.removeEventListener('resize', sync); vv.removeEventListener('scroll', sync); el.removeEventListener('focus', onFocus); el.removeEventListener('blur', onBlur); el.removeEventListener('touchend', onTouchEnd); };
  }, [ta, on]);
  return kb;
}
