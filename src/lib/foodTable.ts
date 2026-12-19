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

// 표에 없는 가게·제품 종류: 이 말이 있고 표 브랜드가 없으면 매칭 안 함
const OTHER = ['스타벅스', '스벅', '이디야', '메가커피', '컴포즈', '빽다방', '투썸', '편의점', 'cu', 'gs25', '세븐일레븐', '이마트24', '맥도날드', '맥날', '서브웨이', '노브랜드', '프랭크', '쉐이크쉑', 'bbq', 'bhc', '교촌', '굽네', '푸라닭', '처갓집', '도시락', '김밥', '집밥'];

/** 비교용: 소문자, 공백·기호 제거 (괄호 안 사이즈 표시는 남김) */
const norm = (s: string) => s.toLowerCase().replace(/[\s·~,.&+'"-]/g, '');
/** 메뉴 이름 비교용: 괄호 설명은 떼고 */
const core = (s: string) => norm(s.replace(/\([^)]*\)/g, ''));
/** 두 글자열에서 겹치는 가장 긴 연속 부분의 길이 */
function lcs(a: string, b: string): number {
  let best = 0;
  const prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = a[i - 1] === b[j - 1] ? diag + 1 : 0;
      if (prev[j] > best) best = prev[j];
      diag = up;
    }
  }
  return best;
}
/** 줄여 부르는 이름: "치킨·버거·리아" 같은 흔한 말을 뗀 것 (예: 핫크리스피치킨버거 → 핫크리스피) */
const short = (c: string) => c.replace(/치킨|버거|리아(?=.)/g, '');

/**
 * 글(메모·AI가 붙인 음식 이름)에 나온 브랜드의 메뉴 중, 이름이 글에 들어 있는 것만 골라 준다.
 * 브랜드를 말했으면 그 브랜드 메뉴만. 브랜드가 없으면 4글자 이상 메뉴 이름만(예: "싸이버거").
 */
export function matchFoods(text: string, limit = 30): FoodRow[] {
  const t = norm(text);
  if (!t) return [];
  // 표에 없는 다른 가게를 말했으면(스타벅스 아메리카노, 편의점 도시락 등) 표를 쓰지 않는다
  const other = !Object.values(BRANDS).flat().some((w) => t.includes(norm(w))) && OTHER.some((w) => t.includes(w));
  const brands = Object.entries(BRANDS).filter(([, ws]) => ws.some((w) => t.includes(norm(w)))).map(([b]) => b);
  // 말한 단어(3글자 이상)로 시작하는 메뉴도(예: 버거킹 "몬스터" → 몬스터와퍼, 몬스터X)
  const words = text.split(/[\s,·/]+/).map(norm).filter((w) => w.length >= 2 && !['세트', '라지세트', '단품', '버거'].includes(w));
  const hits = ROWS.filter((r) => {
    const c = core(r.name);
    const sc = short(c);
    // 앞 단어만 말해도(예: 버거킹 "더오치" → 더오치 맥시멈2·3·원파운더) 브랜드를 말했으면 잡는다
    const first = norm(r.name.split(/[\s(]/)[0]);
    // 브랜드를 말 안 했으면 줄임말·앞 단어로는 안 잡는다(엉뚱한 메뉴가 끼지 않게)
    const hit = (c.length >= 2 && t.includes(c)) || (brands.length > 0 && sc.length >= 3 && sc !== c && t.includes(sc))
      || (first.length >= 3 && first !== c && brands.includes(r.brand) && t.includes(first))
      || (brands.includes(r.brand) && words.some((w) => c.startsWith(w)))
      // 이름 대부분(70% 이상, 5글자 이상)이 그대로 들어 있으면(예: "모짜렐라인더버거" → 모짜렐라 인 더 버거 베이컨)
      || (c.length >= 6 && lcs(t, c) >= Math.max(5, Math.ceil(c.length * 0.7)));
    // 다른 가게 이름이 메뉴 이름의 일부일 때만 통과(예: "bbq" → 맘스터치 BBQ플래터피자)
    if (!hit || (other && !OTHER.some((w) => c.includes(w) && t.includes(c)))) return false;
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
  // 브랜드를 말했으면 그 브랜드 메뉴 전체를 넘긴다(맞춘 것 먼저). 별명·줄임말("롱버거")은
  // 글자 비교로 다 못 잡으니, 메뉴판을 통째로 주고 AI가 고르게 한다. 브랜드당 최대 ~6KB.
  if (brands.length) {
    const rest = ROWS.filter((r) => brands.includes(r.brand) && !hits.includes(r));
    return [...hits, ...rest];
  }
  return hits.slice(0, limit);
}

/** AI에게 넘길 표 텍스트 (줄: 브랜드 이름 | g | kcal | 단백질 | 당류) */
export function foodTableText(rows: FoodRow[]): string {
  if (!rows.length) return '';
  const lines = rows.map((r) => `${r.brand} ${r.name}|${r.g}|${r.kcal}|${r.protein}|${r.sugar}`);
  return `[공식 영양정보표 — 줄 형식: 브랜드 메뉴|중량g|kcal|단백질g|당류g. 브랜드 메뉴판 전체가 올 수 있으니, 먹은 메뉴와 같은 메뉴(별명·줄임말이면 가장 가까운 공식 메뉴)를 골라 그 값을 그대로 써. 표에 정말 없는 메뉴만 직접 추정. 탄수화물·지방은 표에 없으니 kcal·단백질·당류에 맞게 채워(탄수×4+지방×9 = kcal−단백질×4). "100g당"인 치킨은 먹은 무게로 환산. 사이즈(M/L, 중/대, 조각 수)가 맞는 줄을 골라.]\n${lines.join('\n')}`;
}
