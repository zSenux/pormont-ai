import "server-only";
import MailComposer from "nodemailer/lib/mail-composer";
import { z } from "zod";
import { db } from "@/lib/db";
import { BookError } from "@/lib/buchhaltung/docs";
import { defaultDocMail, defaultDunningMail, docAttachments, dunningAttachments } from "@/lib/buchhaltung/send";
import { confirmationPdf, defaultConfirmationMail } from "@/lib/buchhaltung/auftragsbestaetigung";
import { DUNNING_LABEL } from "@/lib/buchhaltung/pdf";
import { mailAddress, mailConfig, mailConfigured } from "./config";
import { saveDraft } from "./client";
import { withSignature } from "./signature";
import type { OutgoingMail } from "./types";

// Beleg als fertige Mail in Outlook öffnen: PDF hängt schon an, Empfänger/Betreff/Text sind vorbelegt –
// der Mensch ergänzt noch Text und klickt in Outlook selbst auf „Senden“. Jarvis sendet hier nichts.
// Wege: .eml mit „X-Unsent: 1“ (Outlook öffnet sie als neue, ungesendete Mail) oder Entwurf im Postfach
// (Microsoft 365 / IMAP „Entwürfe“ – erscheint in jedem Outlook, auch im neuen Outlook und am Handy).

export const outlookInput = z.object({
  art: z.enum(["beleg", "mahnung", "ab"]),
  id: z.string().regex(/^[a-z0-9]{10,40}$/),
  ziel: z.enum(["eml", "entwuerfe", "dateien"]).default("eml"),
  an: z.string().trim().max(300).optional(),
  cc: z.string().trim().max(300).optional(),
  betreff: z.string().trim().max(300).optional(),
  text: z.string().trim().max(20000).optional(),
  xml: z.boolean().default(false),
});
export type OutlookInput = z.infer<typeof outlookInput>;

/** Bereich, den man für die jeweilige Art braucht */
export const outlookArea = (art: OutlookInput["art"]) => (art === "ab" ? "auftraege" : "buchhaltung");

const safeName = (s: string) => s.replace(/[^\w.\-äöüÄÖÜß]/g, "_").slice(0, 80);

/** Mail mit Anhängen aus der Datenbank bauen; leere Felder kommen aus der Vorlage */
export async function outlookMail(input: OutlookInput, user: { id: string; name: string }) {
  const i = outlookInput.parse(input);
  let defaults: { an: string; betreff: string; text: string };
  let attachments: NonNullable<OutgoingMail["attachments"]>;
  let name: string;
  let log: (text: string) => Promise<unknown>;
  if (i.art === "beleg") {
    const r = await docAttachments(i.id, i.xml);
    defaults = await defaultDocMail(i.id, user.name);
    attachments = r.attachments;
    name = attachments[0].filename.replace(/\.pdf$/, "");
    log = (text) => db.salesDocEvent.create({ data: { docId: r.d.id, text, userName: user.name } });
  } else if (i.art === "mahnung") {
    const r = await dunningAttachments(i.id);
    defaults = await defaultDunningMail(i.id, user.name);
    attachments = r.attachments;
    name = `${DUNNING_LABEL[r.dn.level]}_${r.dn.doc.number}`;
    log = (text) => db.salesDocEvent.create({ data: { docId: r.dn.doc.id, text: `${DUNNING_LABEL[r.dn.level]}: ${text}`, userName: user.name } });
  } else {
    const r = await confirmationPdf(i.id);
    defaults = await defaultConfirmationMail(i.id, user.name);
    attachments = [{ filename: r.filename, content: r.pdf, contentType: "application/pdf" }];
    name = r.filename.replace(/\.pdf$/, "");
    const quoteId = r.order.quoteId;
    log = (text) => (quoteId ? db.salesDocEvent.create({ data: { docId: quoteId, text: `Auftragsbestätigung ${r.order.number}: ${text}`, userName: user.name } }) : Promise.resolve());
  }
  const mail: OutgoingMail = {
    to: i.an || defaults.an,
    cc: i.cc || undefined,
    subject: i.betreff || defaults.betreff,
    text: i.text || defaults.text,
    attachments,
    signature: "system",
  };
  return { mail, name: safeName(name), log };
}

/** .eml-Datei, die Outlook als neue (ungesendete) Mail öffnet. Ohne Absender – Outlook nimmt das eigene Konto. */
export async function buildEml(m: OutgoingMail): Promise<Buffer> {
  const c = mailConfig();
  const s = await withSignature(m, c ? mailAddress(c) : "");
  return new MailComposer({
    to: s.to || undefined,
    cc: s.cc || undefined,
    subject: s.subject,
    text: s.text,
    html: s.html || undefined,
    attachments: s.attachments?.length ? s.attachments : undefined,
    headers: { "X-Unsent": "1" },
  })
    .compile()
    .build();
}

/** Entwurf im Firmenpostfach ablegen (Ordner „Entwürfe“) */
export async function draftToMailbox(m: OutgoingMail) {
  if (!mailConfigured()) throw new BookError("Das E-Mail-Postfach ist noch nicht verbunden (Einstellungen → Verbindungen).");
  return saveDraft(m);
}
