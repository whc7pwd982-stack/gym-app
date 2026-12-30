import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { db, exportAll, importAll, patchSettings, saveBodyweight, useBodyweight, useSettings } from '../db';
import { checkUpdate } from '../lib/appUpdate';
import { useJobs } from '../lib/jobs';
import { clearDrafts } from '../lib/logDraft';
import { dateKey } from '../lib/session';
import { ageOf } from '../lib/nutrition';
import type { Exercise, Goal, Level, Settings, Sex } from '../types';
import { AiSettings } from './AiSettings';
import { ExerciseInfo, ExerciseList } from './ExercisePicker';
import { useInbody } from '../lib/inbody';
import { InBodySheet, inbodySummary } from './InBodySheet';
import { Sheet, dropUndo, toast } from './ui';

function Opt<T extends string>({ value, options, onChange }: { value: T | null; options: [T, string, string?][]; onChange: (v: T) => void }) {
  return (
    <div className="opt-grid" style={{ gridTemplateColumns: `repeat(${Math.min(options.length, 3)}, 1fr)` }}>
      {options.map(([v, label, sub]) => <button key={v} className={`opt ${value === v ? 'on' : ''}`} onClick={() => onChange(v)}>{label}{sub && <small>{sub}</small>}</button>)}
    </div>
  );
}

/**
 * 숫자 칸. 아이폰은 버튼을 눌러도 입력칸에서 포커스가 안 빠지는 경우가 있어서(blur 미발생)
 * 입력을 멈추고 잠깐 지나면(0.8초) 저장하고, 엔터·포커스 해제 때도 저장한다. 범위 밖 값은 저장하지 않는다.
 */
function NumField({ label, value, onSave, suffix, placeholder, min, max }: { label: string; value: number | null; onSave: (v: number | null) => void; suffix: string; placeholder: string; min: number; max: number }) {
  const [v, setV] = useState(value == null ? '' : String(value));
  useEffect(() => { setV(value == null ? '' : String(value)); }, [value]);
  const commit = (text: string) => {
    const n = Number(text.replace(',', '.'));
    if (text.trim() === '') { if (value != null) onSave(null); return; }
    if (n >= min && n <= max && n !== value) onSave(n);
  };
  useEffect(() => {
    if (v === (value == null ? '' : String(value))) return;
    const t = setTimeout(() => commit(v), 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v]);
  return (
    <label className="field grow" style={{ marginBottom: 0 }}>
      <span className="field-label">{label}</span>
      <input className="input" inputMode="decimal" placeholder={placeholder} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => commit(v)}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(v); }} />
      <span className="tiny muted">{suffix}</span>
    </label>
  );
}

type SheetKey = null | 'body' | 'inbody' | 'level' | 'goal' | 'rir' | 'unit' | 'kg' | 'lb' | 'ai' | 'dict' | 'install';

const LEVEL: [Level, string, string][] = [['beginner', '초보', '1년 미만'], ['intermediate', '중급', '1–3년'], ['advanced', '상급', '3년 이상']];
const GOAL: [Goal, string, string][] = [['hypertrophy', '근육 키우기', '6–12회'], ['strength', '힘 키우기', '3–6회'], ['both', '둘 다', '5–10회']];
const RIR: [string, string, string][] = [['0', '실패까지', '더 못 들 때까지'], ['2', '1–2개 남기고', '여유 남기기']];
const UNIT: [string, string, string][] = [['kg', 'kg', '킬로그램'], ['lb', 'lb', '파운드 — 종목마다 기록 화면에서 따로 바꿀 수도 있어요']];

/** 설정 한 줄: 이름 · 지금 값 · > */
function Row({ label, value, onClick, danger }: { label: string; value?: string; onClick: () => void; danger?: boolean }) {
  return (
    <button className="list-item" onClick={onClick}>
      <span className={`grow list-title ${danger ? 'danger' : ''}`}>{label}</span>
      {value && <span className="small muted" style={{ maxWidth: '55%', textAlign: 'right' }}>{value}</span>}
      {!danger && <ChevronRight size={18} className="chev" />}
    </button>
  );
}

/** 하나 고르는 창 */
function Pick<T extends string>({ title, value, options, onPick, onClose }: { title: string; value: T | null; options: [T, string, string?][]; onPick: (v: T) => void; onClose: () => void }) {
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="list">
        {options.map(([v, label, sub]) => (
          <button key={v} className="list-item" onClick={() => { onPick(v); onClose(); }}>
            <div className="grow"><div className="list-title">{label}</div>{sub && <div className="list-sub">{sub}</div>}</div>
            {value === v && <Check size={20} />}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

export function ProfileTab() {
  const s = useSettings();
  const bw = useBodyweight();
  const ai = useLiveQuery(() => db.kv.get('ai'), []);
  const jobs = useJobs();
  const inbody = useInbody();
  const [sheet, setSheet] = useState<SheetKey>(null);
  const [info, setInfo] = useState<Exercise | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (p: Partial<Settings>) => patchSettings(p);
  const close = () => setSheet(null);

  const age = ageOf(s);
  const label = <T extends string>(opts: [T, string, string?][], v: T | null) => opts.find((o) => o[0] === v)?.[1] ?? '정하기';
  const body = [s.sex === 'male' ? '남성' : s.sex === 'female' ? '여성' : null, age ? `${age}세` : null, s.heightCm ? `${s.heightCm}cm` : null].filter(Boolean).join(' · ');

  const doExport = async () => {
    const data = await exportAll();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const name = `nextrep-backup-${dateKey(Date.now())}.json`;
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'nextrep 백업' }); return; } catch { /* 취소 시 다운로드 */ }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
  };
  const doImport = async (f: File) => {
    try {
      const data = JSON.parse(await f.text());
      if (!confirm('지금 기기의 기록을 백업 파일 내용으로 바꿀까요?')) return;
      dropUndo(); // 바꾸기 전 기록의 '되돌리기'가 새 기록을 지우지 않게
      await importAll(data);
      toast('불러오기 완료');
    } catch (e) { alert('불러오기 실패: ' + (e as Error).message); }
  };

  return (
    <>
      <div className="large-title">프로필</div>

      {/* 내 정보 요약 — 누르면 수정 */}
      <button className="hero" style={{ display: 'block', width: '100%', textAlign: 'left', marginTop: 8 }} onClick={() => setSheet('body')}>
        <div className="row-between"><span className="hero-label">내 정보</span><span className="hero-label">수정</span></div>
        <div className="hero-big">{bw ?? '–'}<small>kg</small></div>
        <div className="hero-row"><span>{body || '성별·나이·키를 넣으면 칼로리와 단백질이 계산돼요'}</span></div>
      </button>

      <div className="list" style={{ marginTop: 10 }}>
        <Row label="인바디" value={inbodySummary(inbody)} onClick={() => setSheet('inbody')} />
      </div>

      <div className="section-label">운동</div>
      <div className="list">
        <Row label="운동 경력" value={label(LEVEL, s.level)} onClick={() => setSheet('level')} />
        <Row label="운동 목표" value={label(GOAL, s.goal)} onClick={() => setSheet('goal')} />
        <Row label="세트 강도" value={label(RIR, String(s.targetRir))} onClick={() => setSheet('rir')} />
      </div>

      <div className="section-label">헬스장 장비</div>
      <div className="list">
        <Row label="기본 단위" value={s.unit} onClick={() => setSheet('unit')} />
        <Row label="kg 기구" value={`원판 ${s.plateSide} · 덤벨 ${s.dumbbellStep} · 머신 ${s.machineStep}`} onClick={() => setSheet('kg')} />
        <Row label="lb 기구" value={`원판 ${s.lbPlateSide} · 덤벨 ${s.lbDumbbellStep} · 머신 ${s.lbMachineStep}`} onClick={() => setSheet('lb')} />
      </div>

      <div className="section-label">앱</div>
      <div className="list">
        <Row label="AI 연결" value={(ai?.value as { url?: string } | undefined)?.url ? '연결됨' : '설정 안 됨'} onClick={() => setSheet('ai')} />
        <Row label="종목 사전" value="256개" onClick={() => setSheet('dict')} />
        <Row label="아이폰에 설치" onClick={() => setSheet('install')} />
        {/* 누르면 서버의 최신 버전과 비교 → 다르면 받아서 새로고침 */}
        <Row label="버전" value={__BUILD__} onClick={async () => {
          if (jobs.length) { toast('AI 분석이 끝난 뒤에 눌러 주세요'); return; }
          toast('새 버전 확인 중…', 4000);
          const r = await checkUpdate(() => toast('새 버전을 받는 중이에요…', 30000));
          if (r === 'latest') toast('최신 버전이에요');
          if (r === 'offline') toast('확인하지 못했어요. 인터넷 연결을 확인해 주세요', 3000);
          if (r === 'spreading') toast('새 버전이 방금 올라왔어요. 몇 분 뒤에 다시 눌러 주세요', 3500);
        }} />
      </div>

      <div className="section-label">데이터</div>
      <div className="list">
        <Row label="백업 내보내기" onClick={doExport} />
        <Row label="백업 불러오기" onClick={() => fileRef.current?.click()} />
        <Row label="모든 데이터 삭제" danger onClick={async () => { if (confirm('모든 루틴과 기록을 지울까요? 되돌릴 수 없어요.') && confirm('정말 지울까요? 백업을 먼저 하는 걸 추천해요.')) { clearDrafts(); await db.delete(); location.reload(); } }} />
      </div>
      <p className="tiny muted center" style={{ margin: '4px 0 12px' }}>기록은 이 기기에만 저장돼요. 가끔 백업해 두세요.</p>
      <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void doImport(f); }} />

      {sheet === 'body' && (
        <Sheet title="내 정보" onClose={close}>
          <div className="field"><span className="field-label">성별</span><Opt<Sex> value={s.sex} options={[['male', '남성'], ['female', '여성']]} onChange={(v) => set({ sex: v })} /></div>
          <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
            <NumField label="출생연도" min={1920} max={new Date().getFullYear() - 10} value={s.birthYear} onSave={(v) => set({ birthYear: v })} suffix={age ? `만 ${age}세` : ''} placeholder="1998" />
            <NumField label="키" min={100} max={250} value={s.heightCm} onSave={(v) => set({ heightCm: v })} suffix="cm" placeholder="175" />
            <NumField label="체중" min={20} max={300} value={bw} onSave={(v) => v != null && saveBodyweight(dateKey(Date.now()), v)} suffix="kg · 오늘 체중으로" placeholder="70" />
          </div>
          <p className="tiny muted mt">칼로리·단백질 목표 계산에 써요. 식단 목표(벌크업·감량 등)는 식단 탭에서 정해요.</p>
        </Sheet>
      )}
      {sheet === 'inbody' && <InBodySheet onClose={close} />}
      {sheet === 'level' && <Pick title="운동 경력" value={s.level} options={LEVEL} onPick={(v) => set({ level: v })} onClose={close} />}
      {sheet === 'goal' && <Pick title="운동 목표" value={s.goal} options={GOAL} onPick={(v) => set({ goal: v })} onClose={close} />}
      {sheet === 'rir' && <Pick title="세트를 어디까지 하나요?" value={String(s.targetRir)} options={RIR} onPick={(v) => set({ targetRir: Number(v) })} onClose={close} />}
      {sheet === 'unit' && <Pick title="기본 단위" value={s.unit} options={UNIT} onPick={(v) => set({ unit: v as 'kg' | 'lb' })} onClose={close} />}
      {sheet === 'kg' && (
        <Sheet title="kg 기구" onClose={close}>
          <p className="tiny muted" style={{ marginBottom: 12 }}>다음 무게를 추천할 때 우리 헬스장에서 실제로 만들 수 있는 무게만 골라요.</p>
          <div className="field"><span className="field-label">가장 작은 원판 (한쪽)</span>
            <Opt<string> value={String(s.plateSide)} options={[['1.25', '1.25kg', '+2.5kg씩'], ['2.5', '2.5kg', '+5kg씩'], ['5', '5kg', '+10kg씩']]} onChange={(v) => set({ plateSide: Number(v) })} />
          </div>
          <div className="field"><span className="field-label">기본 바벨 봉</span>
            <Opt<string> value={String(s.barKg)} options={[['20', '20kg', '올림픽 봉'], ['15', '15kg', '여성용 봉'], ['10', '10kg', '짧은 봉']]} onChange={(v) => set({ barKg: Number(v) })} />
          </div>
          <div className="field"><span className="field-label">스미스 봉 실제 무게</span>
            <Opt<string> value={String(s.smithBarKg)} options={[['5', '5kg'], ['10', '10kg', '모르면 이것'], ['15', '15kg'], ['20', '20kg']]} onChange={(v) => set({ smithBarKg: Number(v) })} />
          </div>
          <div className="field"><span className="field-label">덤벨 간격</span>
            <Opt<string> value={String(s.dumbbellStep)} options={[['1', '1kg'], ['2', '2kg'], ['2.5', '2.5kg']]} onChange={(v) => set({ dumbbellStep: Number(v) })} />
          </div>
          <div className="field"><span className="field-label">머신 핀 간격</span>
            <Opt<string> value={String(s.machineStep)} options={[['2.5', '2.5kg'], ['5', '5kg']]} onChange={(v) => set({ machineStep: Number(v) })} />
          </div>
          <div className="field"><span className="field-label">케이블 간격</span>
            <Opt<string> value={String(s.cableStep)} options={[['2.5', '2.5kg'], ['5', '5kg']]} onChange={(v) => set({ cableStep: Number(v) })} />
          </div>
        </Sheet>
      )}
      {sheet === 'lb' && (
        <Sheet title="lb 기구" onClose={close}>
          <p className="tiny muted" style={{ marginBottom: 12 }}>lb로 바꾼 종목에만 써요. 바벨 봉은 45lb로 가정해요.</p>
          <div className="field"><span className="field-label">가장 작은 원판 (한쪽)</span>
            <Opt<string> value={String(s.lbPlateSide)} options={[['2.5', '2.5lb', '+5lb씩'], ['5', '5lb', '+10lb씩']]} onChange={(v) => set({ lbPlateSide: Number(v) })} />
          </div>
          <div className="field"><span className="field-label">덤벨 간격</span>
            <Opt<string> value={String(s.lbDumbbellStep)} options={[['2.5', '2.5lb'], ['5', '5lb']]} onChange={(v) => set({ lbDumbbellStep: Number(v) })} />
          </div>
          <div className="field"><span className="field-label">머신 핀 간격</span>
            <Opt<string> value={String(s.lbMachineStep)} options={[['5', '5lb'], ['10', '10lb'], ['15', '15lb']]} onChange={(v) => set({ lbMachineStep: Number(v) })} />
          </div>
          <div className="field"><span className="field-label">케이블 간격</span>
            <Opt<string> value={String(s.lbCableStep)} options={[['2.5', '2.5lb'], ['5', '5lb'], ['10', '10lb']]} onChange={(v) => set({ lbCableStep: Number(v) })} />
          </div>
        </Sheet>
      )}
      {sheet === 'ai' && <Sheet title="AI 연결" onClose={close}><AiSettings bare /></Sheet>}
      {sheet === 'install' && (
        <Sheet title="아이폰에 설치" onClose={close}>
          <p className="small text-2" style={{ lineHeight: 1.7 }}>1. Safari로 이 앱 주소를 열어요<br />2. 아래쪽 공유 버튼을 눌러요<br />3. ‘홈 화면에 추가’를 눌러요<br /><br />기록은 이 기기 안에만 저장돼요. 다른 폰으로 옮길 땐 백업 내보내기 → 불러오기를 쓰세요.</p>
        </Sheet>
      )}
      {sheet === 'dict' && (
        <Sheet title="종목 사전" onClose={close} full>
          <ExerciseList onInfo={setInfo} />
          {info && <ExerciseInfo e={info} onClose={() => setInfo(null)} />}
        </Sheet>
      )}
    </>
  );
}
