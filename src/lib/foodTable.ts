import { FOOD_TABLE } from '../data/foods';

/** 공식 영양정보표 한 줄 */
export type FoodRow = { brand: string; name: string; g: string; kcal: string; protein: string; sugar: string };

const ROWS: FoodRow[] = FOOD_TABLE.split('\n').map((l) => {
  const [brand, name, g, kcal, protein, sugar] = l.split('|');
  return { brand, name, g, kcal, protein, sugar };
});

// 사람들이 실제로 부르는 이름 → 표의 브랜드
const BRANDS: Record<string, string[]> = {
  KFC: ['kfc', '케이에프씨', '켄터키'],
  맘스터치: ['맘스터치', '맘스', '맘터'],
  버거킹: ['버거킹', 'burgerking', 'bk'],
  롯데리아: ['롯데리아', '롯리', 'lotteria'],
  마이프로틴: ['마이프로틴', 'myprotein', '임팩트웨이'],
  옵티멈뉴트리션: ['옵티멈', '골드스탠다드', 'optimum'],
  머슬팜: ['머슬팜', '컴뱃', 'musclepharm'],
  BSN: ['bsn', '신타', 'syntha'],
};

/** 비교용: 소문자, 공백·기호 제거 (괄호 안 사이즈 표시는 남김) */
const norm = (s: string) => s.toLowerCase().replace(/[\s·~,.&+'"-]/g, '');
/** 메뉴 이름 비교용: 괄호 설명은 떼고 */
const core = (s: string) => norm(s.replace(/\([^)]*\)/g, ''));
/** 줄여 부르는 이름: "치킨·버거·리아" 같은 흔한 말을 뗀 것 (예: 핫크리스피치킨버거 → 핫크리스피) */
const short = (c: string) => c.replace(/치킨|버거|리아(?=.)/g, '');

/**
 * 글(메모·AI가 붙인 음식 이름)에 나온 브랜드의 메뉴 중, 이름이 글에 들어 있는 것만 골라 준다.
 * 브랜드를 말했으면 그 브랜드 메뉴만. 브랜드가 없으면 4글자 이상 메뉴 이름만(예: "싸이버거").
 */
export function matchFoods(text: string, limit = 30): FoodRow[] {
  const t = norm(text);
  if (!t) return [];
  const brands = Object.entries(BRANDS).filter(([, ws]) => ws.some((w) => t.includes(norm(w)))).map(([b]) => b);
  const hits = ROWS.filter((r) => {
    const c = core(r.name);
    const sc = short(c);
    // 앞 단어만 말해도(예: 버거킹 "더오치" → 더오치 맥시멈2·3·원파운더) 브랜드를 말했으면 잡는다
    const first = norm(r.name.split(/[\s(]/)[0]);
    const hit = (c.length >= 2 && t.includes(c)) || (sc.length >= 3 && sc !== c && t.includes(sc))
      || (first.length >= 3 && first !== c && brands.includes(r.brand) && t.includes(first));
    if (!hit) return false;
    return brands.length ? brands.includes(r.brand) : c.length >= 4;
  });
  // "세트"면 그 브랜드 세트에 기본으로 들어가는 사이드·음료도 같이(사이즈 고르기는 AI가)
  if (t.includes('세트')) {
    const SET: Record<string, string[]> = { 맘스터치: ['케이준양념감자(중)', '콜라', '제로콜라'], 롯데리아: ['포테이토', '콜라', '제로슈거콜라'], KFC: ['프렌치프라이(M)', '콜라(M)', '콜라제로(M)'] };
    for (const b of brands) for (const n of SET[b] ?? []) {
      const r = ROWS.find((x) => x.brand === b && x.name === n);
      if (r && !hits.includes(r)) hits.push(r);
    }
  }
  // 브랜드만 말하고 메뉴 이름이 안 맞으면(예: "syntha-6"), 제품이 적은 브랜드(보충제)는 전부 넘긴다
  for (const b of brands) {
    const all = ROWS.filter((r) => r.brand === b);
    if (all.length <= 3 && !hits.some((h) => h.brand === b)) hits.push(...all);
  }
  // 같은 이름이 여러 개면(예: 콜라 M/L) 다 넘기고, 긴 이름(더 구체적인 것) 먼저
  hits.sort((a, b) => core(b.name).length - core(a.name).length);
  return hits.slice(0, limit);
}

/** AI에게 넘길 표 텍스트 */
export function foodTableText(rows: FoodRow[]): string {
  if (!rows.length) return '';
  const lines = rows.map((r) => `- ${r.brand} ${r.name}: ${r.g ? `${r.g}g, ` : ''}${r.kcal}kcal, 단백질 ${r.protein || '?'}g${r.sugar ? `, 당류 ${r.sugar}g` : ''}`);
  return `[공식 영양정보표 — 이 메뉴들은 아래 값을 그대로 써. 탄수화물·지방은 표에 없으니 kcal·단백질·당류에 맞게 채워(탄수×4+지방×9 = kcal−단백질×4). "100g당"인 치킨은 먹은 무게로 환산. 사이즈(M/L, 중/대, 조각 수)가 맞는 줄을 골라.]\n${lines.join('\n')}`;
}
