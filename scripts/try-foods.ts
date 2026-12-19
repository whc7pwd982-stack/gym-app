// 문장 몇 개로 매칭 결과 보기: npx tsx scripts/try-foods.ts "더오치세트" "싸이버거"
import { matchFoods } from '../src/lib/foodTable';
for (const q of process.argv.slice(2)) { const m = matchFoods(q); console.log(`${q} → ${m.length}개: ${m.slice(0, 4).map((r) => `${r.brand} ${r.name} ${r.kcal}`).join(', ')}`); }
