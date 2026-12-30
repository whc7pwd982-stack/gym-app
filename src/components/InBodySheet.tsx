import { Camera, ChevronRight, Image as ImageIcon, Loader2, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { patchSettings } from '../db';
import { askGemini, imageToBase64 } from '../lib/ai';
import { checkInbody, daysSince, INBODY_FIELDS, inbodyBmr, readInbody, removeInbody, saveInbody, useInbody, type InBody } from '../lib/inbody';
import { PHASE_INFO } from '../lib/nutrition';
import { dateKey } from '../lib/session';
import { useDietPlan } from '../lib/targets';
import { InBodyTrend } from './InBodyTrend';
import { NumCell, Sheet, toast } from './ui';

const md = (d: string) => `${Number(d.slice(0, 4)) === new Date().getFullYear() ? '' : `${d.slice(0, 4)}. `}${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** 프로필 한 줄에 보일 요약 */
export function inbodySummary(all: InBody[]) {
  const r = all[all.length - 1];
  if (!r) return '사진으로 넣기';
  return [r.muscle != null && `근육 ${r.muscle}kg`, r.fatPct != null && `체지방 ${r.fatPct}%`].filter(Boolean).join(' · ') || md(r.date);
}

/** 인바디: 최근 결과 + 지난 기록. 추가·고치기는 InBodyForm */
export function InBodySheet({ onClose }: { onClose: () => void }) {
  const all = useInbody();
  const [form, setForm] = useState<InBody | 'new' | null>(null);
  const last = all[all.length - 1], prev = all[all.length - 2];
  const p = useDietPlan();
  const base = p.measured;
  if (form) return <InBodyForm init={form === 'new' ? null : form} onClose={() => setForm(null)} />;
  return (
    <Sheet title="인바디" onClose={onClose} footer={<button className="btn primary block" onClick={() => setForm('new')}><Plus size={17} />인바디 추가</button>}>
      {!last && <p className="small muted center" style={{ padding: '18px 0', lineHeight: 1.7 }}>결과지를 찍으면 AI가 값을 채워 줘요.<br />기초대사량은 목표 칼로리 계산에 써요.</p>}
      {last && (
        <section className="card">
          <div className="stat-label">{md(last.date)} 검사{prev ? ` · ${md(prev.date)}과 비교` : ''}</div>
          {INBODY_FIELDS.filter((f) => last[f.k] != null).map((f) => {
            const d = prev?.[f.k] != null ? r1(last[f.k]! - prev[f.k]!) : null;
            return <div className="kv" key={f.k}><span className="muted">{f.label}</span><span><b>{last[f.k]!.toLocaleString()}{f.unit}</b>{d != null && <span className="tiny muted"> {d === 0 ? '그대로' : `${d > 0 ? '+' : ''}${d}`}</span>}</span></div>;
          })}
        </section>
      )}
      {all.length > 1 && <><div className="section-label">변화</div><InBodyTrend all={all} /></>}
      {base && (
        <section className="card">
          <div className="stat-label">추천 목표 칼로리 · {PHASE_INFO[p.s.phase].ko}</div>
          <div className="inbody-kcal">{p.rec.kcal?.toLocaleString() ?? '–'}<small>kcal</small></div>
          <p className="tiny muted">{md(base.date)} 기초대사량 {base.kcal.toLocaleString()}kcal{base.printed ? '' : '(체지방으로 계산)'} × 활동량(주 {p.days}회 운동)으로 계산했어요.{daysSince(base.date) > 90 ? ' 잰 지 세 달이 넘어서, 다시 재면 더 정확해요.' : ''}</p>
          {p.custom.kcal != null && p.custom.kcal !== p.rec.kcal && (
            <div className="diet-hint">
              <span className="grow">지금은 직접 정한 {p.custom.kcal.toLocaleString()}kcal를 쓰고 있어요.</span>
              <button className="btn soft sm" onClick={async () => { await patchSettings({ dietTargets: {} }); toast('추천값으로 바꿨어요'); }}>추천값으로</button>
            </div>
          )}
        </section>
      )}
      {all.length > 0 && <>
        <div className="section-label">지난 기록 {all.length}개</div>
        <div className="list">
          {[...all].reverse().map((r) => (
            <button key={r.date} className="list-item" onClick={() => setForm(r)}>
              <span className="grow"><span className="list-title" style={{ display: 'block' }}>{md(r.date)}</span><span className="list-sub">{INBODY_FIELDS.filter((f) => f.k !== 'fatMass' && f.k !== 'bmr' && r[f.k] != null).map((f) => `${f.label} ${r[f.k]}${f.unit}`).join(' · ') || `기초대사량 ${r.bmr ?? '-'}kcal`}</span></span>
              <ChevronRight size={18} className="chev" />
            </button>
          ))}
        </div>
        {all.length === 1 && <p className="tiny muted" style={{ margin: '0 4px' }}>예전 결과지도 넣을 수 있어요. 검사 날짜만 그날로 맞추면 변화 그래프가 나와요.</p>}
      </>}
    </Sheet>
  );
}

function InBodyForm({ init, onClose }: { init: InBody | null; onClose: () => void }) {
  const [v, setV] = useState<InBody>(init ?? { date: dateKey(Date.now()), weight: null, muscle: null, fatMass: null, fatPct: null, bmr: null });
  const all = useInbody();
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState('');
  const cam = useRef<HTMLInputElement>(null), album = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const read = async (f: File | undefined) => {
    if (!f) return;
    setReading(true); setNote('');
    try {
      // 글씨가 작아서 식단 사진보다 크게 보낸다. 사진은 저장하지 않는다
      const { data, mimeType } = await imageToBase64(f, 1800, 0.85);
      const r = await readInbody({ data, mimeType }, askGemini);
      if (!alive.current) return;
      setV((o) => ({ ...r, date: r.date ?? o.date }));
      const miss = INBODY_FIELDS.filter((x) => r[x.k] == null).map((x) => x.label);
      setNote(`결과지와 숫자가 같은지 확인하고 저장해 주세요.${r.date ? '' : ' 검사 날짜는 못 읽었으니 직접 맞춰 주세요.'}${miss.length ? ` 못 읽은 값: ${miss.join('·')}` : ''}`);
    } catch (e) {
      if (alive.current) setNote(e instanceof Error ? e.message : '사진을 읽지 못했어요');
    } finally { if (alive.current) setReading(false); }
  };
  const { error, warn } = checkInbody(v);
  const bmr = inbodyBmr(v);
  const save = async () => {
    if (error) { toast(error, 2500); return; }
    // 같은 날짜는 하나만 남으므로, 말없이 덮어쓰지 않는다
    if (v.date !== init?.date && all.some((x) => x.date === v.date) && !confirm(`${md(v.date)} 인바디 기록이 이미 있어요. 새 값으로 바꿀까요? 다른 날 결과지면 취소하고 검사 날짜를 고쳐 주세요.`)) return;
    await saveInbody(v, init?.date);
    toast(bmr ? `저장했어요. 기초대사량 ${bmr.kcal.toLocaleString()}kcal` : '저장했어요', 2500);
    onClose();
  };

  return (
    <Sheet title={init ? '인바디 고치기' : '인바디 추가'} onClose={onClose}
      right={init ? <button className="icon-btn" aria-label="인바디 기록 삭제" onClick={async () => { if (confirm(`${md(init.date)} 인바디 기록을 지울까요?`)) { await removeInbody(init.date); onClose(); } }}><Trash2 size={19} className="danger" /></button> : undefined}
      footer={<button className="btn primary block" disabled={reading} onClick={save}>저장</button>}>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn soft grow" disabled={reading} onClick={() => cam.current?.click()}><Camera size={18} />결과지 찍기</button>
        <button className="btn soft grow" disabled={reading} onClick={() => album.current?.click()}><ImageIcon size={18} />앨범</button>
      </div>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={album} type="file" accept="image/*" hidden onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} />
      <p className="tiny muted" style={{ margin: '8px 4px 14px' }} aria-live="polite">
        {reading ? <span className="row" style={{ gap: 6 }}><Loader2 size={14} className="spin" />AI가 결과지를 읽는 중이에요…</span> : note || '사진은 AI가 값을 읽는 데만 쓰고 앱에 저장하지 않아요. 이름은 가리고 찍어도 돼요.'}
      </p>
      <fieldset disabled={reading} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, opacity: reading ? 0.5 : 1 }}>
      <label className="field"><span className="field-label">검사 날짜</span>
        <input className="input" type="date" max={dateKey(Date.now())} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />
      </label>
      <div className="inbody-grid">
        {INBODY_FIELDS.map((f) => (
          <label key={f.k} className={`diet-cell${f.k === 'bmr' ? ' wide' : ''}`}>
            <span>{f.label}</span>
            <NumCell label={f.label} decimal={f.k !== 'bmr'} value={v[f.k]} placeholder="–" onChange={(n) => setV((o) => ({ ...o, [f.k]: n }))} />
            <small>{f.unit}</small>
          </label>
        ))}
      </div>
      </fieldset>
      {warn && <p className="small" style={{ color: 'var(--danger)', marginTop: 10 }}>{warn}</p>}
      {bmr && !bmr.printed && <p className="tiny muted" style={{ marginTop: 10 }}>기초대사량이 비어 있어서 체중과 체지방으로 계산한 {bmr.kcal.toLocaleString()}kcal를 써요.</p>}
    </Sheet>
  );
}
