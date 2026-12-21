/**
 * 새 버전 확인. 서비스 워커는 새 버전을 뒤에서 조용히 받아 두기만 하고 열려 있는 화면은 옛 버전 그대로라서,
 * "더 받을 게 없다"로 최신을 판단하면 틀린다. 그래서 서버의 version.json과 지금 화면의 버전을 직접 비교한다.
 */
export type UpdateResult = 'latest' | 'offline' | 'spreading' | 'reloading';

/** 받고 있는 새 버전이 켜질 때까지 기다린다(최대 ms) */
async function settle(reg: ServiceWorkerRegistration, ms: number) {
  const w = reg.installing ?? reg.waiting;
  if (!w) return;
  await new Promise<void>((done) => {
    const t = setTimeout(done, ms);
    const check = () => { if (w.state === 'activated' || w.state === 'redundant') { clearTimeout(t); done(); } };
    w.addEventListener('statechange', check);
    check();
  });
}

export async function checkUpdate(onDownload: () => void): Promise<UpdateResult> {
  let build: string;
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return 'offline';
    build = (await r.json()).build;
  } catch { return 'offline'; }
  if (build === __BUILD__) return 'latest';
  onDownload();
  const reg = await navigator.serviceWorker?.getRegistration();
  if (reg) {
    await reg.update().catch(() => {});
    await settle(reg, 30000);
  }
  // 다시 열면 나올 화면이 아직 지금과 같은 파일이면, 새로고침해도 그대로다(배포 직후 몇 분)
  const mine = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src.split('/').pop();
  try {
    const html = await (await fetch(`${import.meta.env.BASE_URL}index.html`)).text();
    if (mine && html.includes(mine)) return 'spreading';
  } catch { return 'offline'; }
  location.reload();
  return 'reloading';
}
