/**
 * 슈퍼세트: 같은 group 값을 가진 종목이 "연달아" 붙어 있으면 한 묶음.
 * 묶음마다 A, B, C… 글자를 붙이고 안에서는 A1, A2 순서. 2개 이상일 때만 묶음으로 본다.
 */
export interface SsInfo { label: string; letter: string; first: boolean; last: boolean; size: number }

export function supersetInfo<T extends { group?: string }>(items: T[]): (SsInfo | null)[] {
  const out: (SsInfo | null)[] = items.map(() => null);
  let letter = 0;
  for (let i = 0; i < items.length;) {
    const g = items[i].group;
    let j = i + 1;
    if (g) while (j < items.length && items[j].group === g) j++;
    if (g && j - i >= 2) {
      const L = String.fromCharCode(65 + (letter++ % 26));
      for (let k = i; k < j; k++) out[k] = { label: `${L}${k - i + 1}`, letter: L, first: k === i, last: k === j - 1, size: j - i };
    }
    i = g ? j : i + 1;
  }
  return out;
}

/** 고른 종목들을 첫 번째 고른 자리로 모아 한 묶음으로 만든다 */
export function groupItems<T extends { uid: string; group?: string }>(items: T[], uids: Set<string>, gid: string): T[] {
  const firstIdx = items.findIndex((x) => uids.has(x.uid));
  if (firstIdx < 0) return items;
  const picked = items.filter((x) => uids.has(x.uid)).map((x) => ({ ...x, group: gid }));
  const rest = items.filter((x) => !uids.has(x.uid));
  const at = items.slice(0, firstIdx).filter((x) => !uids.has(x.uid)).length;
  return cleanGroups([...rest.slice(0, at), ...picked, ...rest.slice(at)]);
}

/** 묶음 풀기 */
export function ungroup<T extends { group?: string }>(items: T[], gid: string): T[] {
  return items.map((x) => (x.group === gid ? { ...x, group: undefined } : x));
}

/** 혼자 남은 묶음 표시는 지운다 */
export function cleanGroups<T extends { group?: string }>(items: T[]): T[] {
  const info = supersetInfo(items);
  return items.map((x, i) => (x.group && !info[i] ? { ...x, group: undefined } : x));
}
