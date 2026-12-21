import { useSyncExternalStore } from 'react';

/**
 * 뒤에서 도는 AI 작업 목록. 화면(컴포넌트)과 상관없이 모듈에 붙어 있어서
 * 분석 중에 다른 탭으로 가도 작업이 끊기지 않는다. 결과는 각 작업이 DB에 저장한다.
 */
export interface Job { id: number; kind: 'meal' | 'fav' | 'coach' | 'diet-ask' | 'diet-rec'; label: string; date?: string; thumb?: string }

let jobs: Job[] = [];
let seq = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export async function runJob(job: Omit<Job, 'id'>, fn: () => Promise<void>, onError: (msg: string) => void) {
  const j: Job = { ...job, id: ++seq };
  jobs = [...jobs, j]; emit();
  try { await fn(); } catch (e) { onError(e instanceof Error ? e.message : 'AI 작업에 실패했어요'); } finally { jobs = jobs.filter((x) => x.id !== j.id); emit(); }
}

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const snap = () => jobs;
export function useJobs(kind?: Job['kind']) {
  const all = useSyncExternalStore(subscribe, snap, snap);
  return kind ? all.filter((j) => j.kind === kind) : all;
}
