// Shenava 0.3 — one page for the web (farazheh.com/shenava, browser engine) and the desktop app (shenava.exe, native
// engine on 127.0.0.1). Code licence: GPL-3.0 (see about.html). Nothing here sends audio or text anywhere.
"use strict";
const $ = id => document.getElementById(id);
const FA = "۰۱۲۳۴۵۶۷۸۹";
const fa = n => n.toLocaleString("fa-IR", { maximumFractionDigits: 1 });
const faDigits = s => String(s).replace(/\d/g, d => FA[d]);
const clock = s => { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const NATIVE_HOST = location.hostname === "127.0.0.1" || location.hostname === "localhost";
let NATIVE = false; // set once /api/info answers (desktop app)
let worker, ready = false, busy = false, rec = null, timerId = 0, voice = [], lastWav = null;

// ---------- toast ----------
let toastT = 0;
function toast(msg, act) {
  const t = $("toast"); t.textContent = "";
  const s = document.createElement("span"); s.textContent = msg; t.append(s);
  if (act) { const b = document.createElement("button"); b.className = "t-act"; b.type = "button"; b.textContent = act.label; b.onclick = () => { act.run(); t.classList.remove("on"); }; t.append(b); }
  t.classList.toggle("has-act", !!act); t.classList.add("on");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), act ? 6000 : 2600);
}

// ---------- usage counts (Farazheh's own collector /api/t/; numbers only, never text or audio; no cookies; web only) ----------
const T0 = performance.now(), TEST = navigator.webdriver || /[?&]test\b/.test(location.search);
let sid = "", isNew = 0, tq = [], tt = 0, visMs = 0, visAt = document.visibilityState === "visible" ? Date.now() : 0, modelSrc = "";
try {
  const now = Date.now(), o = JSON.parse(localStorage.getItem("sh_s") || "null");
  isNew = localStorage.getItem("sh_seen") ? 0 : 1; localStorage.setItem("sh_seen", "1");
  sid = o && now - o.at < 1800000 ? o.id : Math.random().toString(36).slice(2, 10) + now.toString(36).slice(-6);
  localStorage.setItem("sh_s", JSON.stringify({ id: sid, at: now }));
} catch { sid = Math.random().toString(36).slice(2, 12); }
function tflush() {
  clearTimeout(tt); tt = 0; if (!tq.length) return;
  if (NATIVE_HOST) { tq = []; return; } // desktop app and local copies: no counts at all
  const now = Date.now(), body = JSON.stringify({ s: sid, nv: isNew, t: TEST ? 1 : 0,
    pwa: matchMedia("(display-mode: standalone)").matches || navigator.standalone ? 1 : 0, w: innerWidth, tp: navigator.maxTouchPoints > 1 ? 1 : 0,
    th: document.documentElement.dataset.theme === "light" ? "l" : "d", e: tq.splice(0, 40).map(({ t, ...e }) => ({ ...e, d: now - t })) });
  try { if (!(navigator.sendBeacon && navigator.sendBeacon("/api/t/", body))) fetch("/api/t/", { method: "POST", body, keepalive: true }).catch(() => {}); } catch {}
}
function track(n, e = {}) { if (NATIVE_HOST) return; tq.push({ n, p: location.pathname, t: Date.now(), ...e }); if (tq.length >= 20) tflush(); else if (!tt) tt = setTimeout(tflush, 5000); }
const act = (k, v) => track("act", v == null ? { k } : { k, v: Math.round(v) });
track("pv", document.referrer ? { r: document.referrer } : {});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") { if (visAt) visMs += Date.now() - visAt; visAt = 0; if (visMs >= 1000) { track("eng", { v: visMs }); visMs = 0; } tflush(); save(); }
  else visAt = Date.now();
});

// ---------- document: blocks of word spans (each span keeps its start/end time) ----------
const out = $("out");
const blocks = []; // {el, txt, name, kind, url, dur}
let cur = null, active = null, lit = null;
let stick = true; // keep the transcript pinned to the latest words unless the reader scrolled away
out.addEventListener("scroll", () => {
  stick = out.scrollHeight - out.scrollTop - out.clientHeight < 36;
}, { passive: true });
function pinBottom() { if (stick) out.scrollTop = out.scrollHeight; }
function blockEl(kind, name, dur) {
  const el = document.createElement("section"); el.className = "blk";
  const h = document.createElement("div"); h.className = "blk-h"; h.contentEditable = "false";
  h.innerHTML = `<svg class="i ic"><use href="#${kind === "file" ? "i-file" : "i-mic"}"/></svg><b></b><span class="bd num" dir="ltr"></span><span class="sp"></span>`
    + `<button type="button" class="playb" hidden><svg><use href="#i-play"/></svg>پخش</button>`;
  h.querySelector("b").textContent = name; h.querySelector(".bd").textContent = dur ? faDigits(clock(dur)) : "";
  const txt = document.createElement("p"); txt.className = "txt"; txt.dir = "rtl"; txt.contentEditable = "false"; txt.spellcheck = false;
  el.append(h, txt);
  return { el, txt, h };
}
function newBlock(kind, name) {
  $("empty").hidden = true;
  const { el, txt, h } = blockEl(kind, name, 0);
  const b = { el, txt, h, kind, name, url: null, dur: 0 };
  h.querySelector(".playb").onclick = () => playFrom(b, 0);
  blocks.push(b); out.append(el);
  return b; // never scroll the page here; #out is pinned to the bottom instead
}
function setDur(b, d) { b.dur = d; b.h.querySelector(".bd").textContent = d ? faDigits(clock(d)) : ""; }
function setAudio(b, url) {
  b.url = url; b.el.classList.toggle("has-audio", !!url); b.h.querySelector(".playb").hidden = !url;
}
function words(b) { return [...b.txt.querySelectorAll(".w")]; }
function addWords(b, ws) {
  const t = b.txt, part = t.querySelector(".part");
  for (const w of ws) {
    const has = !!t.firstChild && t.firstChild !== part;
    if (has && !w.join) t.insertBefore(document.createTextNode(" "), part);
    const s = document.createElement("span"); s.className = "w"; s.textContent = w.text.replace(/^\s+/, "");
    s.dataset.s = (+w.start || 0).toFixed(2); s.dataset.e = (+w.end || 0).toFixed(2);
    t.insertBefore(s, part);
  }
}
function setPartial(b, ws) {
  let p = b.txt.querySelector(".part");
  if (!p) { p = document.createElement("span"); p.className = "part"; b.txt.append(p); }
  const has = b.txt.firstChild !== p;
  p.textContent = ws.map((w, i) => ((i || has) && !w.join ? " " : "") + w.text.replace(/^\s+/, "")).join("");
  if (!b.txt.querySelector(".caret")) { const c = document.createElement("span"); c.className = "caret"; b.txt.append(c); }
}
function endBlock(b) {
  b.txt.querySelectorAll(".part,.caret").forEach(x => x.remove());
  if (!b.txt.textContent.trim() && !b.url) { b.el.remove(); blocks.splice(blocks.indexOf(b), 1); }
  b.txt.contentEditable = "true";
}
const plain = b => b.txt.textContent.replace(/[ \t]+/g, " ").trim();
const allText = () => blocks.map(plain).filter(Boolean).join("\n\n");
function refresh() {
  const t = allText(), n = t ? t.split(/\s+/).length : 0;
  $("meta").textContent = n ? `${fa(n)} واژه` : "";
  const has = !!t;
  $("copy").disabled = !has || busy; $("expBtn").disabled = (!has && !lastWav) || busy; $("clear").disabled = (!has && !blocks.length) || busy || !!rec;
  $("empty").hidden = blocks.length > 0;
  syncControls();
  if (busy || rec) pinBottom();
}

// ---------- autosave (text only, this browser only; audio is never stored) ----------
const DOCKEY = "shenava:doc:v1";
let saveT = 0;
function serial() {
  return blocks.filter(b => b.txt.textContent.trim()).map(b => ({ k: b.kind, n: b.name, d: Math.round(b.dur * 10) / 10,
    w: [...b.txt.childNodes].filter(x => !(x.classList && (x.classList.contains("part") || x.classList.contains("caret"))))
      .map(x => x.classList && x.classList.contains("w") ? [x.textContent, +x.dataset.s, +x.dataset.e] : [x.textContent]) }));
}
function save() { clearTimeout(saveT); saveT = 0; try { const s = serial(); if (s.length) localStorage.setItem(DOCKEY, JSON.stringify(s)); else localStorage.removeItem(DOCKEY); } catch {} }
const saveSoon = () => { clearTimeout(saveT); saveT = setTimeout(save, 600); };
function restore(list) {
  for (const o of list || []) {
    const b = newBlock(o.k === "file" ? "file" : "mic", o.n || ""); setDur(b, o.d || 0);
    for (const x of o.w || []) {
      if (x.length > 1) { const s = document.createElement("span"); s.className = "w"; s.textContent = x[0]; s.dataset.s = (+x[1]).toFixed(2); s.dataset.e = (+x[2]).toFixed(2); b.txt.append(s); }
      else b.txt.append(document.createTextNode(x[0]));
    }
    b.txt.contentEditable = "true";
  }
  out.scrollTop = 0; stick = blocks.length === 0;
}
try { restore(JSON.parse(localStorage.getItem(DOCKEY) || "null")); } catch {}
out.addEventListener("input", () => { refresh(); saveSoon(); cacheSpans(); });
out.addEventListener("paste", e => { // plain text only, never outside formatting
  if (!e.target.closest || !e.target.closest(".txt")) return;
  e.preventDefault(); document.execCommand("insertText", false, (e.clipboardData || window.clipboardData).getData("text/plain"));
});

// ---------- player: tap a word to hear it; the word being spoken is lit ----------
const audio = $("audio");
let spans = [], raf = 0, seeking = false, rateNow = 1;
function cacheSpans() { spans = active ? words(active) : []; }
function activate(b) {
  if (active === b) return;
  if (active) active.el.classList.remove("active");
  active = b; b.el.classList.add("active");
  audio.src = b.url; audio.playbackRate = rateNow; cacheSpans();
  $("pname").textContent = b.name; $("pname").title = b.name;
  $("player").hidden = false; $("docFoot").hidden = true; // same 50px bar: the card never changes height
}
function playFrom(b, t) {
  if (!b.url) return;
  activate(b);
  const go = () => { try { audio.currentTime = Math.max(0, t - .05); } catch {} audio.play().catch(() => {}); };
  if (audio.readyState >= 1) go(); else audio.addEventListener("loadedmetadata", go, { once: true });
  act("sh-play");
}
function light() {
  const t = audio.currentTime;
  let lo = 0, hi = spans.length - 1, k = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (+spans[m].dataset.s <= t + .02) { k = m; lo = m + 1; } else hi = m - 1; }
  const w = k >= 0 && t <= +spans[k].dataset.e + .6 ? spans[k] : null;
  if (w !== lit) {
    if (lit) lit.classList.remove("now");
    lit = w;
    if (w) {
      w.classList.add("now");
      const r = w.getBoundingClientRect(), o = out.getBoundingClientRect();
      if (r.top < o.top + 8 || r.bottom > o.bottom - 8) out.scrollTop += r.top - o.top - out.clientHeight / 3;
    }
  }
  const d = audio.duration || active?.dur || 0;
  $("ptime").textContent = `${faDigits(clock(t))} / ${faDigits(clock(d))}`;
  if (d && !seeking) $("seek").value = Math.round(t / d * 1000);
}
const loop = () => { light(); raf = audio.paused ? 0 : requestAnimationFrame(loop); };
audio.addEventListener("play", () => { $("player").classList.add("playing"); $("pp").setAttribute("aria-label", "توقف"); if (!raf) raf = requestAnimationFrame(loop); });
audio.addEventListener("pause", () => { $("player").classList.remove("playing"); $("pp").setAttribute("aria-label", "پخش"); light(); });
audio.addEventListener("loadedmetadata", light);
audio.addEventListener("seeked", light);
$("pp").onclick = () => { if (!active) return; audio.paused ? audio.play().catch(() => {}) : audio.pause(); };
$("seek").addEventListener("input", () => { seeking = true; const d = audio.duration || 0; if (d) audio.currentTime = $("seek").value / 1000 * d; });
$("seek").addEventListener("change", () => { seeking = false; });
$("rate").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  rateNow = +b.dataset.r; audio.playbackRate = rateNow;
  $("rate").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
};
out.addEventListener("click", e => {
  const w = e.target.closest(".w"); if (!w) return;
  const b = blocks.find(x => x.el.contains(w)); if (!b || !b.url || rec || busy) return;
  const sel = getSelection(); if (sel && !sel.isCollapsed) return; // selecting text, not asking to listen
  playFrom(b, +w.dataset.s);
});

// ---------- dock state: fixed-height text + rail, nothing below ever moves ----------
const dock = $("stage");
let phase = "loading";
function setProgress(p) {
  const rp = $("railProg");
  rp.hidden = p == null;
  if (p == null) return;
  p = Math.max(0, Math.min(100, p));
  $("progBar").style.width = p + "%";
  $("progPct").textContent = faDigits(Math.round(p)) + "٪";
}
function loadUI(p) {
  if (p == null) { setProgress(null); return; }
  setProgress(p);
}
function syncControls() {
  $("mic").disabled = !ready || (busy && !rec);
  $("pick").disabled = !ready || busy || !!rec;
}
function setPhase(p, info) {
  phase = p;
  dock.classList.toggle("recording", p === "recording");
  dock.classList.toggle("error", p === "error");
  clearInterval(timerId); timerId = 0;
  const lbl = $("micLabel"), sub = $("micSub");
  sub.removeAttribute("title");
  if (p === "loading") {
    lbl.textContent = "آماده‌سازی موتور گفتار…";
    sub.textContent = "بار نخست: بارگذاری مدل گفتار (حدود ۳۵ مگابایت)";
    setProgress(0);
  } else if (p === "idle") {
    lbl.textContent = "برای گفتن بزنید";
    sub.textContent = "بزنید و بگویید؛ یا فایل بدهید";
    setProgress(null);
    drawRest();
  } else if (p === "starting") {
    lbl.textContent = "در حال باز کردن میکروفون…";
    sub.textContent = "چند لحظه صبر کنید";
    setProgress(null);
    drawRest();
  } else if (p === "recording") {
    lbl.textContent = "در حال شنیدن…";
    sub.innerHTML = '<span class="rdot" aria-hidden="true"></span><span id="timer">۰:۰۰</span>';
    setProgress(null);
    const t0 = Date.now(), tick = () => { const el = $("timer"); if (el) el.textContent = faDigits(clock((Date.now() - t0) / 1000)); };
    tick(); timerId = setInterval(tick, 250);
    sizeWave(); levels.fill(0); drawWave();
  } else if (p === "finishing") {
    lbl.textContent = "در حال نوشتن…";
    sub.textContent = "چند لحظه صبر کنید";
    setProgress(null);
  } else if (p === "file-decode") {
    lbl.textContent = "در حال خواندن فایل…";
    sub.textContent = info || "";
    sub.title = info || "";
    drawRest();
  } else if (p === "file-transcribe") {
    lbl.textContent = "در حال تبدیل فایل…";
    sub.textContent = info || "";
    sub.title = info || "";
  } else if (p === "error") {
    lbl.textContent = "بارگذاری نشد";
    sub.textContent = "اتصال را بررسی کنید و صفحه را دوباره باز کنید.";
    setProgress(null);
    drawRest();
  }
  $("mic").setAttribute("aria-label", p === "recording" ? "پایان گفتن" : "شروع گفتن");
  syncControls();
}
function setBusy(b) { busy = b; refresh(); }

// live rail: the last ~3 s of loudness; at rest a calm teal line
const levels = new Array(72).fill(0);
const restWave = Array.from({ length: 72 }, (_, i) => {
  const p = i / 71;
  return .07 + .17 * Math.sin(Math.PI * p) * (.55 + .45 * Math.abs(Math.sin(i * .57)));
});
function sizeWave() {
  const c = $("wave"), r = c.getBoundingClientRect(), d = devicePixelRatio || 1;
  c.width = Math.max(1, Math.round(r.width * d)); c.height = Math.max(1, Math.round(r.height * d));
}
function cssVar(name, fallback) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback; }
function renderWave(vals, color, live) {
  const c = $("wave"), g = c.getContext("2d"), W = c.width, H = c.height; if (!W || !H) return;
  g.clearRect(0, 0, W, H); g.fillStyle = color;
  const n = vals.length, bw = W / n;
  for (let i = 0; i < n; i++) {
    const v = vals[i], h = Math.max(H * .08, Math.min(H, v * H)), x = W - (i + 1) * bw; // newest on the right
    g.globalAlpha = live ? .35 + .65 * (1 - i / n) : .34;
    const r = Math.min(bw * .3, h / 2), bx = x + bw * .2, w = bw * .6, y = (H - h) / 2;
    g.beginPath(); g.roundRect ? g.roundRect(bx, y, w, h, r) : g.rect(bx, y, w, h); g.fill();
  }
  g.globalAlpha = 1;
}
function drawWave() { if (!rec) return; renderWave(levels, cssVar("--red", "#c2413b"), true); }
function drawRest() { renderWave(restWave, cssVar("--acc", "#0f8b8d"), false); }

// ---------- wake lock: the screen stays on while listening or transcribing ----------
let lock = null;
async function keepAwake(on) {
  try { if (on && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => { lock = null; }); } else if (!on && lock) { await lock.release(); lock = null; } } catch {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && (rec || busy)) keepAwake(true); });
addEventListener("beforeunload", e => { save(); if (rec || busy) { e.preventDefault(); e.returnValue = ""; } });

// ---------- engine ----------
async function bin(name) { const r = await fetch(name); if (!r.ok) throw new Error(name); return r.arrayBuffer(); }
// web: browser engine only. The model (35 MB) is read from this browser's own cache; on the first visit it comes from
// the GitHub mirror (works where Hugging Face is blocked), then the author's Hugging Face repo (pinned commit), and
// only if both fail from our copy. Size and SHA-256 are checked before use; a wrong file is never run.
const MODEL = { key: "model-shenava-rizeh-v1.6", size: 34619127,
  sha: "df181fd7664592c013d0b8346f41331be16c50ddc7ddea8c38bbc3abe9965fc1", urls: [
  "https://raw.githubusercontent.com/rezakhosro/Shenava/2aabe710d8cd2ef139483303f11a8864ba3d1fb8/shenava-rizeh-v1.6.tzf",
  "https://huggingface.co/Reza2kn/Shenava-Rizeh-v1.6/resolve/c977a3e83619825a4043643e48f4ce67b40cafc2/shenava-rizeh-v1.6.tzf",
  "shenava-rizeh-v1.6.tzf"] };
const srcName = u => u.includes("raw.githubusercontent.com") ? "gh" : u.startsWith("http") ? "hf" : "own";
async function pull(url) {
  const ac = new AbortController(); let stall = setTimeout(() => ac.abort(), 25000); // no byte for 25 s = try the next source
  try {
    const r = await fetch(url, { signal: ac.signal, cache: "no-store" }); if (!r.ok) throw new Error(url + " " + r.status);
    const rd = r.body.getReader(), buf = new Uint8Array(MODEL.size); let got = 0, shown = -1;
    for (;;) {
      const { value, done } = await rd.read(); if (done) break;
      clearTimeout(stall); stall = setTimeout(() => ac.abort(), 25000);
      if (got + value.length > buf.length) throw new Error("size");
      buf.set(value, got); got += value.length;
      const p = Math.floor(got / MODEL.size * 100); if (p !== shown) { shown = p; loadUI(Math.min(p, 99)); }
    }
    if (got !== MODEL.size) throw new Error("short " + got);
    if (crypto.subtle) { // https (always on the live site): reject any file that is not exactly the published model
      const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map(x => x.toString(16).padStart(2, "0")).join("");
      if (h !== MODEL.sha) throw new Error("sha " + h.slice(0, 12));
    }
    return buf.buffer;
  } finally { clearTimeout(stall); }
}
async function getModel() {
  let c = null; try { c = await caches.open("shenava-model"); for (const r of await c.keys()) if (!r.url.endsWith(MODEL.key)) await c.delete(r); const hit = await c.match(MODEL.key); if (hit) { const b = await hit.arrayBuffer(); if (b.byteLength === MODEL.size) { modelSrc = "cache"; return b; } } } catch {}
  loadUI(0);
  for (const u of MODEL.urls) {
    for (let t = 0; t < 2; t++) { // one retry: mid-stream resets are common on some networks and often transient
      try {
        const b = await pull(u); loadUI(null); modelSrc = srcName(u);
        if (c) c.put(MODEL.key, new Response(b.slice(0))).catch(() => {});
        return b;
      } catch (e) { console.warn("model source failed:", u, e); track("err", { m: "sh-src-" + srcName(u) }); }
    }
  }
  throw new Error("model");
}
// Desktop app (shenava.exe): the same messages as the browser worker, answered by the native engine over 127.0.0.1.
function nativeEngine() {
  let q = Promise.resolve(), buf = [], n = 0;
  const post = (url, body) => fetch(url, { method: "POST", body }).then(r => { if (!r.ok) throw new Error(url + " " + r.status); return r.json(); });
  const run = f => { q = q.then(f).catch(e => onMsg({ type: "error", text: String(e) })); };
  const flush = () => {
    if (!n) return;
    const x = new Float32Array(n); let o = 0; for (const c of buf) { x.set(c, o); o += c.length; }
    buf = []; n = 0;
    run(async () => onMsg({ type: "events", ev: await post("/api/audio", x) }));
  };
  return { postMessage(m) {
    if (m.type === "start") { buf = []; n = 0; run(() => post("/api/start", "")); }
    else if (m.type === "audio") { buf.push(m.x); n += m.x.length; if (n >= 2560) flush(); }
    else if (m.type === "stop") { flush(); run(async () => { onMsg({ type: "events", ev: await post("/api/stop", "") }); onMsg({ type: "stopped" }); }); }
    else if (m.type === "file") run(async () => {
      const r = await fetch("/api/file", { method: "POST", body: m.x });
      const rd = r.body.getReader(), dec = new TextDecoder(); let rest = "";
      for (;;) {
        const { value, done } = await rd.read(); if (done) break;
        rest += dec.decode(value, { stream: true });
        let i; while ((i = rest.indexOf("\n")) >= 0) {
          const j = JSON.parse(rest.slice(0, i)); rest = rest.slice(i + 1);
          onMsg(j.end ? { type: "done", secs: j.secs, audio: j.audio } : { type: "words", words: j.words, done: j.done });
        }
      }
    });
  } };
}
async function init() {
  if (NATIVE_HOST) {
    const info = await fetch("/api/info").then(r => r.ok && r.json()).catch(() => null);
    if (info && info.native) {
      NATIVE = true; document.documentElement.classList.add("native");
      $("ver").innerHTML = 'شنوا <span dir="ltr">۰٫۳</span>، نسخهٔ رایانه';
      worker = nativeEngine(); onMsg({ type: "ready" }); return;
    }
  }
  const [wasm, model, vad] = await Promise.all([bin("tinyasr.wasm"), getModel(), bin("silero_vad.onnx")]);
  worker = new Worker("worker.js");
  worker.onmessage = ({ data }) => onMsg(data);
  worker.postMessage({ type: "init", wasm, model, vad }, [model, vad]);
}
let fileT0 = 0;
function onMsg(m) {
  if (m.type === "ready") {
    ready = true; setBusy(false); setPhase("idle");
    act("sh-ready-" + (NATIVE ? "native" : modelSrc), performance.now() - T0);
  } else if (m.type === "events") {
    if (!cur) return;
    for (const e of m.ev) {
      if (e.type === "commit") { addWords(cur, e.words); setPartial(cur, []); }
      else if (e.type === "partial") setPartial(cur, [...e.open, ...e.tail]);
    }
    refresh();
  } else if (m.type === "stopped") {
    const b = cur; cur = null;
    if (b) { endBlock(b); if (lastWav && b.el.isConnected) { setAudio(b, URL.createObjectURL(lastWav)); setDur(b, voiceSecs); } }
    setBusy(false); setPhase("idle"); keepAwake(false); refresh(); save();
  } else if (m.type === "words") {
    if (!cur) return;
    addWords(cur, m.words); refresh();
    setProgress(Math.round(m.done * 100));
  } else if (m.type === "done") {
    const b = cur; cur = null; setProgress(null);
    if (b) { setDur(b, m.audio); endBlock(b); }
    setBusy(false); setPhase("idle"); keepAwake(false); refresh(); save();
    const sp = m.audio / Math.max(m.secs, .01);
    toast(`تمام شد: ${fa(Math.round(m.audio))} ثانیه صدا در ${fa(m.secs)} ثانیه`);
    act("sh-file", m.audio); act("sh-file-speed", sp * 10);
  } else if (m.type === "error") {
    if (rec) stopMic(true);
    if (cur) { endBlock(cur); cur = null; }
    setProgress(null); setBusy(false); setPhase("idle"); keepAwake(false);
    toast("مشکلی پیش آمد. دوباره امتحان کنید."); console.error(m.text); track("err", { m: "sh-engine" });
  }
}

// ---------- file ----------
async function transcribe(file) {
  if (!ready || busy || rec) return;
  setBusy(true); setPhase("file-decode", file.name); setProgress(0); keepAwake(true);
  try {
    const tmp = new AudioContext(), dec = await tmp.decodeAudioData(await file.arrayBuffer()); tmp.close();
    const off = new OfflineAudioContext(1, Math.ceil(dec.duration * 16000), 16000);
    const src = off.createBufferSource(); src.buffer = dec; src.connect(off.destination); src.start();
    const x = new Float32Array((await off.startRendering()).getChannelData(0));
    stick = true;
    cur = newBlock("file", file.name); setDur(cur, dec.duration); setAudio(cur, URL.createObjectURL(file));
    fileT0 = performance.now();
    setPhase("file-transcribe", file.name); setProgress(0); refresh();
    worker.postMessage({ type: "file", x }, [x.buffer]);
  } catch (e) {
    setProgress(null); setBusy(false); setPhase("idle"); keepAwake(false);
    toast("این فایل خوانده نشد. یک فایل صوتی یا ویدیویی دیگر امتحان کنید."); console.error(e); track("err", { m: "sh-file-read" });
  }
}
$("pick").onclick = () => $("file").click();
$("file").onchange = e => { const f = e.target.files[0]; e.target.value = ""; if (f) transcribe(f); };
let dragN = 0;
document.addEventListener("dragenter", e => { if ([...(e.dataTransfer?.types || [])].includes("Files")) { dragN++; dock.classList.add("over"); } });
document.addEventListener("dragleave", () => { if (--dragN <= 0) { dragN = 0; dock.classList.remove("over"); } });
document.addEventListener("dragover", e => e.preventDefault());
document.addEventListener("drop", e => { e.preventDefault(); dragN = 0; dock.classList.remove("over"); const f = e.dataTransfer?.files?.[0]; if (f) transcribe(f); });

// ---------- live microphone ----------
// device rate, resampled to 16 kHz in a worklet (from the tinyasr demo), 40 ms pieces to the engine
const PROC = `class P extends AudioWorkletProcessor{constructor(){super();this.r=sampleRate/16000;this.t=0;this.p=0;this.q=0;this.o=[]}
process(i){const c=i[0][0];if(!c)return true;const r=this.r,n=c.length,x=new Float32Array(n);
for(let j=0;j<n;j++){const a=j>0?c[j-1]:this.p,b=c[j],d=j+1<n?c[j+1]:c[j];x[j]=r>=2?(a+b+d)/3:b}
let t=this.t;while(t<n-1){const k=Math.floor(t),f=t-k,a=k<0?this.q:x[k];this.o.push(a+(x[k+1]-a)*f);t+=r}
this.t=t-n;this.p=c[n-1];this.q=x[n-1];
if(this.o.length>=640){const o=Float32Array.from(this.o);this.o=[];this.port.postMessage(o,[o.buffer])}return true}}
registerProcessor("p",P)`;
async function startMic() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([PROC], { type: "text/javascript" })));
  const src = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, "p");
  worker.postMessage({ type: "start" });
  voice = [];
  node.port.onmessage = ev => {
    const x = ev.data;
    voice.push(x.slice());
    let e = 0; for (let i = 0; i < x.length; i++) e += x[i] * x[i];
    const lv = Math.min(1, Math.sqrt(e / x.length) * 8);
    dock.style.setProperty("--lvl", lv.toFixed(2));
    levels.pop(); levels.unshift(lv); if (rec) drawWave();
    worker.postMessage({ type: "audio", x }, [x.buffer]);
  };
  src.connect(node);
  if (ctx.state === "suspended") await ctx.resume();
  return { stream, ctx };
}
let voiceSecs = 0;
function wavBlob(chunks) {
  const n = chunks.reduce((s, c) => s + c.length, 0), b = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) b.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); b.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); b.setUint32(16, 16, true);
  b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 16000, true); b.setUint32(28, 32000, true);
  b.setUint16(32, 2, true); b.setUint16(34, 16, true); w(36, "data"); b.setUint32(40, n * 2, true);
  let o = 44; for (const c of chunks) for (let i = 0; i < c.length; i++, o += 2) b.setInt16(o, Math.max(-1, Math.min(1, c[i])) * 32767, true);
  return new Blob([b], { type: "audio/wav" });
}
function stopMic(silent) {
  const r = rec; if (!r) return;
  r.stream.getTracks().forEach(t => t.stop()); try { r.ctx.close(); } catch {}
  rec = null;
  dock.style.setProperty("--lvl", "0");
  clearInterval(timerId); timerId = 0;
  voiceSecs = voice.reduce((s, c) => s + c.length, 0) / 16000;
  lastWav = voice.length ? wavBlob(voice) : null; voice = [];
  act("sh-live", voiceSecs);
  if (!silent) { setPhase("finishing"); worker.postMessage({ type: "stop" }); }
  else setPhase(ready ? "idle" : "error");
  refresh();
}
async function toggleMic() {
  if (!ready) return;
  if (rec) return stopMic();
  if (busy) return;
  try {
    audio.pause(); setBusy(true); setPhase("starting");
    rec = await startMic();
    const d = new Date();
    stick = true;
    cur = newBlock("mic", "گفتهٔ ساعت " + faDigits(`${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`));
    setPartial(cur, []);
    setPhase("recording"); keepAwake(true); refresh();
  } catch (e) {
    rec = null; setBusy(false); setPhase("idle");
    toast("دسترسی به میکروفون داده نشد. اجازهٔ میکروفون را در مرورگر بدهید."); console.error(e); track("err", { m: "sh-mic" });
  }
}
$("mic").onclick = toggleMic;
addEventListener("resize", () => { sizeWave(); if (rec) drawWave(); else drawRest(); });
document.addEventListener("keydown", e => {
  const inText = e.target.closest && e.target.closest(".txt,input,textarea,button,a,[contenteditable='true']");
  if (e.code === "Space" && !e.repeat && !inText) { e.preventDefault(); toggleMic(); }
  if (e.key === "Escape") { closeMenu(); openFs(false); }
});

// ---------- tools ----------
$("copy").onclick = async () => { try { await navigator.clipboard.writeText(allText()); toast("متن کپی شد."); act("sh-copy"); } catch { toast("کپی انجام نشد؛ متن را انتخاب و کپی کنید."); } };
function stamp() { const d = new Date(), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; }
function download(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1500); }
const EXP = {
  txt: () => { download(new Blob(["﻿" + allText() + "\n"], { type: "text/plain;charset=utf-8" }), `shenava-${stamp()}.txt`); return "فایل متن ذخیره شد."; },
  wav: () => { download(lastWav, `shenava-voice-${stamp()}.wav`); return "فایل صدا ذخیره شد."; },
};
function openMenu() {
  openFs(false);
  $("expMenu").querySelector('[data-x="txt"]').disabled = !allText();
  $("expMenu").querySelector('[data-x="wav"]').disabled = !lastWav;
  $("expMenu").hidden = false; $("expBtn").setAttribute("aria-expanded", "true");
  $("expMenu").querySelector("button:not(:disabled)")?.focus();
}
function closeMenu() { if ($("expMenu").hidden) return; $("expMenu").hidden = true; $("expBtn").setAttribute("aria-expanded", "false"); }
$("expBtn").onclick = e => { e.stopPropagation(); $("expMenu").hidden ? openMenu() : closeMenu(); };
$("expMenu").onclick = e => {
  const it = e.target.closest("[data-x]"); if (!it || it.disabled) return;
  closeMenu(); toast(EXP[it.dataset.x]()); act("sh-save-" + it.dataset.x);
};
document.addEventListener("click", e => {
  if (!e.target.closest(".menu-wrap")) closeMenu();
  if (!e.target.closest("#fsWrap")) openFs(false);
});
// clear, with a few seconds to take it back
$("clear").onclick = () => {
  const keep = blocks.map(b => ({ b, next: b.el.nextSibling })), wav = lastWav;
  audio.pause(); audio.removeAttribute("src"); try { audio.load(); } catch {}
  $("player").classList.remove("playing"); $("player").hidden = true; $("docFoot").hidden = false;
  if (active) active.el.classList.remove("active"); active = null; spans = []; lit = null;
  blocks.forEach(b => b.el.remove()); blocks.length = 0; lastWav = null;
  stick = true; out.scrollTop = 0;
  refresh(); save();
  toast("متن پاک شد.", { label: "بازگرداندن", run: () => { for (const { b } of keep) { out.append(b.el); blocks.push(b); } lastWav = wav; refresh(); save(); } });
  setTimeout(() => { if (!blocks.length) keep.forEach(({ b }) => b.url && URL.revokeObjectURL(b.url)); }, 7000);
};
// text size: one clear «Aa» control with a live preview (remembered on this device)
const fsPop = $("fsPop"), fsBtn = $("fsBtn"), fsRange = $("fsRange");
function currentFs() { return Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--fs")) || 20); }
function applyFs(v, persist) {
  v = Math.max(16, Math.min(30, Math.round(+v || 20)));
  document.documentElement.style.setProperty("--fs", v + "px");
  if (+fsRange.value !== v) fsRange.value = String(v);
  $("fsVal").textContent = v.toLocaleString("fa-IR");
  $("fsMinus").disabled = v <= 16; $("fsPlus").disabled = v >= 30;
  if (persist) try { localStorage.setItem("shenava:font:v1", String(v)); } catch {}
}
function openFs(open) {
  if (open) closeMenu();
  fsPop.hidden = !open; fsBtn.setAttribute("aria-expanded", String(!!open));
  if (open) applyFs(currentFs(), false);
}
fsBtn.onclick = e => { e.stopPropagation(); openFs(fsPop.hidden); };
fsRange.oninput = () => applyFs(+fsRange.value, true);
$("fsMinus").onclick = () => applyFs(currentFs() - 1, true);
$("fsPlus").onclick = () => applyFs(currentFs() + 1, true);
$("fsReset").onclick = () => applyFs(20, true);
$("fsDone").onclick = () => openFs(false);
applyFs(currentFs(), false);

$("shareBtn").onclick = async () => {
  const d = { title: "شنوا — گفتار فارسی به متن", text: "گفتار فارسی را به متن تبدیل کنید؛ صدا از دستگاه بیرون نمی‌رود.", url: "https://farazheh.com/shenava/" };
  act("sh-share"); try { if (navigator.share) return await navigator.share(d); await navigator.clipboard.writeText(d.url); toast("پیوند شنوا کپی شد."); } catch {}
};
// install as an app (Chrome/Edge/Android prompt; iPhone/iPad = Share > Add to Home Screen); works offline after the first load
let deferred = null;
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
if (!standalone && ios && !NATIVE_HOST) $("installBtn").hidden = false;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); if (NATIVE_HOST) return; deferred = e; if (!standalone) $("installBtn").hidden = false; });
addEventListener("appinstalled", () => { track("install", { k: "shenava" }); $("installBtn").hidden = true; $("nudge").hidden = true; toast("شنوا نصب شد."); });
$("installBtn").onclick = async () => {
  try { if (deferred) { const d = deferred; deferred = null; d.prompt(); const r = await d.userChoice; if (r.outcome === "accepted") $("installBtn").hidden = true; } else if (ios) toast("در سافاری، دکمهٔ هم‌رسانی را بزنید و «افزودن به صفحهٔ اصلی» (Add to Home Screen) را انتخاب کنید."); } catch {}
};
// install card (same rules as واژه‌کاو's card): phones only, 7 s on the page, never inside the installed app,
// never in in-app browsers (Telegram, Instagram: they cannot install), «بعداً» or × hides it for 30 days.
const NKEY = "shenava:install-card-dismissed:v1";
const IOS_STEPS = "در Safari دکمهٔ «اشتراک» (مربع با پیکان رو به بالا) را بزنید، سپس «Add to Home Screen».";
const iosSafari = /iPhone|iPad|iPod/.test(navigator.userAgent) && /Safari\//.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|Telegram|Instagram|FBAN|FBAV/.test(navigator.userAgent);
let nudgeSteps = false;
function nudgeShow() {
  if (standalone || innerWidth >= 768 || NATIVE_HOST) return;
  try { const at = Number(localStorage.getItem(NKEY) || 0); if (at && (Date.now() - at) / 86400000 < 30) return; } catch { return; }
  if (!deferred && !iosSafari) return;
  try { if (sessionStorage.getItem(CARD_SESSION) === "cross") return; sessionStorage.setItem(CARD_SESSION, "install"); } catch {}
  $("nudge").hidden = false;
  act("sh-install-card");
}
function nudgeClose() { try { localStorage.setItem(NKEY, String(Date.now())); } catch {} $("nudge").hidden = true; }
$("nd-x").onclick = () => { act("sh-install-card-x"); nudgeClose(); };
$("nd-later").onclick = () => { act("sh-install-card-x"); nudgeClose(); };
$("nd-yes").onclick = async () => {
  if (deferred) { act("sh-install-card-yes"); const d = deferred; deferred = null; try { d.prompt(); const r = await d.userChoice; if (r.outcome === "accepted") $("installBtn").hidden = true; } catch {} nudgeClose(); return; }
  if (!nudgeSteps) { act("sh-install-card-yes"); nudgeSteps = true; $("nd-d").textContent = IOS_STEPS; $("nd-yes").textContent = "باشه"; return; }
  nudgeClose();
};
setTimeout(nudgeShow, 7000);
// Cross-section card (2026-12-05): same rules and shared keys as Farazheh's CrossCard.tsx and Vazhekav's.
const CARD_SESSION = "farazheh:card-session:v1", SECTIONS = "farazheh:sections:v1", XKEY = "farazheh:cross-card:v1";
const xget = k => { try { return localStorage.getItem(k); } catch { return null; } };
const xput = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const xjson = k => { try { return JSON.parse(xget(k) || "{}") || {}; } catch { return {}; } };
const XTEXT = {
  fz: { href: "/", t: "فاراژه: دیکشنری چندزبانه", go: "دیدن فاراژه", d: "معنی دقیق واژه‌ها به فارسی از انگلیسی، آلمانی، فرانسوی، عربی و زبان‌های دیگر؛ با تلفظ، مثال و ریشه‌شناسی.",
    ic: '<img src="fz-mark.png" width="40" height="40" alt="">' },
  vz: { href: "/vazhekav/intro", t: "واژه‌کاو: واژه‌ها در ادب فارسی", go: "آشنایی با واژه‌کاو", d: "ببینید هر واژه در آثار شاعران و نویسندگان فارسی، از رودکی تا بهار و پروین، کی و چگونه به کار رفته است.",
    ic: '<svg viewBox="0 0 40 40"><rect x="1" y="1" width="38" height="38" rx="11" fill="#0d9488"/><path d="M9 12.5c3.6-1.3 7.2-1 10.5 1.2v15.5c-3.3-2.2-6.9-2.5-10.5-1.2z" fill="#fff" opacity=".95"/><path d="M31 12.5c-3.6-1.3-7.2-1-10.5 1.2v15.5c3.3-2.2 6.9-2.5 10.5-1.2z" fill="#fff" opacity=".7"/><circle cx="26.5" cy="23" r="4.6" fill="none" stroke="#fcd34d" stroke-width="2.2"/><path d="M29.8 26.4l3.4 3.4" stroke="#fcd34d" stroke-width="2.6" stroke-linecap="round"/></svg>' },
  fh: { href: "/farhangestan/mosavab/", t: "واژه‌های مصوب فرهنگستان", go: "جست‌وجوی واژه‌های مصوب", d: "معادل فارسی اصطلاح‌های علمی و فنی، با تعریف و حوزه؛ از دفترهای ۱ تا ۲۰ فرهنگستان زبان و ادب فارسی.",
    ic: '<svg viewBox="0 0 40 40"><rect x="1" y="1" width="38" height="38" rx="11" fill="#0d9488"/><rect x="9.5" y="7.5" width="17" height="22" rx="3" fill="#fff" opacity=".95"/><path d="M13.5 13.5h9M13.5 17.5h9M13.5 21.5h5" stroke="#0d9488" stroke-width="2" stroke-linecap="round"/><circle cx="27" cy="27" r="7" fill="#fcd34d"/><path d="M23.8 27.2l2.2 2.2 4.2-4.5" fill="none" stroke="#0d9488" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>' },
};
function xvisited(s, days) {
  if (days[s]) return true;
  if (s === "fz") return Number(xget("farazheh:lookup-count:v1") || 0) > 0;
  if (s === "vz") return !!(xget("vazhekav:visit-days:v1") || xget("vz_s"));
  try { const r = JSON.parse(xget("farazheh_fh_recent_v1") || "[]"); if (Array.isArray(r) && r.length) return true; } catch {}
  return !!xget("farazheh:fh-install-shown-at:v1");
}
let xto = null;
(function crossCard() {
  if (NATIVE_HOST) return;
  const days = xjson(SECTIONS), n0 = new Date(), today = `${n0.getFullYear()}-${n0.getMonth() + 1}-${n0.getDate()}`;
  if (!days.sh || days.sh.d !== today) { days.sh = { d: today, n: ((days.sh && days.sh.n) || 0) + 1 }; xput(SECTIONS, JSON.stringify(days)); }
  if (days.sh.n < 2) return;
  const card = xjson(XKEY);
  if (card.at && (Date.now() - card.at) / 86400000 < 30) return;
  const target = ["fz", "vz", "fh"].find(s => !xvisited(s, days) && !(card.done && card.done[s]) && ((card.n && card.n[s]) || 0) < 2);
  if (!target) return;
  const start = Date.now() + 12000;
  const tryShow = () => {
    if ((busy || rec) && Date.now() - start < 60000) { setTimeout(tryShow, 400); return; }
    if (busy || rec) return;
    try { if (sessionStorage.getItem(CARD_SESSION)) return; } catch { return; }
    if (!$("nudge").hidden) return;
    try { sessionStorage.setItem(CARD_SESSION, "cross"); } catch {}
    const c = xjson(XKEY); c.at = Date.now(); c.n = c.n || {}; c.n[target] = (c.n[target] || 0) + 1; xput(XKEY, JSON.stringify(c));
    const x = XTEXT[target];
    $("xc-ic").innerHTML = x.ic; $("xc-t").textContent = x.t; $("xc-d").textContent = x.d; $("xc-go").textContent = x.go;
    $("xc-go").href = `${x.href}?utm_source=cross&utm_medium=card&utm_campaign=sh-${target}`;
    xto = target; $("xcard").hidden = false; act(`cross-sh-${target}`);
  };
  setTimeout(tryShow, 12000);
})();
function xclose(went) {
  if (!xto) return;
  act(`cross-sh-${xto}-${went ? "yes" : "x"}`);
  if (went) { const c = xjson(XKEY); c.done = c.done || {}; c.done[xto] = 1; xput(XKEY, JSON.stringify(c)); }
  xto = null; $("xcard").hidden = true;
}
$("xc-x").onclick = () => xclose(false);
$("xc-later").onclick = () => xclose(false);
$("xc-go").onclick = () => xclose(true);
document.addEventListener("keydown", e => { if (e.key === "Escape" && xto) xclose(false); });
if ("serviceWorker" in navigator && isSecureContext && !NATIVE_HOST) navigator.serviceWorker.register("sw.js").catch(() => {});
$("themeBtn").onclick = () => {
  const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]').content = t === "dark" ? "#101418" : "#f3f5f7";
  try { localStorage.setItem("darkMode", String(t === "dark")); } catch {} // same key as farazheh.com
  if (rec) drawWave(); else drawRest();
};
refresh();
setPhase("loading");
sizeWave(); drawRest();
init().catch(e => {
  track("err", { m: "sh-load" });
  busy = false; setProgress(null); setPhase("error");
  console.error(e);
});
