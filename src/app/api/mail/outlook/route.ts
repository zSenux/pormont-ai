import { canArea } from "@/lib/rights-shared";
import { currentUser, lockedResponse } from "@/lib/auth/user";
import { BookError } from "@/lib/buchhaltung/docs";
import { MailError } from "@/lib/mail/client";
import { buildEml, draftToMailbox, outlookArea, outlookInput, outlookMail } from "@/lib/mail/outlook";

export const dynamic = "force-dynamic";

// Beleg als Mail für Outlook vorbereiten (nichts wird gesendet):
// ziel=eml → .eml mit PDF-Anhang, die Outlook als neue Mail öffnet; ziel=entwuerfe → Entwurf im Firmenpostfach;
// ziel=dateien → PDF(s) + Mailtext als JSON zum Teilen am Handy (Outlook-App).
const opt = (v: FormDataEntryValue | null) => (typeof v === "string" && v.trim() ? v : undefined);

export async function POST(req: Request) {
  const me = await currentUser();
  if (!me) return Response.json({ error: "Nicht angemeldet." }, { status: 401 });
  // Nur von den eigenen Seiten (Schutz gegen fremde Formulare)
  const origin = req.headers.get("origin");
  const hosts = [req.headers.get("host"), ...(req.headers.get("x-forwarded-host") ?? "").split(",")].map((h) => h?.trim()).filter(Boolean);
  let originHost = "";
  try {
    originHost = origin ? new URL(origin).host : "";
  } catch {}
  if (origin && !hosts.includes(originHost)) return Response.json({ error: "Ungültige Herkunft." }, { status: 403 });
  const locked = await lockedResponse();
  if (locked) return locked;
  const f = await req.formData().catch(() => null);
  if (!f) return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  const p = outlookInput.safeParse({
    art: f.get("art"),
    id: f.get("id"),
    ziel: opt(f.get("ziel")),
    an: opt(f.get("an")),
    cc: opt(f.get("cc")),
    betreff: opt(f.get("betreff")),
    text: opt(f.get("text")),
    xml: f.get("xml") === "on",
  });
  if (!p.success) return Response.json({ error: "Ungültige Anfrage." }, { status: 400 });
  if (!canArea(me, outlookArea(p.data.art))) return Response.json({ error: "Keine Berechtigung." }, { status: 403 });
  try {
    const { mail, name, log } = await outlookMail(p.data, me);
    if (p.data.ziel === "entwuerfe") {
      const r = await draftToMailbox(mail);
      await log(`Mail-Entwurf mit PDF im Postfach abgelegt (an ${mail.to || "–"})`);
      return Response.json({ ok: `Entwurf liegt im Postfach unter „${r.folder}“ – in Outlook öffnen, Text ergänzen und senden.` });
    }
    if (p.data.ziel === "dateien") {
      await log(`PDF zum Teilen geöffnet (an ${mail.to || "–"})`);
      return Response.json(
        { an: mail.to, betreff: mail.subject, text: mail.text, dateien: (mail.attachments ?? []).map((a) => ({ name: a.filename, typ: a.contentType, daten: a.content.toString("base64") })) },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const eml = await buildEml(mail);
    await log(`Mail mit PDF für Outlook vorbereitet (an ${mail.to || "–"})`);
    return new Response(new Uint8Array(eml), {
      headers: {
        "Content-Type": "message/rfc822",
        "Content-Disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_")}.eml"; filename*=UTF-8''${encodeURIComponent(name)}.eml`,
        "X-Dateiname": encodeURIComponent(`${name}.eml`),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof BookError || e instanceof MailError) return Response.json({ error: e.message }, { status: 400 });
    console.error("Outlook-Entwurf", e);
    return Response.json({ error: "Mail konnte nicht vorbereitet werden." }, { status: 500 });
  }
}
