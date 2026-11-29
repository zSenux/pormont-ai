"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, FileDown, Loader2, Share2 } from "lucide-react";
import { PdfPages } from "@/components/pdf-preview";

/**
 * Dokument-Ansicht mit „Zurück“ für die Windows-App und die Handy-App (PWA).
 * Dort gibt es keine Zurück-Taste des Browsers: Ein Link auf ein PDF/Bild (z. B. /api/dateien/…,
 * /api/buchhaltung/pdf/…) hat bisher das ganze Fenster ersetzt – man kam nur per Neustart zurück.
 * Hier fangen wir solche Links ab und zeigen das Dokument über der Seite an. Andere Dateien
 * (CSV, ZIP, Mail-Anhänge) werden wie gewohnt heruntergeladen.
 * Im normalen Browser am PC bleibt alles wie bisher (neuer Tab).
 */

type Doc = { url: string; name: string; kind: "pdf" | "image"; blob: Blob; data: ArrayBuffer | null; objectUrl: string };

// Immer Downloads bzw. eigene Seiten – nie abfangen
const SKIP = /^\/api\/(windows-app|mail\/microsoft|.*\/csv|buchhaltung\/(datev|ablage|belegliste|kunden)(\/|$|\?))/;

function appMode() {
  if (typeof window === "undefined") return false;
  if (/JarvisPromont/i.test(navigator.userAgent) || "jarvisDesktop" in window) return true;
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

/** Eigener Dokument-Link? Liefert die Adresse (Pfad + Suche) oder null */
function docTarget(href: string, newWindow: boolean): string | null {
  let u: URL;
  try {
    u = new URL(href, location.href);
  } catch {
    return null;
  }
  if (u.origin !== location.origin || !u.pathname.startsWith("/api/")) return null;
  if (u.searchParams.has("download") || SKIP.test(u.pathname)) return null;
  // Ohne neues Fenster nur echte Dateien (sonst z. B. Downloads in Ruhe lassen)
  if (!newWindow && !/^\/api\/(dateien|buchhaltung\/(pdf|mahnung|briefpapier)|auftraege\/[^/]+\/bestaetigung|bautagebuch|zeichnungen)\b/.test(u.pathname)) return null;
  return u.pathname + u.search;
}

function fileName(res: Response, url: string) {
  const cd = res.headers.get("content-disposition") ?? "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  if (star) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      /* weiter */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(cd);
  if (plain) return plain[1];
  return decodeURIComponent(url.split("?")[0].split("/").pop() || "Dokument");
}

function saveBlob(blob: Blob, name: string) {
  const a = document.createElement("a");
  const href = URL.createObjectURL(blob);
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

export function DocViewer() {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const pushed = useRef(false);
  const backBtn = useRef<HTMLButtonElement>(null);
  const open = !!(doc || loading || error);

  const reset = useCallback(() => {
    ctrl.current?.abort();
    ctrl.current = null;
    setDoc((d) => {
      if (d) URL.revokeObjectURL(d.objectUrl);
      return null;
    });
    setLoading(null);
    setError(null);
  }, []);

  /** Schließen über den Knopf: den eigenen Verlaufseintrag wieder entfernen */
  const close = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      history.back(); // löst popstate aus → reset
    }
    reset();
  }, [reset]);

  const show = useCallback(
    async (url: string) => {
      ctrl.current?.abort();
      const c = new AbortController();
      ctrl.current = c;
      setError(null);
      setDoc(null);
      setLoading(url);
      if (!pushed.current) {
        history.pushState({ ...(history.state ?? {}), pmDoc: true }, "");
        pushed.current = true;
      }
      try {
        const res = await fetch(url, { signal: c.signal, cache: "no-store", credentials: "same-origin" });
        if (!res.ok) {
          const j = await res.json().catch(() => null);
          throw new Error((j && typeof j.error === "string" && j.error) || `Das Dokument konnte nicht geladen werden (Fehler ${res.status}).`);
        }
        const type = (res.headers.get("content-type") ?? "").toLowerCase();
        const name = fileName(res, url);
        const blob = await res.blob();
        if (c.signal.aborted) return;
        if (type.startsWith("application/pdf") || type.startsWith("image/")) {
          const kind = type.startsWith("application/pdf") ? "pdf" : "image";
          setDoc({ url, name, kind, blob, data: kind === "pdf" ? await blob.arrayBuffer() : null, objectUrl: URL.createObjectURL(blob) });
          setLoading(null);
        } else {
          // Kein Dokument zum Ansehen → wie bisher herunterladen
          saveBlob(blob, name);
          close();
        }
      } catch (e) {
        if (c.signal.aborted) return;
        setLoading(null);
        setError(e instanceof Error ? e.message : "Das Dokument konnte nicht geladen werden.");
      }
    },
    [close],
  );

  // Klicks auf Dokument-Links (auch Formulare mit target="_blank") abfangen
  useEffect(() => {
    if (!appMode()) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.hasAttribute("download") || a.dataset.noViewer !== undefined) return;
      const url = docTarget(a.getAttribute("href") ?? "", a.target === "_blank");
      if (!url) return;
      e.preventDefault();
      void show(url);
    };
    const onSubmit = (e: SubmitEvent) => {
      const f = e.target as HTMLFormElement;
      if (e.defaultPrevented || f.target !== "_blank" || (f.method || "get").toLowerCase() !== "get") return;
      const base = docTarget(f.getAttribute("action") ?? "", true);
      if (!base) return;
      e.preventDefault();
      const q = new URLSearchParams();
      new FormData(f, e.submitter).forEach((v, k) => typeof v === "string" && q.append(k, v));
      void show(base.split("?")[0] + (q.size ? `?${q}` : ""));
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, [show]);

  // Zurück-Geste (iPhone/Android), Maus-Zurück-Taste und Esc schließen die Ansicht
  useEffect(() => {
    const onPop = () => {
      if (!pushed.current) return;
      pushed.current = false;
      reset();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [reset]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    backBtn.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, close]);

  if (!open) return null;

  const share = async () => {
    if (!doc) return;
    const file = new File([doc.blob], doc.name, { type: doc.blob.type });
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: doc.name });
      else saveBlob(doc.blob, doc.name);
    } catch {
      /* abgebrochen */
    }
  };
  const canShare = typeof navigator !== "undefined" && "share" in navigator && !/JarvisPromont/i.test(navigator.userAgent);

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-mist" role="dialog" aria-modal="true" aria-label={doc?.name ?? "Dokument"}>
      <div className="flex items-center gap-2 border-b border-line bg-white px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] shadow-sm sm:px-4">
        <button ref={backBtn} type="button" onClick={close} className="btn-primary shrink-0 px-3 py-2">
          <ArrowLeft className="size-4" /> Zurück
        </button>
        <p className="min-w-0 flex-1 truncate px-1 text-sm font-medium" title={doc?.name}>{doc?.name ?? "Dokument wird geladen …"}</p>
        {doc && canShare && (
          <button type="button" onClick={share} className="btn-secondary shrink-0 px-2.5 py-2" title="Teilen, drucken oder in Dateien sichern">
            <Share2 className="size-4" /> <span className="hidden sm:inline">Teilen</span>
          </button>
        )}
        {doc && (
          <button type="button" onClick={() => saveBlob(doc.blob, doc.name)} className="btn-secondary shrink-0 px-2.5 py-2" title="Herunterladen">
            <FileDown className="size-4" /> <span className="hidden sm:inline">Herunterladen</span>
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-5">
        {loading && <p className="flex items-center justify-center gap-2 py-10 text-sm text-steel"><Loader2 className="size-4 animate-spin" /> Dokument wird geladen …</p>}
        {error && (
          <div className="card mx-auto max-w-md p-5 text-center">
            <p className="text-sm text-steel">{error}</p>
            <button type="button" onClick={close} className="btn-primary mx-auto mt-4"><ArrowLeft className="size-4" /> Zurück</button>
          </div>
        )}
        {doc?.kind === "pdf" && <PdfPages key={doc.objectUrl} data={doc.data} className="mx-auto max-w-4xl" />}
        {doc?.kind === "image" && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={doc.objectUrl} alt={doc.name} className="keep-light mx-auto max-h-full max-w-full rounded-sm bg-white object-contain shadow" />
        )}
      </div>
    </div>
  );
}
