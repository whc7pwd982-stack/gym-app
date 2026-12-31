import { useRef, useState } from 'react';

const BASE = `${import.meta.env.BASE_URL}motion/`;

/** 종목 동작 영상. 열 때만 받고(미리 저장하지 않음), 영상이 없거나 못 받으면 자리를 비운다 */
export function MotionClip({ id, name }: { id: string; name: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  if (failed || !/^ex\d+$/.test(id)) return null;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
  };
  return (
    <figure className="motion-clip">
      <video ref={ref} src={`${BASE}${id}.mp4`} poster={`${BASE}${id}.jpg`} autoPlay={!still} loop muted playsInline
        preload={still ? 'none' : 'auto'} disablePictureInPicture onClick={toggle} onError={() => setFailed(true)} aria-label={`${name} 동작 영상`} />
      <figcaption><span><i className="p" />주로 씀</span><span><i className="s" />보조</span><span className="grow" /><span>누르면 멈춤</span></figcaption>
    </figure>
  );
}
