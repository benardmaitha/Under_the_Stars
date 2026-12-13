import { useEffect, useRef, useState } from "react";

const SEEN = "uts_xmas_2026";
/** Christmas welcome: shows once per visit between 1 Dec 2026 and 6 Jan 2027. Add ?welcome=1 to the URL to preview any time. */
function shouldShow() {
  try {
    if (new URLSearchParams(location.search).has("welcome")) return true;
    if (sessionStorage.getItem(SEEN)) return false;
    const t = Date.now();
    return t >= new Date("2026-12-01T00:00:00+03:00").getTime() && t < new Date("2027-01-07T00:00:00+03:00").getTime();
  } catch {
    return false;
  }
}

function Snow() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const ctx = c.getContext("2d")!;
    let w = 0, h = 0, raf = 0;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const flakes = Array.from({ length: 110 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 2.6 + 0.6, v: Math.random() * 0.5 + 0.25, d: Math.random() * Math.PI * 2 }));
    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = c.clientWidth; h = c.clientHeight;
      c.width = w * dpr; c.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "rgba(255,255,255,.9)";
      for (const f of flakes) {
        if (!calm) { f.y += (f.v * 1.4) / h * 60; f.d += 0.015; f.x += Math.sin(f.d) * 0.0006; if (f.y > 1.02) { f.y = -0.02; f.x = Math.random(); } }
        ctx.globalAlpha = 0.35 + f.r / 4;
        ctx.beginPath(); ctx.arc(f.x * w, f.y * h, f.r, 0, 6.3); ctx.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    size(); draw();
    window.addEventListener("resize", size);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", size); };
  }, []);
  return <canvas ref={ref} className="xm-snow" aria-hidden="true" />;
}

const BULBS = ["#ff4d4d", "#ffd638", "#3ddc97", "#4dc3ff", "#ff7ad9"];

export default function Welcome() {
  const [show, setShow] = useState(shouldShow);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!show) return;
    document.body.style.overflow = "hidden";
    const auto = window.setTimeout(close, 16000);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", esc);
    return () => { document.body.style.overflow = ""; clearTimeout(auto); window.removeEventListener("keydown", esc); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show]);
  function close() {
    try { sessionStorage.setItem(SEEN, "1"); } catch { /* ignore */ }
    setLeaving(true);
    window.setTimeout(() => { setShow(false); document.body.style.overflow = ""; }, 700);
  }
  if (!show) return null;
  return (
    <div className={`xm ${leaving ? "leaving" : ""}`} role="dialog" aria-label="Merry Christmas from Under The Stars" onClick={close}>
      <div className="xm-stars" aria-hidden="true" />
      <i className="xm-shoot s1" /><i className="xm-shoot s2" /><i className="xm-shoot s3" />
      <div className="xm-moon" aria-hidden="true"><span /></div>
      <Snow />

      <div className="xm-lights" aria-hidden="true">
        {Array.from({ length: 28 }, (_, i) => (
          <b key={i} style={{ ["--c" as string]: BULBS[i % BULBS.length], ["--d" as string]: `${(i % 7) * 0.22}s` }} />
        ))}
      </div>

      <div className="xm-ball" aria-hidden="true">
        <i className="xm-string" />
        <div className="xm-disco"><em /><em /><em /><u>✦</u></div>
      </div>

      <div className="xm-card" onClick={(e) => e.stopPropagation()}>
        <img src={`${import.meta.env.BASE_URL}brand/uts-logo.png`} alt="Under The Stars" className="xm-logo" />
        <p className="xm-kicker">✦ Season’s greetings from the coast ✦</p>
        <h1>
          <span>Merry</span>
          <strong>Christmas</strong>
        </h1>
        <p className="xm-copy">
          Thank you for dancing under the stars with us this year. May your nights be loud, your people be close and your Christmas
          glow brighter than the dance floor.
        </p>
        <button className="xm-go" onClick={close}>Enter the night <span>→</span></button>
        <small className="xm-skip">tap anywhere to skip</small>
      </div>
    </div>
  );
}
