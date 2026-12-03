import { useLiveQuery } from 'dexie-react-hooks';
import { Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { db } from '../db';
import { AI_KEY, askGemini, saveAiConfig, type AiConfig } from '../lib/ai';
import { toast } from './ui';

/** 프로필: AI 중계 서버 주소·암호 (이 기기에만 저장) */
export function AiSettings() {
  const row = useLiveQuery(() => db.kv.get(AI_KEY), []);
  const cur = row?.value as AiConfig | undefined;
  const [url, setUrl] = useState('');
  const [pass, setPass] = useState('');
  const [testing, setTesting] = useState(false);
  useEffect(() => { setUrl(cur?.url ?? ''); setPass(cur?.pass ?? ''); }, [cur?.url, cur?.pass]);
  const dirty = url.trim() !== (cur?.url ?? '') || pass !== (cur?.pass ?? '');

  const save = async () => {
    if (!url.trim() && !pass) { await saveAiConfig(null); toast('AI 연결을 지웠어요'); return; }
    if (!/^https:\/\//.test(url.trim())) { toast('서버 주소는 https:// 로 시작해야 해요'); return; }
    if (!pass) { toast('암호를 넣어 주세요'); return; }
    await saveAiConfig({ url, pass });
    toast('저장했어요');
  };
  const test = async () => {
    setTesting(true);
    try {
      const t = await askGemini([{ text: '연결 확인이야. "연결됐어요" 라고만 답해.' }], { temperature: 0 });
      toast(`AI 응답: ${t.trim().slice(0, 30)}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : '연결 실패');
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      <div className="section-label">AI 연결</div>
      <section className="card">
        <div className="row" style={{ gap: 10, marginBottom: 12 }}>
          <span className="icon-tile"><Sparkles size={18} /></span>
          <p className="tiny muted grow" style={{ margin: 0 }}>식단 사진 칼로리 계산과 AI 코치에 써요. 주소·암호는 이 폰에만 저장되고 백업 파일에는 들어가지 않아요.</p>
        </div>
        <div className="field"><span className="field-label">서버 주소</span>
          <input className="input" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="https://….workers.dev" value={url} onChange={(e) => setUrl(e.target.value)} />
        </div>
        <div className="field"><span className="field-label">암호</span>
          <input className="input" type="password" autoCapitalize="off" autoCorrect="off" value={pass} onChange={(e) => setPass(e.target.value)} />
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn primary sm grow" disabled={!dirty} onClick={save}>저장</button>
          <button className="btn sm grow" disabled={!cur || dirty || testing} onClick={test}>{testing ? '확인 중…' : '연결 확인'}</button>
        </div>
      </section>
    </>
  );
}
