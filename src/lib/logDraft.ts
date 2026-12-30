import type { Session } from '../types';

/**
 * 저장하기 전의 운동 기록을 기기에 그때그때 적어 둔다. 운동 중에 아이폰이 앱을 꺼도 이어서 쓸 수 있게.
 * DB가 아니라 localStorage에 바로 쓴다 → 쓰는 도중에 꺼질 틈이 없고, 백업·분석·신기록에도 섞이지 않는다.
 */
/** 세트 줄마다 붙는 화면용 표시(DB에는 안 들어감). k = 줄 고유 이름(가운데를 지워도 안 섞이게), ed = 손으로 적은 줄 */
export interface Row { k: string; ed: boolean }
export interface LogDraft { key: string; at: number; s: Session; rows: Record<string, Row[]>; edited: string[] }

const KEY = 'logDrafts';

export function readDrafts(): LogDraft[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as LogDraft[];
    return Array.isArray(v) ? v.filter((d) => d?.key && Array.isArray(d.s?.entries) && Number.isFinite(d.s.startedAt)).sort((a, b) => b.at - a.at) : [];
  } catch { return []; }
}
function write(all: LogDraft[]) {
  try { if (all.length) localStorage.setItem(KEY, JSON.stringify(all)); else localStorage.removeItem(KEY); } catch { /* 저장 공간이 없으면 예전처럼 화면에만 둔다 */ }
}
export const putDraft = (d: LogDraft) => write([d, ...readDrafts().filter((x) => x.key !== d.key)]);
export const dropDraft = (key: string) => write(readDrafts().filter((x) => x.key !== key));
export const clearDrafts = () => write([]);

/** 오늘 적다 만 기록(가장 최근 것) */
export function todayDraft(): LogDraft | null {
  const day = new Date().toDateString();
  return readDrafts().find((d) => new Date(d.at).toDateString() === day) ?? null;
}
