// BE7000 report relay (Cloudflare Worker, free plan).
//
// beta5.4 sends multipart gzip directly. Older firmware POSTs: url=<paste link>&release=<distrib description>&issues=<FAIL count>
// Worker downloads that link and sends it into Telegram as a document.
// If the download fails, the link itself is sent as a message.
//
// Secrets (Worker -> Settings -> Variables and Secrets):
//   BOT_TOKEN  - Telegram bot token from @BotFather
//   CHAT_ID    - your numeric chat id (or -100... for a group/channel)
//   SECRET     - optional. If set, only POST to /<SECRET> is accepted.
//
// No secrets live in the firmware: the image only contains this public URL.

const PASTE_HOSTS = new Set(["x0.at", "temp.sh", "termbin.com"]);
const MAX_FILE = 5 * 1024 * 1024;
const MAX_POSTS = 10; // per isolate, best effort
const WINDOW_MS = 10 * 60 * 1000;

let hits = [];

function json(obj, status) {
  return new Response(JSON.stringify(obj) + "\n", {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function rateLimited() {
  const now = Date.now();
  hits = hits.filter((t) => now - t < WINDOW_MS);
  if (hits.length >= MAX_POSTS) return true;
  hits.push(now);
  return false;
}

async function tg(env, method, payload) {
  const r = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  let body = null;
  try {
    body = await r.json();
  } catch (e) {
    body = null;
  }
  return { ok: r.ok && body && body.ok, body };
}

export default {
  async fetch(request, env) {
    const u = new URL(request.url);

    if (request.method !== "POST") {
      return new Response("be7000 report relay\n", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8", "X-BE7000-Upload": "multipart-v1", "Cache-Control": "no-store" },
      });
    }

    if (env.SECRET && u.pathname !== "/" + env.SECRET) {
      return json({ ok: false, error: "not found" }, 404);
    }

    if (!env.BOT_TOKEN || !env.CHAT_ID) {
      return json({ ok: false, error: "BOT_TOKEN / CHAT_ID not set" }, 500);
    }

    if (rateLimited()) {
      return json({ ok: false, error: "too many reports, try later" }, 429);
    }

    const length = Number(request.headers.get("content-length"));
    if (!Number.isSafeInteger(length) || length < 1 || length > MAX_FILE + 8192)
      return json({ ok: false, error: "invalid length" }, 413);
    let form;
    try {
      const ct = (request.headers.get("content-type") || "").toLowerCase();
      if (ct.indexOf("application/json") >= 0) {
        form = await request.json();
      } else {
        const fd = await request.formData();
        form = {};
        for (const [k, v] of fd.entries()) form[k] = v;
      }
    } catch (e) {
      return json({ ok: false, error: "bad body" }, 400);
    }

    if (form.file != null) {
      const file = form.file;
      if (!(file instanceof Blob) || file.size < 18 || file.size > MAX_FILE)
        return json({ ok: false, error: "invalid file" }, 400);
      const signature = new Uint8Array(await file.slice(0, 3).arrayBuffer());
      if (signature[0] !== 31 || signature[1] !== 139 || signature[2] !== 8)
        return json({ ok: false, error: "gzip required" }, 400);
      const fd = new FormData();
      fd.set("chat_id", env.CHAT_ID);
      fd.set("caption", "BE7000 report\n" + String(form.release || "?").slice(0, 200) +
        "\nFAIL: " + String(form.issues || "0").slice(0, 8));
      fd.set("document", file, "be7000-report.tar.gz");
      try {
        const res = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendDocument",
          { method: "POST", body: fd });
        if (res.ok && (await res.json()).ok === true)
          return json({ ok: true, sent: "document", size: file.size });
      } catch (_) {}
      return json({ ok: false, error: "telegram delivery failed" }, 502);
    }

    const link = String(form.url || "").trim();
    let parsed;
    try {
      parsed = new URL(link);
    } catch (e) {
      return json({ ok: false, error: "url is not valid" }, 400);
    }
    if (parsed.protocol !== "https:" || !PASTE_HOSTS.has(parsed.hostname)) {
      return json({ ok: false, error: "url host not allowed" }, 400);
    }

    const release = String(form.release || "?").slice(0, 200);
    const issues = String(form.issues || "?").slice(0, 8);
    const caption =
      "<b>BE7000 report</b>\n" +
      "release: " + esc(release) + "\n" +
      "FAIL: " + esc(issues) + "\n" +
      esc(link);

    // 1) try to deliver the file itself
    try {
      // temp.sh отдаёт файл только на POST, на GET — HTML-страницу
      const r = await fetch(link, {
        method: parsed.hostname === "temp.sh" ? "POST" : "GET",
        headers: { "user-agent": "be7000-report-relay/1.0" },
      });
      const type = (r.headers.get("content-type") || "").toLowerCase();
      if (r.ok && type.indexOf("text/html") < 0) {
        const len = Number(r.headers.get("content-length") || 0);
        if (!len || len < MAX_FILE) {
          const blob = await r.blob();
          if (blob.size > 0 && blob.size < MAX_FILE) {
            const name = (parsed.pathname.split("/").pop() || "be7000-report").replace(/[^\w.\-]/g, "_");
            const fd = new FormData();
            fd.set("chat_id", env.CHAT_ID);
            fd.set("caption", caption);
            fd.set("parse_mode", "HTML");
            fd.set("document", blob, name);
            const res = await fetch(
              "https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendDocument",
              { method: "POST", body: fd }
            );
            let ok = false;
            try {
              const b = await res.json();
              ok = res.ok && b && b.ok;
            } catch (e) {
              ok = false;
            }
            if (ok) return json({ ok: true, sent: "document", size: blob.size });
          }
        }
      }
    } catch (e) {
      // fall through to a plain message
    }

    // 2) at least send the link
    const res = await tg(env, "sendMessage", {
      chat_id: env.CHAT_ID,
      text: caption + "\n\n(file not delivered, download by link)",
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });

    if (!res.ok) {
      return json({ ok: false, error: "telegram error", detail: res.body }, 502);
    }
    return json({ ok: true, sent: "message" });
  },
};
