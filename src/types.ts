import type { CoachTone } from './lib/coachPrompt';
export type MuscleCode =
  | 'CHEST' | 'DELT_F' | 'DELT_S' | 'DELT_R' | 'RC' | 'LAT' | 'UB' | 'TRAP_U' | 'TRAP_L' | 'ES'
  | 'BI' | 'BR' | 'TRI' | 'FA' | 'QUAD' | 'RF' | 'HAM' | 'GLU' | 'ABD' | 'ADD' | 'CALF' | 'TIB'
  | 'ABS' | 'OBL' | 'HF' | 'SERR';

export type Category = 'chest' | 'shoulder' | 'back' | 'arm' | 'legs' | 'core' | 'full';
export type Metric = 'weight_reps' | 'bodyweight' | 'assisted' | 'hold' | 'carry' | 'cardio';

export interface Exercise {
  id: string;
  name: string;
  aliases: string[];
  en: string;
  equipment: string;
  category: Category;
  primary: Partial<Record<MuscleCode, number>>;
  secondary: Partial<Record<MuscleCode, number>>;
  stretch: '' | 'S' | 'S★' | 'partial';
  reps: [number, number] | null;
  increment: number;
  metric: Metric;
  shoulder?: string;
  evidence?: string;
  hypertrophyEvidence: boolean;
  custom?: boolean;
}

/** 루틴에 저장해 두는 세트 하나(정해 둔 무게·반복). 기록을 저장하면 가장 최근 값으로 갱신된다 */
/** 드롭세트: 본 세트 직후 쉬지 않고 무게만 내려 이어서 한 것 (본 세트 밑에 붙는다) */
export interface DropSet {
  weight: number | null;
  reps: number | null;
}

export interface PlanSet {
  weight: number | null;
  reps: number | null;
  drops?: DropSet[];
  seconds?: number | null;
  distance?: number | null;
  /** 유산소: 속도 km/h, 경사 %, 기구 레벨, 1분에 오른 계단 수, 분당 회전수, 기구에 나온 칼로리 */
  speed?: number | null;
  incline?: number | null;
  level?: number | null;
  spm?: number | null;
  rpm?: number | null;
  kcal?: number | null;
}

export interface RoutineItem {
  uid: string;
  exerciseId: string;
  sets: number;
  plan?: PlanSet[];
  /** 증량 판단용 내부 기준(화면에는 노출하지 않음) */
  repMin: number;
  repMax: number;
  restSec: number;
  /** 슈퍼세트 묶음 id (연달아 붙은 같은 값끼리 한 묶음) */
  group?: string;
}

export interface Routine {
  id?: number;
  name: string;
  timesPerWeek: number;
  items: RoutineItem[];
  order: number;
  createdAt: number;
}

export interface SetLog {
  weight: number | null;
  reps: number | null;
  rir: number | null;
  seconds: number | null;
  distance: number | null;
  /** 유산소: 속도 km/h, 경사 %, 기구 레벨, 1분에 오른 계단 수, 분당 회전수, 기구에 나온 칼로리 */
  speed?: number | null;
  incline?: number | null;
  level?: number | null;
  spm?: number | null;
  rpm?: number | null;
  kcal?: number | null;
  done: boolean;
  warmup: boolean;
  /** 이 세트에 이어 한 드롭세트. 1RM·다음 목표에는 안 쓰고 볼륨에만 더한다. 근육별 세트 수는 묶음 전체를 1세트로 */
  drops?: DropSet[];
}

export interface SessionEntry {
  uid: string;
  exerciseId: string;
  repMin: number;
  repMax: number;
  restSec: number;
  sets: SetLog[];
  /** 슈퍼세트 묶음 id (루틴에서 복사) */
  group?: string;
}

/** 하루치 운동 기록. startedAt = 그날 정오(로컬), endedAt != null 이면 저장된 기록 */
export interface Session {
  id?: number;
  routineId: number | null;
  routineName: string;
  startedAt: number;
  endedAt: number | null;
  entries: SessionEntry[];
  memo?: string;
  backfill?: boolean;
  prevEndedAt?: number;
}

export type Level = 'beginner' | 'intermediate' | 'advanced';
export type Sex = 'male' | 'female';
export type Goal = 'hypertrophy' | 'strength' | 'both';
export type Phase = 'bulk' | 'lean' | 'maintain' | 'recomp' | 'cut';
/** 식단 목표를 직접 정한 값 (비우면 추천값) */
export interface DietTargets { kcal?: number | null; protein?: number | null; carbs?: number | null; fat?: number | null }

export interface Settings {
  bodyweight: number | null;
  level: Level;
  sex: Sex | null;
  birthYear: number | null;
  heightCm: number | null;
  goal: Goal;
  phase: Phase;
  defaultRestCompound: number;
  defaultRestIsolation: number;
  /** 헬스장 장비 단위: 가장 작은 원판(한쪽), 덤벨 간격, 머신 핀 간격, 케이블 간격, 바벨 봉 무게 */
  plateSide: number;
  dumbbellStep: number;
  machineStep: number;
  cableStep: number;
  barKg: number;
  /** 스미스 머신 봉의 실제 체감 무게(카운터밸런스로 프리 봉보다 가벼움). 입력은 프리 봉 20kg 기준 */
  smithBarKg: number;
  /** 세트를 어디까지 하나: 0 = 실패까지, 2 = 2회 남기고 */
  targetRir: number;
  /** 종목별 봉 설정 (바벨컬은 고정 바벨, 벤치는 20kg 봉 등) */
  barPrefs?: Record<string, BarPref>;
  /** 러닝머신 속도를 km/h 대신 페이스로 적기 */
  treadmillPace?: boolean;
  /** AI 코치 성격 (없으면 다정한 트레이너) */
  coachTone?: CoachTone;
  /** 식단 목표 직접 수정값 */
  dietTargets?: DietTargets;
  /** 체중·식단 기록으로 바로잡은 유지 칼로리: 공식 값에 더하는 kcal */
  maintFix?: { kcal: number; date: string };
  /** 체중 변화를 보고 하루 목표 칼로리를 바꾼 날. 새 체중이 쌓일 때까지 같은 제안을 쉰다 */
  calAdjustedAt?: string;
  /** 기본 무게 단위 (새 종목은 이 단위로 시작) */
  unit: WUnit;
  /** 종목별 무게 단위 (파운드 기구가 섞인 헬스장용) */
  unitPrefs?: Record<string, WUnit>;
  /** 파운드 기구 간격: 가장 작은 원판(한쪽), 덤벨, 머신, 케이블 (lb) */
  lbPlateSide: number;
  lbDumbbellStep: number;
  lbMachineStep: number;
  lbCableStep: number;
}

export type WUnit = 'kg' | 'lb';

export type BarPref = { kind: 'bar'; kg: number; label?: string } | { kind: 'fixed'; step: number };

/** 식단 기록 한 끼 (사진 → AI 추정, 직접 고칠 수 있음) */
export interface MealItem { name: string; amount: string; kcal: number; protein: number; carbs: number; fat: number }
export interface Meal {
  id?: number;
  date: string; // YYYY-MM-DD
  time: number;
  title: string;
  items: MealItem[];
  /** 작은 미리보기 사진 (data URL) */
  thumb?: string;
}

/** AI 분석을 맡긴 끼니(끝나면 지움). error가 있으면 실패해서 다시 시도를 기다리는 것 */
export interface PendingMeal {
  id: string;
  kind: 'meal' | 'fav';
  date: string;
  time: number;
  memo: string;
  photo?: { data: string; mimeType: string };
  thumb?: string;
  tries: number;
  error?: string;
}

export interface BodyWeight {
  date: string; // YYYY-MM-DD
  kg: number;
}
