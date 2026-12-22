import { useEffect, useState } from "react";
import { IconCopy, IconQrcode } from "@tabler/icons-react";

function JoinQr({ url, code }: { url: string; code: string }) {
  const [qr, setQr] = useState<{ url: string; image: string }>();

  useEffect(() => {
    let active = true;
    import("qrcode").then(({ default: QRCode }) => QRCode.toDataURL(url, {
      width: 360, margin: 4, color: { dark: "#1e293b", light: "#ffffff" },
    })).then((image) => {
      if (active) setQr({ url, image });
    }).catch(() => {});
    return () => { active = false; };
  }, [url]);

  return qr?.url === url ? <img src={qr.image} width={360} height={360} alt={`QR-Code zum Beitritt in Raum ${code}`} /> : null;
}

export function InvitationDetails({ code, joinPath, copyLink = false }: { code?: string; joinPath?: string; copyLink?: boolean }) {
  const [copy, setCopy] = useState("");
  const url = new URL(joinPath ?? (code ? `/join/${code}` : "/join"), window.location.origin).href;

  async function copyInvitation() {
    try {
      await navigator.clipboard.writeText(url);
      setCopy("Link kopiert");
    } catch {
      setCopy("Kopiere den angezeigten Link manuell.");
    }
  }

  return <div className="invite invite-grid">
    <div className="invite-qr">
      {code ? <JoinQr url={url} code={code} /> : <IconQrcode size={72} stroke={1.3} aria-hidden="true" />}
    </div>
    <div>
      <p>{joinPath ? "Öffne den Link oder scanne den QR-Code, um an der Umfrage teilzunehmen."
        : code ? "Scanne den QR-Code oder gib diesen Raumcode ein." : "Der Raumcode und der QR-Code erscheinen während der Sitzung."}</p>
      {code ? <>
        <strong className="big-code">{code}</strong>
        <a className="invite-url" href={url}>{url}</a>
        {copyLink && <button className="button outline small" onClick={() => void copyInvitation()}>
          <IconCopy size={15} aria-hidden="true" /> Link kopieren
        </button>}
        {copy && <small className="copy-status" role="status">{copy}</small>}
      </> : <strong className="big-code" aria-hidden="true">······</strong>}
    </div>
  </div>;
}
