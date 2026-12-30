import { BarChart3, CalendarCheck, Dumbbell, Loader2, UserRound, Utensils } from 'lucide-react';
import { useJobs } from './lib/jobs';
import { todayDraft } from './lib/logDraft';
import { resumeMeals } from './lib/pendingMeals';
import { useCallback, useEffect, useState } from 'react';
import { AnalysisTab, type View } from './components/AnalysisTab';
import { DietTab } from './components/DietTab';
import { LogTab } from './components/LogTab';
import { ProfileTab } from './components/ProfileTab';
import { RoutinesTab } from './components/RoutinesTab';
import { ToastHost } from './components/ui';
import { requestPersistence } from './db';
import { canLeave } from './lib/leave';
import { draftLog } from './lib/session';
import type { Routine, Session } from './types';

type Tab = 'log' | 'routines' | 'diet' | 'analysis' | 'profile';
const TABS: [Tab, string, typeof Dumbbell][] = [
  ['log', '기록', CalendarCheck], ['routines', '루틴', Dumbbell], ['diet', '식단', Utensils], ['analysis', '분석', BarChart3], ['profile', '프로필', UserRound],
];

function savedTab(): Tab {
  if (todayDraft()) return 'log'; // 적던 운동 기록이 있으면 그 화면부터
  try { const t = sessionStorage.getItem('tab') as Tab; return TABS.some((x) => x[0] === t) ? t : 'log'; } catch { return 'log'; }
}

export default function App() {
  const [tab, setTab] = useState<Tab>(savedTab);
  const [openLog, setOpenLog] = useState<Session | null>(null);
  const [dietDay, setDietDay] = useState<number | undefined>();
  const [analysisView, setAnalysisView] = useState<View>('week');
  useEffect(() => { requestPersistence(); }, []);
  useEffect(() => resumeMeals(), []);
  useEffect(() => { try { sessionStorage.setItem('tab', tab); } catch { /* 무시 */ } window.scrollTo(0, 0); }, [tab]);
  const onOpened = useCallback(() => setOpenLog(null), []);

  const logRoutineToday = (r: Routine) => {
    setOpenLog(draftLog(Date.now(), r));
    setTab('log');
  };

  /** 아래 탭 누르기: 저장 안 한 루틴이 있으면 먼저 묻고, 분석은 늘 요약부터 */
  const goTab = (k: Tab) => {
    if (k === tab || !canLeave()) return;
    if (k === 'analysis') setAnalysisView('week');
    if (k === 'diet') setDietDay(undefined); // 탭으로 열면 늘 오늘
    setTab(k);
  };

  return (
    <div className="app">
      <main>
        {tab === 'log' && <LogTab openDraft={openLog} onOpened={onOpened} goAnalysis={(v) => { setAnalysisView(v ?? 'week'); setTab('analysis'); }} goDiet={(d) => { setDietDay(d); setTab('diet'); }} />}
        {tab === 'routines' && <RoutinesTab onLog={logRoutineToday} />}
        {tab === 'diet' && <DietTab initialDay={dietDay} goProfile={() => setTab('profile')} goCoach={() => { setAnalysisView('coach'); setTab('analysis'); }} />}
        {tab === 'analysis' && <AnalysisTab key={analysisView} initialView={analysisView} />}
        {tab === 'profile' && <ProfileTab />}
      </main>
      <nav className="tabbar">
        <div className="tabbar-inner">
          {TABS.map(([k, label, Icon]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => goTab(k)} aria-label={label} aria-current={tab === k ? 'page' : undefined}>
              <Icon size={24} strokeWidth={tab === k ? 2.4 : 1.9} />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </nav>
      <JobsPill />
      <ToastHost />
    </div>
  );
}

/** AI 작업이 뒤에서 도는 동안 어느 화면에서든 보이는 표시 */
function JobsPill() {
  const jobs = useJobs();
  if (!jobs.length) return null;
  const names = [...new Set(jobs.map((j) => j.label))].join(' · ');
  // 코치 답변만 도는 중이면 대화 화면에선 숨긴다(대화 안에 … 표시가 있으므로)
  const onlyCoach = jobs.every((j) => j.kind === 'coach');
  return <div className={`jobs-pill${onlyCoach ? ' only-coach' : ''}`}><Loader2 size={15} className="spin" />{names} 중…</div>;
}
