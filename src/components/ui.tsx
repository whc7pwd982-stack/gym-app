import { Minus, Plus, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MUSCLES } from '../data/muscles';
import type { Exercise, MuscleCode } from '../types';

/** 열린 시트 개수. 마지막 시트가 닫힐 때만 페이지 스크롤 잠금을 푼다 (겹쳐 열고 닫는 순서가 꼬여도 안전) */
let openSheets = 0;

export function Sheet({ title, onClose, children, footer, full, right, viewport }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; full?: boolean; right?: ReactNode; /** 키보드가 열렸을 때 보이는 영역 */ viewport?: { top: number; height: number } | null }) {
  useEffect(() => {
    // 키패드가 떠 있으면 먼저 내린다 (내려가는 도중에 시트 높이를 잘못 재는 iOS 문제 방지)
    (document.activeElement as HTMLElement | null)?.blur?.();
    openSheets++;
    document.body.style.overflow = 'hidden';
    return () => {
      openSheets = Math.max(0, openSheets - 1);
      if (openSheets === 0) document.body.style.overflow = '';
    };
  }, []);
  // 화면 맨 바깥(body)에 그려서, 다른 시트의 스크롤 영역 안에 갇혀 잘리지 않게 한다
  return createPortal(
    <div className={`sheet-backdrop${viewport ? ' kb' : ''}`} style={viewport ? { top: viewport.top, height: viewport.height, bottom: 'auto' } : undefined} onClick={onClose}>
      <div className={`sheet ${full ? 'full' : ''}`} onClick={(e) => e.stopPropagation()} role="dialog">
        <div className="grabber" />
        <div className="sheet-head">
          <div className="sheet-title grow ellipsis">{title}</div>
          {right}
          <button className="icon-btn" onClick={onClose} aria-label="닫기"><X size={22} /></button>
        </div>
        <div className={`sheet-body ${footer ? '' : 'no-foot'}`}>{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function MuscleChips({ e, compact }: { e: Exercise; compact?: boolean }) {
  const p = Object.keys(e.primary) as MuscleCode[];
  const s = Object.keys(e.secondary) as MuscleCode[];
  return (
    <span className="chips">
      {p.map((m) => <span key={m} className="chip p">{MUSCLES[m].ko}</span>)}
      {!compact && s.map((m) => <span key={m} className="chip">{MUSCLES[m].ko}</span>)}
    </span>
  );
}

/** 근육이 늘어난(스트레칭된) 자세에서 힘을 받는 종목 표시 */
export function StretchBadge({ e }: { e: Exercise }) {
  if (e.stretch === 'S★') return <span className="badge success" title="근육이 늘어난 자세에서 힘을 받는 종목 · 근비대 연구로 확인">스트레칭 자극 ★</span>;
  if (e.stretch === 'S') return <span className="badge" title="근육이 늘어난 자세에서 힘을 받는 종목(구조상 추정)">스트레칭 자극</span>;
  return null;
}

export function Stepper({ value, onChange, step = 1, min = 0, max = 999, suffix }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string }) {
  return (
    <span className="stepper">
      <button onClick={() => onChange(Math.max(min, +(value - step).toFixed(2)))} aria-label="감소"><Minus size={16} /></button>
      <span className="stepper-val">{value}{suffix && <span className="muted tiny">{suffix}</span>}</span>
      <button onClick={() => onChange(Math.min(max, +(value + step).toFixed(2)))} aria-label="증가"><Plus size={16} /></button>
    </span>
  );
}

export function Empty({ icon, title, sub, children }: { icon?: ReactNode; title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <span className="icon-tile gray">{icon}</span>}
      <div className="empty-title">{title}</div>
      {sub && <div className="empty-sub">{sub}</div>}
      {children && <div className="mt">{children}</div>}
    </div>
  );
}

interface ToastMsg { text: string; ms: number; action?: { label: string; run: () => void } }
let toastSetter: ((t: ToastMsg | null, act?: boolean) => void) | null = null;
export function toast(text: string, ms = 1800, action?: ToastMsg['action']) { toastSetter?.({ text, ms, action }, !!action); }
/** 되돌리기 알림을 치운다(그 기록을 고치기 시작했을 때) */
export const dropUndo = () => { undoGen++; toastSetter?.(null, true); };
let undoGen = 0;
/** 되돌리기를 치운 횟수. 기록하는 사이에 치워졌으면 그 되돌리기는 띄우지 않는다 */
export const undoTurn = () => undoGen;
export function ToastHost() {
  // 되돌리기가 있는 알림은 자리를 따로 둔다: AI 분석 완료 같은 알림이 와도 밀려나지 않게
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  const [act, setAct] = useState<ToastMsg | null>(null);
  useEffect(() => { toastSetter = (t, isAct) => (isAct ? setAct : setMsg)(t); return () => { toastSetter = null; }; }, []);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), msg.ms); return () => clearTimeout(t); }, [msg]);
  useEffect(() => { if (!act) return; const t = setTimeout(() => setAct(null), act.ms); return () => clearTimeout(t); }, [act]);
  return <>
    {msg && <div className={`toast ${act ? 'above' : ''}`}>{msg.text}</div>}
    {act && <div className="toast">{act.text}<button className="toast-act" onClick={() => { act.action?.run(); setAct(null); }}>{act.action?.label}</button></div>}
  </>;
}

/** 숫자 입력칸. 입력 중인 "62." 같은 값을 잃지 않도록 문자열로 들고 있다 */
export function NumCell({ value, placeholder, onChange, label, decimal = true }: { value: number | null; placeholder?: string; onChange: (v: number | null) => void; label: string; decimal?: boolean }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => {
    if (value == null ? text !== '' : Number(text) !== value) setText(value == null ? '' : String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input className={`cell ${text ? 'filled' : ''}`} inputMode={decimal ? 'decimal' : 'numeric'} aria-label={label} placeholder={placeholder} value={text}
      // 누르면 전체 선택 → 지우지 않고 바로 새 숫자를 친다
      onFocus={(e) => { const el = e.currentTarget; requestAnimationFrame(() => { if (document.activeElement === el) el.setSelectionRange(0, el.value.length); }); }}
      onChange={(e) => {
        const t = e.target.value.replace(',', '.');
        if (!/^\d*\.?\d*$/.test(t)) return;
        setText(t);
        onChange(t === '' || t === '.' ? null : Number(t));
      }} />
  );
}

export const fmtDate = (t: number, opt: Intl.DateTimeFormatOptions = { month: 'long', day: 'numeric', weekday: 'short' }) => new Date(t).toLocaleDateString('ko-KR', opt);
export const fmtKg = (n: number) => (Math.round(n * 10) / 10).toLocaleString('ko-KR');
