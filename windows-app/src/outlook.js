// Mail mit Beleg-PDF in Outlook öffnen (Knopf „In Outlook öffnen“ in der Web-App).
// Die Web-App liefert eine .eml mit „X-Unsent: 1“ – Outlook öffnet sie als neue, ungesendete Mail.
// Gesendet wird nichts: der Mensch ergänzt den Text und klickt in Outlook selbst auf „Senden“.
const { app, shell } = require("electron");
const { execFile, spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");

const MAX = 40 * 1024 * 1024;

// Klassisches Outlook (outlook.exe) aus der Registry – öffnet .eml per /eml auch dann, wenn Windows .eml einem anderen Programm zuordnet
function findOutlook() {
  if (process.platform !== "win32") return Promise.resolve(null);
  const keys = ["HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\OUTLOOK.EXE", "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\OUTLOOK.EXE"];
  const one = (key) =>
    new Promise((resolve) => {
      execFile("reg", ["query", key, "/ve"], { windowsHide: true, timeout: 5000 }, (err, out) => {
        if (err) return resolve(null);
        const m = /REG_(?:EXPAND_)?SZ\s+(.+\.exe)/i.exec(String(out));
        const exe = m ? m[1].trim().replace(/^"|"$/g, "") : null;
        resolve(exe && fs.existsSync(exe) ? exe : null);
      });
    });
  return keys.reduce((p, k) => p.then((found) => found || one(k)), Promise.resolve(null));
}

// Alte Dateien (älter als 1 Tag) aufräumen
function cleanup(dir) {
  try {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (Date.now() - fs.statSync(p).mtimeMs > 24 * 3600_000) fs.rmSync(p, { force: true });
    }
  } catch {}
}

async function openMailDraft(name, bytes) {
  if (typeof name !== "string" || !(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > MAX) return { ok: false, error: "Ungültige Mail-Datei." };
  const base = name.replace(/\.eml$/i, "").replace(/[^\w.\-äöüÄÖÜß ]/g, "_").slice(0, 80) || "Mail";
  const dir = path.join(app.getPath("temp"), "Jarvis-Mail");
  fs.mkdirSync(dir, { recursive: true });
  cleanup(dir);
  const file = path.join(dir, `${base}_${Date.now().toString(36)}.eml`);
  fs.writeFileSync(file, Buffer.from(bytes));
  const outlook = await findOutlook();
  if (outlook) {
    const child = spawn(outlook, ["/eml", file], { detached: true, stdio: "ignore", windowsHide: false });
    child.on("error", () => shell.openPath(file));
    child.unref();
    return { ok: true, how: "outlook" };
  }
  // Kein klassisches Outlook gefunden → Standardprogramm für .eml (z. B. neues Outlook)
  const err = await shell.openPath(file);
  return err ? { ok: false, error: `Mail-Programm konnte nicht geöffnet werden: ${err}` } : { ok: true, how: "standard" };
}

module.exports = { openMailDraft };
