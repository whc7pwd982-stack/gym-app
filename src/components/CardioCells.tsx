import { useEffect, useRef, useState } from 'react';
import { patchSettings, useSettings } from '../db';
import { fromInput, fromPace, paceOfSpeed, parsePace, toInput, type CardioField, type CardioSet } from '../lib/cardio';
import { NumCell, toast } from './ui';

/** 칸 제목. 러닝머신 속도는 눌러서 km/h ⇄ 페이스로 바꾼다 */
export function CardioHead({ f }: { f: CardioField }) {
  const pace = !!useSettings().treadmillPace;
  if (f.k !== 'speed') return <span className="set-h">{f.label}</span>;
  return <button className="set-h unit-toggle" onClick={() => patchSettings((s) => ({ treadmillPace: !s.treadmillPace }))} aria-label="속도를 km/h와 페이스 중에 바꾸기">{pace ? '페이스' : 'km/h'} ⇄</button>;
}

export function CardioCell({ f, x, sug, onChange }: { f: CardioField; x: Partial<CardioSet>; sug?: Partial<CardioSet>; onChange: (p: Partial<CardioSet>) => void }) {
  const pace = !!useSettings().treadmillPace;
  if (f.k === 'speed' && pace) return <PaceCell speed={x.speed ?? null} placeholder={sug?.speed ? paceOfSpeed(sug.speed) : '–'} onChange={(speed) => onChange({ speed })} />;
  return <NumCell label={f.label} decimal={f.decimal} value={toInput(f, x)} placeholder={String((sug && toInput(f, sug)) ?? '–')} onChange={(v) => onChange(fromInput(f, v))} />;
}

/** 페이스 입력. 아이폰 숫자판에는 콜론이 없어서 530이라고 치면 5'30"가 된다 */
function PaceCell({ speed, placeholder, onChange }: { speed: number | null; placeholder: string; onChange: (speed: number | null) => void }) {
  const shown = speed ? paceOfSpeed(speed) : '';
  const [text, setText] = useState<string | null>(null); // null = 치는 중 아님
  const before = useRef<number | null>(null); // 칸을 누르기 전 속도
  // 밖에서 값이 바뀌면(지난번 그대로 등) 치던 글자를 버린다
  useEffect(() => { setText((t) => (t != null && fromPace(parsePace(t)) !== speed ? null : t)); }, [speed]);
  return (
    <input className={`cell ${text ?? shown ? 'filled' : ''}`} inputMode="numeric" aria-label="페이스" placeholder={placeholder} value={text ?? shown} onFocus={() => { before.current = speed; }}
      onChange={(e) => {
        const old = text ?? shown;
        let d = e.target.value.replace(/\D/g, '');
        // 끝의 " 기호를 지우면 숫자 하나를 지운 것으로 본다
        if (old.endsWith('"') && e.target.value === old.slice(0, -1)) d = d.slice(0, -1);
        d = d.slice(0, 4);
        const t = d.length > 2 ? `${Number(d.slice(0, -2))}'${d.slice(-2)}"` : d;
        setText(t);
        onChange(fromPace(parsePace(t)));
      }}
      onBlur={() => {
        // 없는 페이스를 적었으면 지우지 말고 원래 값으로 되돌린다
        if (text && parsePace(text) == null) { onChange(before.current); toast('페이스를 다시 적어 주세요. 5분 30초면 530이에요', 2500); }
        setText(null);
      }} />
  );
}
