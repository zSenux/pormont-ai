"use client";

import { useState } from "react";
import { Check, FileInput, Loader2, Mail } from "lucide-react";

// „In Outlook öffnen“: Beleg-PDF hängt schon an, Empfänger/Betreff/Text kommen aus dem Formular darüber.
// Gesendet wird nichts – der Mensch ergänzt in Outlook noch Text und klickt dort selbst auf „Senden“.
// Windows-App: öffnet die Mail direkt in Outlook. Browser am PC: .eml-Datei (Doppelklick → Outlook).
// Handy: Teilen-Menü mit dem PDF (z. B. Outlook-App). Optional: Entwurf im Firmenpostfach ablegen.

type Desktop = { openMailDraft?: (name: string, bytes: Uint8Array) => Promise<{ ok: boolean; error?: string; how?: string }> };
type Msg = { ok?: string; error?: string } | null;

const desktop = (): Desktop | undefined => (window as unknown as { jarvisDesktop?: Desktop }).jarvisDesktop;
const isPhone = () => /iPhone|iPad|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

async function post(form: FormData) {
  const res = await fetch("/api/mail/outlook", { method: "POST", body: form });
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(j?.error ?? "Mail konnte nicht vorbereitet werden.");
  }
  return res;
}

function formOf(btn: HTMLButtonElement, art: string, id: string, ziel: string) {
  const f = btn.form ? new FormData(btn.form) : new FormData();
  f.set("art", art);
  f.set("id", id);
  f.set("ziel", ziel);
  return f;
}

export function OutlookButtons({ art, id, mailbox }: { art: "beleg" | "mahnung" | "ab"; id: string; mailbox: boolean }) {
  const [busy, setBusy] = useState<"open" | "draft" | null>(null);
  const [msg, setMsg] = useState<Msg>(null);

  async function open(btn: HTMLButtonElement) {
    setBusy("open");
    setMsg(null);
    try {
      const d = desktop();
      if (!d?.openMailDraft && isPhone() && typeof navigator.share === "function") {
        // Handy: PDF über das Teilen-Menü (Outlook-App übernimmt Anhang + Text)
        const r = (await (await post(formOf(btn, art, id, "dateien"))).json()) as { betreff: string; text: string; dateien: { name: string; typ: string; daten: string }[] };
        const files = r.dateien.map((x) => new File([Uint8Array.from(atob(x.daten), (ch) => ch.charCodeAt(0))], x.name, { type: x.typ }));
        if (navigator.canShare?.({ files })) {
          await navigator.share({ files, title: r.betreff, text: r.text }).catch((e: unknown) => {
            if (!(e instanceof DOMException && e.name === "AbortError")) throw e;
          });
          setMsg({ ok: "Teilen geöffnet – Outlook wählen, Text ergänzen und senden." });
          return;
        }
      }
      const res = await post(formOf(btn, art, id, "eml"));
      const name = decodeURIComponent(res.headers.get("X-Dateiname") ?? "Mail.eml");
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (d?.openMailDraft) {
        const r = await d.openMailDraft(name, bytes);
        if (!r.ok) throw new Error(r.error ?? "Outlook konnte nicht geöffnet werden.");
        setMsg({ ok: "Mail ist in Outlook offen – Text ergänzen und dort senden." });
        return;
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: "message/rfc822" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setMsg({ ok: `„${name}“ heruntergeladen – Datei öffnen, dann erscheint die Mail mit PDF in Outlook.` });
    } catch (e) {
      setMsg({ error: e instanceof Error ? e.message : "Fehler." });
    } finally {
      setBusy(null);
    }
  }

  async function draft(btn: HTMLButtonElement) {
    setBusy("draft");
    setMsg(null);
    try {
      const r = (await (await post(formOf(btn, art, id, "entwuerfe"))).json()) as { ok: string };
      setMsg({ ok: r.ok });
    } catch (e) {
      setMsg({ error: e instanceof Error ? e.message : "Fehler." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-1.5 rounded-2xl border border-line p-3">
      <p className="text-sm font-medium">Lieber selbst in Outlook schreiben?</p>
      <p className="text-xs text-steel">Öffnet eine neue Mail mit dem PDF im Anhang und den Angaben von oben. Du ergänzt den Text und sendest in Outlook selbst.</p>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="button" className="btn-secondary" disabled={busy !== null} onClick={(e) => open(e.currentTarget)}>
          {busy === "open" ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />} In Outlook öffnen
        </button>
        {mailbox && (
          <button type="button" className="btn-secondary" disabled={busy !== null} onClick={(e) => draft(e.currentTarget)} title="Legt die Mail mit PDF im Ordner „Entwürfe“ des Firmenpostfachs ab – sichtbar in jedem Outlook (auch neues Outlook und Handy)">
            {busy === "draft" ? <Loader2 className="size-4 animate-spin" /> : <FileInput className="size-4" />} In Outlook-Entwürfe legen
          </button>
        )}
      </div>
      {msg?.error && <p className="text-sm text-bad" role="alert">{msg.error}</p>}
      {msg?.ok && <p className="flex items-start gap-1 text-sm text-ok"><Check className="mt-0.5 size-4 shrink-0" /> {msg.ok}</p>}
    </div>
  );
}
