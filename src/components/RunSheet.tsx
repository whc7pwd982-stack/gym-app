import { Image as ImageIcon, Loader2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { askGemini, imageToBase64 } from '../lib/ai';
import { checkRun, fmtPace, readRun, removeRun, runRecords, runTime, saveRun, useRuns, type Run, type RunDraft } from '../lib/runs';
import type { RecordLine } from '../lib/records';
import { dateKey } from '../lib/session';
import { NumCell, Sheet, toast } from './ui';

const dow = (date: string) => '일월화수목금토'[new Date(date + 'T12:00:00').getDay()];

/** 러닝 추가·고치기. day = 새 기록에 넣을 날짜 */
export function RunSheet({ init, day, onClose, onRecords }: { init: Run | null; day: string; onClose: () => void; onRecords?: (list: RecordLine[], note: string) => void }) {
  const all = useRuns();
  const [v, setV] = useState<RunDraft>(init ?? { date: day, km: null, sec: null, hr: null, cadence: null, kcal: null });
  const [min, setMin] = useState<number | null>(init ? Math.floor(init.sec / 60) : null);
  const [ss, setSs] = useState<number | null>(init ? init.sec % 60 : null);
  const [reading, setReading] = useState(false);
  const [note, setNote] = useState('');
  const dateRef = useRef(v.date); // 읽는 동안 날짜를 바꿔도 바꾼 날짜를 쓴다
  useEffect(() => { dateRef.current = v.date; }, [v.date]);
  const album = useRef<HTMLInputElement>(null);
  const saving = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const read = async (f: File | undefined) => {
    if (!f) return;
    setReading(true); setNote('');
    try {
      // 세로로 긴 캡처라 글씨가 뭉개지지 않게 크게 보낸다. 사진은 저장하지 않는다
      const { data, mimeType } = await imageToBase64(f, 1800, 0.85);
      const r = await readRun({ data, mimeType }, askGemini);
      if (!alive.current) return;
      const date = r.date ?? dateRef.current;
      setV((o) => ({ ...o, date, km: r.km, hr: r.hr, cadence: r.cadence, kcal: r.kcal }));
      setMin(r.sec == null ? null : Math.floor(r.sec / 60)); setSs(r.sec == null ? null : r.sec % 60);
      const miss = [r.km == null && '거리', r.sec == null && '시간'].filter(Boolean).join('·');
      setNote([
        r.mismatch ? '캡처에 적힌 페이스와 거리·시간이 안 맞아요. 숫자를 꼭 확인해 주세요.' : '캡처와 숫자가 같은지 확인하고 저장해 주세요.',
        miss && `못 읽은 값: ${miss}.`,
        !r.date && (r.weekday && r.weekday !== dow(date) ? `캡처에는 ${r.weekday}요일이라고 나와요. 날짜를 맞춰 주세요.` : '캡처에 날짜가 없어서 날짜는 그대로 뒀어요.'),
      ].filter(Boolean).join(' '));
    } catch (e) {
      if (alive.current) setNote(e instanceof Error ? e.message : '캡처를 읽지 못했어요');
    } finally { if (alive.current) setReading(false); }
  };

  const sec = min == null && ss == null ? null : Math.round((min ?? 0) * 60 + (ss ?? 0));
  const draft: RunDraft = { ...v, sec };
  const pace = v.km && sec ? sec / v.km : null;
  const save = async () => {
    if (saving.current) return;
    const error = checkRun(draft);
    if (error) { toast(error, 2500); return; }
    if (!init && all.some((r) => r.date === v.date && r.km === v.km && r.sec === sec) && !confirm('똑같은 러닝이 이미 저장돼 있어요. 한 번 더 저장할까요?')) return;
    saving.current = true;
    try {
      const r = await saveRun(draft);
      const list = [...all.filter((x) => x.id !== r.id), r].sort((a, b) => a.date.localeCompare(b.date));
      const recs = init ? [] : runRecords(r, list);
      onClose();
      if (recs.length && onRecords) onRecords(recs, new Date(runTime(r.date)).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' }) + ' 러닝');
      else toast('러닝을 저장했어요');
    } catch { saving.current = false; toast('저장하지 못했어요. 다시 해 주세요', 2500); }
  };

  return (
    <Sheet title={init ? '러닝 고치기' : '러닝 추가'} onClose={onClose}
      right={init ? <button className="icon-btn" aria-label="러닝 기록 삭제" onClick={async () => { if (confirm('이 러닝 기록을 지울까요?')) { await removeRun(init.id); onClose(); } }}><Trash2 size={19} className="danger" /></button> : undefined}
      footer={<button className="btn primary block" disabled={reading} onClick={save}>저장</button>}>
      <button className="btn soft block" disabled={reading} onClick={() => album.current?.click()}><ImageIcon size={18} />캡처 올리기</button>
      <input ref={album} type="file" accept="image/*" hidden onChange={(e) => { void read(e.target.files?.[0]); e.target.value = ''; }} />
      <p className="tiny muted" style={{ margin: '8px 4px 14px' }} aria-live="polite">
        {reading ? <span className="row" style={{ gap: 6 }}><Loader2 size={14} className="spin" />AI가 캡처를 읽는 중이에요…</span> : note || '나이키 런 클럽 같은 러닝 앱의 결과 화면을 올리면 칸을 채워 줘요. 캡처는 저장하지 않아요. 지도는 잘라내고 올려도 돼요.'}
      </p>
      <label className="field"><span className="field-label">날짜</span>
        <input className="input" type="date" max={dateKey(Date.now())} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />
      </label>
      <div className="inbody-grid">
        <label className="diet-cell wide"><span>거리</span><NumCell label="거리" value={v.km} placeholder="–" onChange={(km) => setV((o) => ({ ...o, km }))} /><small>km</small></label>
        <label className="diet-cell"><span>시간</span><NumCell label="분" decimal={false} value={min} placeholder="–" onChange={setMin} /><small>분</small></label>
        <label className="diet-cell"><span>&nbsp;</span><NumCell label="초" decimal={false} value={ss} placeholder="–" onChange={setSs} /><small>초</small></label>
      </div>
      <div className="kv run-pace"><span className="muted">페이스</span><b>{pace ? `${fmtPace(pace)} /km` : '–'}</b></div>
      <div className="run-extra">
        {([['hr', '평균 심박'], ['cadence', '케이던스'], ['kcal', '칼로리']] as const).map(([k, label]) => (
          <label className="diet-cell" key={k}><span>{label}</span><NumCell label={label} decimal={false} value={v[k]} placeholder="–" onChange={(n) => setV((o) => ({ ...o, [k]: n }))} /></label>
        ))}
      </div>
      <p className="tiny muted" style={{ margin: '10px 4px 0' }}>아래 세 칸은 비워도 돼요. 칼로리는 참고용이고 하루 목표 칼로리에는 더하지 않아요.</p>
    </Sheet>
  );
}
