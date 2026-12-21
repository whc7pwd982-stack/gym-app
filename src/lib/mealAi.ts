import { foodTableText, matchFoods, type FoodRow } from './foodTable';
import type { Part } from './ai';
import type { MealItem } from '../types';

/** 식단 분석(사진·메모 → 음식별 칼로리). 앱과 테스트 스크립트(scripts/live-meals.ts)가 같이 쓴다 */
export type AskFn = (parts: Part[], opts: { system: string; schema: object; temperature: number }) => Promise<string>;
export type MealPhoto = { mimeType: string; data: string };

export const MEAL_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING', description: '이 식사를 한 줄로. 프랜차이즈·브랜드 음식이면 브랜드 이름을 꼭 앞에 (예: 제육볶음 정식, 맘스터치 싸이버거 세트)' },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' }, amount: { type: 'STRING', description: '먹는 부분 양, g 포함 (예: 밥 1공기 210g, 닭고기 살 120g). 성분표나 공식 제품 정보로 계산했으면 앞에 붙여 (예: 성분표 기준 300g, 제품 정보 기준 1개 230g)' },
          kcal: { type: 'NUMBER' }, protein: { type: 'NUMBER' }, carbs: { type: 'NUMBER' }, fat: { type: 'NUMBER' },
        },
        required: ['name', 'amount', 'kcal', 'protein', 'carbs', 'fat'],
      },
    },
  },
  required: ['title', 'items'],
};

export const SYSTEM = `너는 한국 음식에 밝은 영양사야. 사진(과 메모)을 보고 음식별로 "실제로 먹는 부분"의 양을 추정하고 칼로리(kcal), 단백질·탄수화물·지방(g)을 계산해.
성분표가 보이면(가장 우선)
- 포장지 영양성분표가 사진에 보이면 짐작하지 말고 표에 적힌 숫자를 그대로 써.
- 먼저 기준을 확인해: "100g당", "1회 제공량(OOg)당", "총 내용량(OOg)당". 그다음 실제 먹은 양에 맞춰 환산해.
  · 예: 100g당 250kcal, 총 내용량 300g, 메모 없음 → 한 봉지를 다 먹은 걸로 750kcal.
  · 예: 1회 제공량 30g당 150kcal, 총 90g(3회분), 메모 "반 먹음" → 45g, 225kcal.
- 메모에 "반", "2개", "3명이서 나눔" 같은 양 정보가 있으면 그만큼 곱하거나 나눠.
- 숫자가 흐려서 안 읽히는 칸만 일반 값으로 채워.
제품·브랜드 음식
- 메시지에 [공식 영양정보표]가 붙어 있으면 그 메뉴는 표의 값이 최우선이야(검색·짐작보다 먼저).
- 표에 없는 제품·브랜드·프랜차이즈 메뉴(예: CU 도시락, 스타벅스 라떼, 프로틴바)는 네가 아는 공식 영양정보나 비슷한 제품 값으로 추정해. 검색은 못 해.
- 음식 이름만 있어도 절대 거절하지 마. 정보가 부족하면 가장 흔한 1인분 기준으로 추정해서 항목을 채워(양에 "추정"이라고 적기). 음식이 아닌 것만 items를 빈 배열로.
- 세트 메뉴는 구성품을 각각 항목으로 나눠서 따로 찾아(버거, 사이드, 음료). 제로 음료는 0~5kcal.
- 공식 영양정보는 그 값을 그대로 써. 아래 '양 추정' 규칙(뼈 무게 빼기, 1인분 나누기 등)으로 줄이지 마.
- 못 찾으면 비슷한 일반 음식 기준으로 짐작해.
양 추정(성분표·제품 정보가 없을 때)
- 식품의약품안전처 식품영양성분 DB의 한국 음식 1인분(1회 제공량) 값을 기준으로 삼아. 일부러 넉넉하게도, 적게도 잡지 말고 가장 그럴듯한 값으로.
- 뼈·껍데기·국물 속 건더기 아닌 부분은 빼고 먹는 살코기 무게로 계산해. 뼈 있는 고기(닭볶음탕, 갈비, 감자탕, 치킨 등)는 보이는 무게의 절반 정도만 살코기야.
- 찌개·탕·전골·볶음처럼 냄비나 큰 접시에 나와 여럿이 나눠 먹는 음식은 1인분만 계산해. 메모에 몇 명이 먹었는지 있으면 나눠.
- 국물 요리는 국물을 다 마셨다고 가정하지 말고, 건더기 위주로. 국물 열량은 소량만.
- 감자·당면·떡·채소 같은 부재료는 고기와 따로 항목으로 나눠.
- 조리 기름·양념은 포함하되 한국 일반 조리법 수준으로.
- 메모에 양이나 음식 정보가 있으면 무조건 그걸 우선해.
- 사진에 안 보이고 메모에도 없는 재료는 넣지 마.
참고 기준 (먹는 부분, 1인분 대략)
- 닭볶음탕 1인분: 닭고기 살 약 100~130g(단백질 약 25~30g), 감자·당근 포함 약 350~450kcal
- 밥 1공기 210g: 약 310kcal, 단백질 6g / 닭가슴살 100g: 단백질 23g / 삼겹살 100g: 단백질 약 17g, 지방 약 30g / 계란 1개: 단백질 6g / 찐 고구마 100g: 약 130kcal, 탄수 31g(150g이면 약 195kcal) / 바나나 1개 120g: 약 105kcal
점검
- 각 항목마다 단백질×4 + 탄수화물×4 + 지방×9 가 kcal와 대략(±15%) 맞는지 확인하고, 안 맞으면 고쳐.
- 고기 100g당 단백질이 30g을 넘으면 거의 틀린 값이야(익힌 살코기도 보통 20~30g).
- 음식이 아니면 items를 빈 배열로. 이름·양은 한국어로 짧게, 양에는 g을 꼭 적어.`;

/**
 * 사진일 때만 덧붙이는 양 재기 규칙.
 * 2026-12-21 무게를 잰 사진 20장(Nutrition5k) 비교: 없을 때 평균 오차 26% → 있을 때 17%.
 * 생각 수준을 medium으로 올린 것은 19%로 더 낫지 않아서 안 씀.
 */
const PHOTO_RULES = `

사진에서 양 재기(성분표·공식표·메모에 양이 없을 때. 위 규칙과 다르면 여기가 우선)
먼저 look에 크기 단서와 음식별 넓이·높이·개수를 적고, 그걸로 g을 정한 다음 kcal를 계산해.
1. 크기 단서: 보통 큰 접시 지름 26~28cm, 밥공기 지름 11~12cm, 숟가락 길이 약 20cm, 젓가락 약 23cm.
2. 셀 수 있으면 보이는 개수를 세서 1개 무게를 곱해(김밥 1줄 = 8~10조각, 약 230g·450kcal / 아몬드 1알 1.2g / 방울토마토 1개 15g). 겹쳐서 가려진 것도 넣어.
3. 못 세면 넓이 × 쌓인 높이로 부피를 잡아 g으로 바꿔. 위에서 찍은 사진은 높이가 안 보여서 실제보다 적게 잡기 쉬우니 주의해. 무조건 100g, 50g 같은 습관적인 숫자로 적지 마.
4. 혼자 먹는 접시는 담긴 양 전부를 계산해(1인분으로 깎지 마). 여럿이 먹는 냄비·불판만 1인분.
5. 기름·드레싱은 눈에 안 띄어도 넣어: 드레싱에 버무린 샐러드, 볶음, 윤기 나는 구이는 기름양을 따로 추정해 항목으로 적어. 아무것도 안 뿌린 생채소·과일·찐 음식은 넣지 마.
6. 흰 덩어리는 단면과 결을 보고 구별해: 달걀흰자(매끈하고 불규칙하게 찢어짐, 100g 52kcal 단백질 11g), 두부(각지고 고움), 닭고기(결이 있음), 치즈(녹거나 윤기).
7. 익힌 고기는 물이 빠져 진해: 익힌 닭가슴살 100g 약 165kcal 단백질 31g, 익힌 살코기 소·돼지 100g 약 200~250kcal 단백질 26~28g.`;

const PHOTO_SCHEMA = {
  ...MEAL_SCHEMA,
  properties: { look: { type: 'STRING', description: '크기 단서, 음식별 넓이·높이·개수를 짧게' }, ...MEAL_SCHEMA.properties },
  required: ['look', ...MEAL_SCHEMA.required],
  propertyOrdering: ['look', 'title', 'items'],
};
/** 가끔 ```json 으로 감싸서 오므로 { … } 부분만 꺼내서 읽는다 */
function parseJson(t: string) {
  try { return JSON.parse(t); } catch { /* 아래에서 다시 */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('AI 답을 읽지 못했어요. 다시 해 주세요');
  return JSON.parse(t.slice(a, b + 1));
}

export async function analyzeMeal(memo: string, ph: MealPhoto | null, ask: AskFn): Promise<{ title: string; items: MealItem[]; table: FoodRow[] }> {
  // 프랜차이즈·보충제는 앱에 넣어 둔 공식 영양정보표를 먼저 붙인다(메모에 이름이 있으면)
  const ask1 = async (rows: FoodRow[]) => {
    const table = foodTableText(rows);
    const parts = [
      ...(ph ? [{ inlineData: { mimeType: ph.mimeType, data: ph.data } }] : []),
      { text: `${memo ? `메모: ${memo}` : '사진 속 음식을 분석해 줘.'}${table ? `\n\n${table}` : ''}` },
    ];
    return parseJson(await ask(parts, ph
      ? { system: SYSTEM + PHOTO_RULES, schema: PHOTO_SCHEMA, temperature: 0.2 }
      : { system: SYSTEM, schema: MEAL_SCHEMA, temperature: 0.2 })) as { title: string; items: MealItem[] };
  };
  // (검색은 서버에서 꺼져 있다. 검색 모드로 부르면 답 형식이 강제되지 않아 가끔 음식 목록이 빠진 채 와서 끔)
  const first = matchFoods(memo);
  let r = await ask1(first);
  // 표를 붙였는데 빈 답이면, 표 없이 한 번 더(표 때문에 헷갈렸을 수 있음)
  if (!r.items?.length && first.length) r = await ask1([]);
  // 사진만 보고 AI가 "맘스터치 싸이버거"처럼 알아낸 경우 → 표에 있는 메뉴면 그 값으로 한 번 더.
  // 두 번째 답이 비거나 실패하면 첫 답을 그대로 쓴다
  if (r.items?.length) {
    const seen = new Set(first.map((x) => x.brand + x.name));
    const more = matchFoods(`${memo} ${r.title} ${r.items.map((i) => `${i.name} ${i.amount ?? ''}`).join(' ')}`);
    if (more.some((x) => !seen.has(x.brand + x.name))) {
      const r2 = await ask1(more).catch(() => null);
      if (r2?.items?.length) r = r2;
    }
  }
  return { ...r, table: first };
}
