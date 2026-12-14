import { useEffect, useState } from "react";

const SEEN = "uts_xmas_2026";
/** A small, quiet seasonal note (bottom-left). Shows once per visit from 1 Dec 2026 to 6 Jan 2027. Preview any time with ?welcome=1 */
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

export default function Welcome() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!shouldShow()) return;
    const open = window.setTimeout(() => setShow(true), 1800);
    return () => clearTimeout(open);
  }, []);
  useEffect(() => {
    if (!show) return;
    const t = window.setTimeout(close, 14000);
    return () => clearTimeout(t);
  }, [show]);
  function close() {
    try { sessionStorage.setItem(SEEN, "1"); } catch { /* ignore */ }
    setShow(false);
  }
  if (!show) return null;
  return (
    <aside className="xm-note" role="status">
      <span className="xm-star" aria-hidden="true">✦</span>
      <p>
        <b>Merry Christmas from Under The Stars.</b>
        <br />
        Thank you for dancing with us this year. Wishing you a bright festive season.
      </p>
      <button onClick={close} aria-label="Dismiss message">×</button>
    </aside>
  );
}
