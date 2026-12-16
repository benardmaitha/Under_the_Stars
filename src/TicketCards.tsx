import { useEffect, useState } from "react";
import QRCode from "qrcode";

export type TicketRow = { code: string; label: string; typeName: string; used: boolean };

function Qr({ code }: { code: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    QRCode.toDataURL(code, { margin: 1, width: 320, errorCorrectionLevel: "M" }).then((u) => setSrc(u || `/api/qr/${code}.png`)).catch(() => setSrc(`/api/qr/${code}.png`));
  }, [code]);
  return src ? <img src={src} alt={`QR code ${code}`} /> : <div className="qr-wait" />;
}

export function TicketCards({ tickets, event, buyer }: { tickets: TicketRow[]; event: { title: string; dateText: string; venue: string; city: string; image?: string } | null; buyer: string }) {
  return (
    <div className="tk-list">
      {tickets.map((t, i) => (
        <article className={`tk-card ${t.used ? "used" : ""}`} key={t.code}>
          <div className="tk-top">
            <span>✦ UNDER THE STARS</span>
            <b>
              {i + 1}/{tickets.length}
            </b>
          </div>
          {event?.image && <img className="tk-poster" src={event.image} alt="" />}
          <h3>{event?.title}</h3>
          <p className="tk-meta">
            {event?.dateText} · {event?.venue}, {event?.city}
          </p>
          <div className="tk-qr">
            <Qr code={t.code} />
            {t.used && <span className="tk-stamp">USED</span>}
          </div>
          <div className="tk-code">{t.label}</div>
          <div className="tk-foot">
            <span>{t.typeName}</span>
            <span>{buyer}</span>
          </div>
        </article>
      ))}
    </div>
  );
}
