/**
 * 음성 대화: 마이크로 듣기 → 말이 끝난 걸 알아채기 → WAV로 만들기, 그리고 답을 소리 내어 읽기.
 * 아이폰 홈 화면 앱에서는 브라우저의 음성 인식을 믿을 수 없어서, 소리를 그대로 AI에 보내 알아듣게 한다.
 * 소리는 보내는 동안만 메모리에 있고 저장하지 않는다.
 */
export const RATE = 16000;

/** 말의 시작과 끝을 찾는다. 헬스장 음악처럼 계속 나는 소리에는 기준을 맞춰 올린다 */
export class Vad {
  private floor = -1; private voiced = 0; private quiet = 0; private time = 0; private run = 0;
  speaking = false;
  private o = { maxMs: 20000, waitMs: 8000, endMs: 1200, startMs: 160, minMs: 240 };
  /** rms: 이 조각의 크기, ms: 조각 길이. none = 아무 말 없음, end = 말이 끝남 */
  push(rms: number, ms: number): 'wait' | 'speech' | 'end' | 'none' {
    this.time += ms;
    if (this.floor < 0) this.floor = Math.min(rms, 0.02);
    const on = rms > Math.max(0.012, this.floor * (this.speaking ? 1.8 : 2.5));
    if (!this.speaking) {
      this.run = on ? this.run + ms : 0;
      // 조용해지면 바로, 시끄러워지면 천천히 기준을 옮긴다
      this.floor += (rms - this.floor) * (rms < this.floor ? 0.3 : 0.04);
      if (this.run >= this.o.startMs) { this.speaking = true; this.voiced = this.run; this.quiet = 0; this.time = this.run; return 'speech'; }
      return this.time >= this.o.waitMs ? 'none' : 'wait';
    }
    if (on) { this.voiced += ms; this.quiet = 0; } else this.quiet += ms;
    if (this.quiet >= this.o.endMs) {
      if (this.voiced >= this.o.minMs) return 'end';
      this.speaking = false; this.run = 0; this.time = 0; // 툭 하는 소리였다 → 다시 기다린다
      return 'wait';
    }
    return this.time >= this.o.maxMs ? 'end' : 'speech';
  }
}

/** 여러 조각을 16kHz로 줄여 WAV(base64)로 */
export function toWav(chunks: Float32Array[], rate: number): string {
  const len = chunks.reduce((a, c) => a + c.length, 0), all = new Float32Array(len);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  const step = Math.max(1, rate / RATE), out = rate < RATE ? rate : RATE, n = Math.floor(len / step);
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, out, true); v.setUint32(28, out * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * step), b = Math.max(a + 1, Math.min(len, Math.floor((i + 1) * step)));
    let s = 0;
    for (let k = a; k < b; k++) s += all[k];
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s / (b - a))) * 32767, true);
  }
  const bytes = new Uint8Array(v.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export interface Voice {
  /** 한마디를 듣는다. 아무 말이 없으면 null */
  listen(onLevel?: (v: number) => void): Promise<string | null>;
  /** 말이 끝났다고 직접 알린다(시끄러워서 끝을 못 알아챌 때) */
  endNow(): void;
  /** 듣던 걸 버리고 멈춘다(손으로 다른 걸 눌렀을 때) */
  drop(): void;
  speak(text: string): Promise<void>;
  /** 읽어 주는 걸 멈춘다 */
  hush(): void;
  close(): void;
}

export const canVoice = () => !!navigator.mediaDevices?.getUserMedia && !!(window.AudioContext ?? (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext);

/** 꼭 버튼을 누른 순간에 부른다(아이폰은 그때만 소리를 허락한다). onLost: 전화 등으로 마이크가 끊겼을 때 */
export async function openVoice(onLost: () => void): Promise<Voice> {
  const synth = window.speechSynthesis as SpeechSynthesis | undefined;
  // 빈 말을 한 번 읽어 두면 나중에 AI 답이 왔을 때도 읽을 수 있다
  try { synth?.cancel(); const u = new SpeechSynthesisUtterance(' '); u.volume = 0; synth?.speak(u); } catch { /* 소리 없이 글로만 */ }
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  void ctx.resume().catch(() => {});
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    void ctx.close().catch(() => {});
    const n = (e as DOMException)?.name;
    throw new Error(n === 'NotAllowedError' ? '마이크를 쓸 수 없어요. 아이폰 설정에서 이 앱(또는 브라우저)의 마이크를 허용해 주세요' : n === 'NotFoundError' ? '마이크를 찾지 못했어요' : '마이크를 켜지 못했어요. 다시 눌러 주세요');
  }
  let closed = false;
  const track = stream.getAudioTracks()[0];
  let src: MediaStreamAudioSourceNode, node: ScriptProcessorNode, mute: GainNode;
  try {
    src = ctx.createMediaStreamSource(stream);
    node = ctx.createScriptProcessor(2048, 1, 1);
    mute = ctx.createGain(); mute.gain.value = 0;
    src.connect(node); node.connect(mute); mute.connect(ctx.destination);
  } catch {
    // 여기서 실패하면 마이크가 켜진 채로 남지 않게 바로 끈다
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close().catch(() => {});
    throw new Error('마이크를 켜지 못했어요. 다시 눌러 주세요');
  }
  let onChunk: ((c: Float32Array) => void) | null = null;
  let finish: ((r: string | null) => void) | null = null, endNow: (() => void) | null = null;
  node.onaudioprocess = (e) => onChunk?.(new Float32Array(e.inputBuffer.getChannelData(0)));
  let wakeSpeak: (() => void) | null = null, gen = 0;
  const lost = () => { if (!closed) onLost(); };
  track.addEventListener('ended', lost);

  const hush = () => { synth?.cancel(); wakeSpeak?.(); };
  return {
    async listen(onLevel) {
      hush();
      if (closed) return null;
      const my = ++gen;
      track.enabled = true;
      // 전화 뒤에는 다시 켜는 게 안 끝날 수 있어서 잠깐만 기다린다(그래도 안 켜지면 아래에서 끊긴 걸로 처리)
      if (ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
      if (closed || my !== gen) return null;
      return new Promise<string | null>((done) => {
        const vad = new Vad(), chunks: Float32Array[] = [];
        const ms = (2048 / ctx.sampleRate) * 1000, pre = Math.ceil(450 / ms);
        // 전화가 오거나 해서 소리가 안 들어오면 갇히지 않게
        const guard = setTimeout(() => { finish?.(null); lost(); }, 32000);
        let dead = setTimeout(() => { finish?.(null); lost(); }, 4000);
        finish = (r) => { clearTimeout(guard); clearTimeout(dead); onChunk = null; finish = null; endNow = null; onLevel?.(0); done(r); };
        endNow = () => finish?.(chunks.length ? toWav(chunks, ctx.sampleRate) : null);
        onChunk = (c) => {
          clearTimeout(dead); dead = setTimeout(() => { finish?.(null); lost(); }, 4000);
          let s = 0;
          for (let i = 0; i < c.length; i++) s += c[i] * c[i];
          const rms = Math.sqrt(s / c.length);
          onLevel?.(Math.min(1, rms * 9));
          chunks.push(c);
          const r = vad.push(rms, ms);
          if (!vad.speaking && chunks.length > pre) chunks.shift(); // 말 시작 직전까지만 남긴다
          if (r === 'none') finish?.(null);
          else if (r === 'end') finish?.(toWav(chunks, ctx.sampleRate));
        };
      });
    },
    endNow: () => endNow?.(),
    drop: () => { gen++; finish?.(null); },
    speak(text) {
      // 내 목소리(읽어 주는 소리)를 다시 듣지 않게 마이크를 끈다
      track.enabled = false;
      if (!synth || closed) return Promise.resolve();
      return new Promise<void>((done) => {
        const u = new SpeechSynthesisUtterance(text.replace(/×/g, ' ').replace(/[‘’"']/g, ''));
        u.lang = 'ko-KR'; u.rate = 1.08;
        const ko = synth.getVoices().find((v) => v.lang.replace('_', '-').startsWith('ko'));
        if (ko) u.voice = ko;
        const t0 = Date.now();
        let started = false, over = false;
        const end = () => { if (over) return; over = true; clearInterval(poll); wakeSpeak = null; setTimeout(done, 250); }; // 울림이 가라앉을 틈
        // 아이폰은 끝났다는 신호를 빼먹을 때가 있어서 직접 살펴본다
        const poll = setInterval(() => {
          if (synth.speaking) started = true;
          const t = Date.now() - t0;
          if ((started && !synth.speaking && !synth.pending) || (!started && t > 2500) || t > 4000 + text.length * 260) { if (t > 2500 && !started) synth.cancel(); end(); }
        }, 150);
        u.onend = end; u.onerror = end;
        wakeSpeak = end;
        synth.cancel();
        synth.speak(u);
      });
    },
    hush,
    close() {
      if (closed) return;
      closed = true;
      hush(); finish?.(null);
      track.removeEventListener('ended', lost);
      stream.getTracks().forEach((t) => t.stop());
      node.onaudioprocess = null;
      try { src.disconnect(); node.disconnect(); mute.disconnect(); } catch { /* 이미 끊김 */ }
      void ctx.close().catch(() => {});
    },
  };
}
