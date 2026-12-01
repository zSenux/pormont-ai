"use client";

import { Send } from "lucide-react";
import { StateForm } from "@/components/state-form";
import { OutlookButtons } from "@/components/outlook-mail";
import { sendConfirmationAction } from "@/app/actions/auftraege";

type Defaults = { an: string; betreff: string; text: string };

function Fields({ d }: { d: Defaults }) {
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-steel">An<input name="an" type="email" multiple defaultValue={d.an} required className="input mt-0.5" /></label>
        <label className="text-xs text-steel">CC (optional)<input name="cc" type="email" multiple className="input mt-0.5" /></label>
      </div>
      <label className="block text-xs text-steel">Betreff<input name="betreff" defaultValue={d.betreff} required maxLength={300} className="input mt-0.5" /></label>
      <label className="block text-xs text-steel">Text<textarea name="text" defaultValue={d.text} rows={8} required className="input mt-0.5 resize-y" /></label>
    </>
  );
}

/** Mail-Formular „Auftragsbestätigung senden“ (Text vorbelegt, PDF hängt automatisch an). Ohne Postfach nur „In Outlook öffnen“. */
export function SendConfirmationForm({ orderId, d, mailbox }: { orderId: string; d: Defaults; mailbox: boolean }) {
  if (!mailbox)
    return (
      <form className="space-y-3" onSubmit={(e) => e.preventDefault()}>
        <Fields d={d} />
        <OutlookButtons art="ab" id={orderId} mailbox={false} />
      </form>
    );
  return (
    <StateForm action={sendConfirmationAction.bind(null, orderId)} submit={<><Send className="size-4" /> Auftragsbestätigung senden</>} after={<OutlookButtons art="ab" id={orderId} mailbox />}>
      <Fields d={d} />
      <p className="text-xs text-steel">Die Auftragsbestätigung hängt als PDF an. Die Mail geht vom Firmenpostfach raus und liegt danach im Ordner „Gesendet“.</p>
    </StateForm>
  );
}
