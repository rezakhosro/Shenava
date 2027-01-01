// Shenava 0.3.7 — one page for the web (farazheh.com/shenava, browser engine) and the desktop app (shenava.exe, native
// engine on 127.0.0.1). Code licence: GPL-3.0 (see about.html). Nothing here sends audio or text anywhere.
"use strict";
const $ = id => document.getElementById(id);
const FA = "۰۱۲۳۴۵۶۷۸۹";
const fa = n => n.toLocaleString("fa-IR", { maximumFractionDigits: 1 });
const faDigits = s => String(s).replace(/\d/g, d => FA[d]);
const clock = s => { s = Math.max(0, Math.floor(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const NATIVE_HOST = location.hostname === "127.0.0.1" || location.hostname === "localhost";
let NATIVE = false; // set once /api/info answers (desktop app)
let worker = null, ready = false, failed = false, busy = false, rec = null, voice = [], voiceN = 0, lastWav = null;
let job = 0, fileJob = null; // every recording/file has a number; answers of a cancelled one are ignored
const TOUCH = matchMedia("(pointer: coarse)").matches; // phones and tablets: tap = listen, an explicit button = edit
const buzz = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch {} };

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
    + `<button type="button" class="playb" hidden><svg><use href="#i-play"/></svg>پخش</button>`
    + `<button type="button" class="moreb" aria-haspopup="menu" aria-label="کارهای این بخش"><svg class="i"><use href="#i-more"/></svg></button>`;
  h.querySelector("b").textContent = name; h.querySelector(".bd").textContent = dur ? faDigits(clock(dur)) : "";
  const txt = document.createElement("p"); txt.className = "txt"; txt.dir = "rtl"; txt.contentEditable = "false"; txt.spellcheck = false;
  el.append(h, txt);
  return { el, txt, h };
}
function newBlock(kind, name) {
  $("empty").hidden = true;
  const { el, txt, h } = blockEl(kind, name, 0);
  const b = { el, txt, h, kind, name, url: null, blob: null, dur: 0 };
  h.querySelector(".moreb").onclick = e => { e.stopPropagation(); openBlk(b, e.currentTarget); };
  h.querySelector(".playb").onclick = () => playFrom(b, 0);
  blocks.push(b); out.append(el);
  return b; // never scroll the page here; #out is pinned to the bottom instead
}
function setDur(b, d) { b.dur = d; b.h.querySelector(".bd").textContent = d ? faDigits(clock(d)) : ""; }
function setAudio(b, blob) {
  if (b.url) URL.revokeObjectURL(b.url);
  b.blob = blob; const url = b.url = blob ? URL.createObjectURL(blob) : null; b.el.classList.toggle("has-audio", !!url); b.h.querySelector(".playb").hidden = !url;
}
function words(b) { return [...b.txt.querySelectorAll(".w")]; }
function addWords(b, ws) {
  const t = b.txt, part = t.querySelector(".part");
  for (const w of ws) {
    const has = !!t.firstChild && t.firstChild !== part;
    // a new paragraph where the speaker finished a sentence and really paused; never short choppy ones
    const para = has && !w.join && b.pw >= 40 && b.pend && w.start - b.pt >= 1.2;
    if (has && !w.join) t.insertBefore(document.createTextNode(para ? "\n" : " "), part);
    b.pw = para ? 1 : (b.pw || 0) + 1; b.pt = +w.end || 0; b.pend = /[.؟!]\s*$/.test(w.text);
    const s = document.createElement("span"); s.className = rec ? "w new" : "w"; s.textContent = w.text.replace(/^\s+/, "");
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
  b.txt.querySelectorAll(".part,.caret").forEach(x => x.remove()); waitNote(b, null);
  if (!b.txt.textContent.trim() && !b.url) { b.el.remove(); blocks.splice(blocks.indexOf(b), 1); }
  editable(b); mark(b);
}
// a block with sound but no text: say so, and offer to write it (again)
function mark(b, note) {
  const none = !plain(b) && b !== cur && !!b.blob;
  let n = b.el.querySelector(".none");
  if (!none) { if (n) n.remove(); return; }
  if (!n) {
    n = document.createElement("p"); n.className = "none"; n.append(document.createElement("span"));
    const t = document.createElement("button"); t.type = "button"; t.className = "btn sm"; t.textContent = "نوشتن متن";
    t.onclick = () => { if (busy || rec) return; if (failed) init(); transcribe(b.blob, b); };
    n.append(t); b.el.append(n);
  }
  n.firstChild.textContent = note || "صدا هست، ولی متنش هنوز نوشته نشده.";
}
// words spoken before the engine has arrived are kept and written as soon as it is ready
function waitNote(b, text) {
  let n = b.el.querySelector(".wait");
  if (!text) { if (n) n.remove(); return; }
  if (!n) { n = document.createElement("p"); n.className = "wait"; b.el.append(n); }
  n.textContent = text;
}
let editing = false;
const editable = b => { b.txt.contentEditable = String(b !== cur && (!TOUCH || editing)); };
const plain = b => b.txt.textContent.replace(/[ \t]+/g, " ").trim();
const allText = () => blocks.map(plain).filter(Boolean).join("\n\n");
function refresh() {
  const t = allText(), n = t ? t.split(/\s+/).length : 0;
  $("meta").textContent = n ? `${fa(n)} واژه` : "";
  const has = !!t;
  $("doc").classList.toggle("blank", !blocks.length); // phones: no tools before there is a text
  $("doc").classList.toggle("quiet", !blocks.length || !!rec || busy); // nothing to act on yet: phones hide the tools
  $("copy").disabled = $("shareTxt").disabled = !has || busy; $("edit").disabled = (!has && !editing) || busy; $("expBtn").disabled = (!has && !lastWav) || busy; $("clear").disabled = (!has && !blocks.length) || busy || !!rec;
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
    editable(b);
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
const fill = r => r.style.setProperty("--p", (r.value - r.min) / (r.max - r.min) * 100 + "%"); // coloured part of a slider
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
  fill($("seek"));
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
  const b = blocks.find(x => x.el.contains(w)); if (!b || !b.url || rec || busy || (TOUCH && editing)) return;
  const sel = getSelection(); if (sel && !sel.isCollapsed) return; // selecting text, not asking to listen
  playFrom(b, +w.dataset.s);
});

// ---------- dock state: fixed-height text + rail, nothing below ever moves ----------
const dock = $("stage");
let phase = "idle", loadPct = null, estT = 0; // loadPct: the one-time model download, 0..100
function setProgress(p) {
  const rp = $("railProg");
  rp.hidden = p == null;
  if (p == null) return;
  p = Math.max(0, Math.min(100, p));
  $("progBar").style.width = p + "%";
  $("progPct").textContent = faDigits(Math.round(p)) + "٪";
}
function loadUI(p) {
  loadPct = p;
  if (phase === "idle" || phase === "finishing") setPhase(phase);
  else if (rec && cur && !ready) waitNote(cur, waitText());
}
const waitText = () => "می‌شنوم. موتور گفتار دارد آماده می‌شود" + (loadPct == null ? "" : ` (${faDigits(Math.round(loadPct))}٪)`) + "؛ همه‌چیز ضبط و پس از آن نوشته می‌شود.";
function syncControls() {
  $("mic").disabled = busy && !rec && !fileJob;
  $("pick").disabled = busy || !!rec || failed;
}
const recSecs = () => voiceN / 16000;
let hintQuiet = false;
function tickRec() { const el = $("timer"); if (el) { const t = faDigits(clock(recSecs())); if (el.textContent !== t) el.textContent = t; } }
function setPhase(p, info) {
  phase = p;
  const live = p === "recording" || p === "paused", filing = p === "file-decode" || p === "file-transcribe";
  dock.classList.toggle("recording", live);
  dock.classList.toggle("paused", p === "paused");
  dock.classList.toggle("filing", filing);
  dock.classList.toggle("error", p === "error");
  if (!filing) { clearInterval(estT); estT = 0; }
  $("pause").hidden = !live; $("pick").hidden = live;
  const lbl = $("micLabel"), sub = $("micSub");
  sub.removeAttribute("title");
  if (p === "idle") {
    lbl.textContent = "بزنید و بگویید";
    sub.textContent = loadPct == null ? "یا یک فایل صوتی بدهید" : "بار نخست: ۳۵ مگابایت، فقط یک بار";
    setProgress(loadPct);
    drawRest();
  } else if (p === "starting") {
    lbl.textContent = "در حال باز کردن میکروفون…";
    sub.textContent = "چند لحظه صبر کنید";
    setProgress(null);
    drawRest();
  } else if (live) {
    lbl.textContent = p === "paused" ? "مکث" : "در حال شنیدن…";
    sub.innerHTML = '<span class="rdot" aria-hidden="true"></span><span id="timer" class="num"></span>';
    setProgress(null); tickRec();
    const pb = $("pause"), on = p === "paused";
    pb.querySelector("use").setAttribute("href", on ? "#i-play" : "#i-pause");
    pb.querySelector(".sl").textContent = on ? "ادامه" : "مکث"; pb.setAttribute("aria-label", on ? "ادامهٔ ضبط" : "مکث ضبط");
    sizeWave(); drawWave();
  } else if (p === "finishing") {
    lbl.textContent = "در حال نوشتن…";
    sub.textContent = ready ? "چند لحظه صبر کنید" : "موتور گفتار دارد آماده می‌شود";
    setProgress(ready ? null : loadPct); drawRest();
  } else if (filing) {
    lbl.textContent = p === "file-decode" ? "در حال خواندن فایل…" : "در حال نوشتن فایل…";
    sub.textContent = sub.title = info || "";
  } else if (p === "error") {
    lbl.textContent = "موتور گفتار بارگذاری نشد";
    sub.textContent = "اینترنت را بررسی کنید و دوباره بزنید";
    setProgress(null);
    drawRest();
  }
  $("mic").setAttribute("aria-label", live ? "پایان گفتن" : filing ? "توقف تبدیل فایل" : p === "error" ? "تلاش دوباره" : "شروع گفتن");
  syncControls();
}
// the engine answers in long steps; between them the bar moves by the measured speed, and never runs ahead of the next step
let est = null;
function startEst(secs) {
  est = { secs, done: 0, t0: performance.now(), at: performance.now(), rate: 0, shown: 0 };
  clearInterval(estT); estT = setInterval(showEst, 250);
}
function showEst() {
  if (!est || phase !== "file-transcribe") return;
  if (!ready) { if (loadPct != null) setProgress(loadPct); $("micSub").textContent = "موتور گفتار دارد آماده می‌شود"; est.t0 = est.at = performance.now(); return; }
  const now = performance.now(), rate = est.rate || 4 / est.secs; // share of the file per second; first guess: 4 times real time
  const ahead = (now - est.at) / 1000 * rate, cap = Math.min(.98 - est.done, 26 / est.secs); // one step is at most ~26 s of sound
  const p = est.done + cap * (1 - Math.exp(-ahead / Math.max(cap, .001)));
  est.shown = Math.max(est.shown, p); setProgress(est.shown * 100);
  if (est.rate) {
    const left = (1 - est.shown) / est.rate;
    $("micSub").textContent = left < 10 ? "کمی دیگر تمام می‌شود" : left < 55 ? `حدود ${fa(Math.ceil(left / 10) * 10)} ثانیه مانده` : `حدود ${fa(Math.ceil(left / 60))} دقیقه مانده`;
  }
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
function drawWave() { if (!rec) return; renderWave(levels, rec.paused ? cssVar("--mute", "#56657a") : cssVar("--red", "#c2413b"), true); }
function drawRest() { renderWave(restWave, cssVar("--acc", "#0f8b8d"), false); }

// ---------- wake lock: the screen stays on while listening or transcribing ----------
let lock = null;
async function keepAwake(on) {
  try { if (on && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => { lock = null; }); } else if (!on && lock) { await lock.release(); lock = null; } } catch {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState !== "visible" || !(rec || busy)) return; keepAwake(true); if (rec && rec.ctx.state !== "running") rec.ctx.resume().catch(() => {}); });
addEventListener("beforeunload", e => { save(); if (rec || busy) { e.preventDefault(); e.returnValue = ""; } });

// ---------- engine ----------
async function bin(name) { // small engine files: a dropped connection gets two more tries
  for (let t = 0; ; t++) {
    try { const r = await fetch(name); if (!r.ok) throw new Error(name + " " + r.status); return await r.arrayBuffer(); }
    catch (e) { if (t >= 2) throw e; await new Promise(k => setTimeout(k, 700 * (t + 1))); }
  }
}
// web: browser engine only. The model (35 MB) is read from this browser's own cache; on the first visit it comes from
// GitHub (works where Hugging Face is blocked), then Hugging Face (our copy), then the older GitHub copy and the
// author's own Hugging Face repo. All pinned commits, never our server. Size and SHA-256 are checked before use; a wrong file is never run.
const MODEL = { key: "model-shenava-rizeh-v1.6", size: 34619127,
  sha: "df181fd7664592c013d0b8346f41331be16c50ddc7ddea8c38bbc3abe9965fc1", urls: [
  "https://raw.githubusercontent.com/rezakhosro/Shenidar-model/a515af0494cd6c14579484af86ef8bcb1cfdae57/shenava-rizeh-v1.6.tzf",
  "https://huggingface.co/rezkhos/Shenidar-model/resolve/25f6ad80a60c1ffaf035b42874a7fb58afb4dd3b/shenava-rizeh-v1.6.tzf",
  "https://raw.githubusercontent.com/rezakhosro/Shenava/2aabe710d8cd2ef139483303f11a8864ba3d1fb8/shenava-rizeh-v1.6.tzf",
  "https://huggingface.co/Reza2kn/Shenava-Rizeh-v1.6/resolve/c977a3e83619825a4043643e48f4ce67b40cafc2/shenava-rizeh-v1.6.tzf",
  ] };
if (/^(localhost|127\.0\.0\.1|shenava\.test)$/.test(location.hostname)) MODEL.urls.push("shenava-rizeh-v1.6.tzf"); // laptop test copy only
const srcName = u => u.includes("raw.githubusercontent.com") ? "gh" : u.startsWith("http") ? "hf" : "own";
async function pull(url) {
  // a blocked network often just hangs: 10 s for the first byte, then 25 s without any byte = give up on this source
  const ac = new AbortController(); let stall = setTimeout(() => ac.abort(), 10000), got = 0;
  try {
    const r = await fetch(url, { signal: ac.signal, cache: "no-store" }); if (!r.ok) throw new Error(url + " " + r.status);
    const rd = r.body.getReader(), buf = new Uint8Array(MODEL.size); let shown = -1;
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
  } catch (e) { throw Object.assign(new Error(String(e && e.message || e)), { got, hung: !got && ac.signal.aborted }); }
  finally { clearTimeout(stall); }
}
async function getModel() {
  let c = null; try { c = await caches.open("shenava-model"); for (const r of await c.keys()) if (!r.url.endsWith(MODEL.key)) await c.delete(r); const hit = await c.match(MODEL.key); if (hit) { const b = await hit.arrayBuffer(); if (b.byteLength === MODEL.size) { modelSrc = "cache"; return b; } } } catch {}
  loadUI(0);
  const dead = new Set(); // a site that only hangs is not asked again for its second copy
  for (const u of MODEL.urls) {
    const host = new URL(u, location.href).host; if (dead.has(host)) continue;
    for (let t = 0; t < 2; t++) { // one retry: mid-stream resets are common on some networks and often transient
      try {
        const b = await pull(u); loadUI(null); modelSrc = srcName(u);
        if (c) c.put(MODEL.key, new Response(b.slice(0))).catch(() => {});
        return b;
      } catch (e) { console.warn("model source failed:", u, e); track("err", { m: "sh-src-" + srcName(u) }); if (e.hung) dead.add(host); if (!e.got) break; } // never answered: no second wait
    }
  }
  throw new Error("model");
}
// Desktop app (shenava.exe): the same messages as the browser worker, answered by the native engine over 127.0.0.1.
function nativeEngine() {
  let q = Promise.resolve(), buf = [], n = 0, id = 0, ac = null;
  const post = (url, body) => fetch(url, { method: "POST", body }).then(r => { if (!r.ok) throw new Error(url + " " + r.status); return r.json(); });
  const run = f => { const my = id; q = q.then(() => f(my)).catch(e => { if (e.name !== "AbortError") onMsg({ type: "error", id: my, text: String(e) }); }); };
  const flush = () => {
    if (!n) return;
    const x = new Float32Array(n); let o = 0; for (const c of buf) { x.set(c, o); o += c.length; }
    buf = []; n = 0;
    run(async my => onMsg({ type: "events", id: my, ev: await post("/api/audio", x) }));
  };
  return { postMessage(m) {
    if (m.id) id = m.id;
    if (m.type === "start") { buf = []; n = 0; run(() => post("/api/start", "")); }
    else if (m.type === "audio") { buf.push(m.x); n += m.x.length; if (n >= 2560) flush(); }
    else if (m.type === "stop") { flush(); run(async my => { onMsg({ type: "events", id: my, ev: await post("/api/stop", "") }); onMsg({ type: "stopped", id: my }); }); }
    else if (m.type === "cancel") { if (ac) ac.abort(); }
    else if (m.type === "file") { const c = ac = new AbortController(); run(async my => {
      const r = await fetch("/api/file", { method: "POST", body: m.x, signal: c.signal });
      const rd = r.body.getReader(), dec = new TextDecoder(); let rest = "";
      for (;;) {
        const { value, done } = await rd.read(); if (done) break;
        rest += dec.decode(value, { stream: true });
        let i; while ((i = rest.indexOf("\n")) >= 0) {
          const j = JSON.parse(rest.slice(0, i)); rest = rest.slice(i + 1);
          onMsg(j.end ? { type: "done", id: my, secs: j.secs, audio: j.audio } : { type: "words", id: my, words: j.words, done: j.done });
        }
      }
    }); }
  } };
}
let waiting = []; // messages for an engine that is still on its way
const post = (m, tr) => { worker ? worker.postMessage(m, tr || []) : waiting.push([m, tr || []]); };
function plug(w) { worker = w; for (const [m, tr] of waiting) w.postMessage(m, tr); waiting = []; }
let starting = false;
async function init() {
  if (starting) return;
  starting = true; failed = false; if (!rec && !busy) setPhase("idle");
  try { await boot(); } catch (e) { track("err", { m: "sh-load" }); console.error(e); engineLost(); } finally { starting = false; }
}
// no engine: never lose what was said. A running recording goes on; its sound stays and can be written later.
function engineLost() {
  failed = true; ready = false; worker = null; waiting = []; loadPct = null;
  if (rec) { if (cur) waitNote(cur, "موتور گفتار بارگذاری نشد؛ صدای شما ضبط می‌شود و متن را بعد می‌توانید بنویسید."); return; }
  if (cur) { const b = cur; cur = null; if (b.kind === "mic" && lastWav && !b.blob) { setAudio(b, lastWav); setDur(b, voiceSecs); } endBlock(b); }
  if (phase === "file-decode") return; // the file is still being read: transcribe() keeps it and says so
  fileJob = null; job++; setBusy(false); setPhase("error"); keepAwake(false); refresh(); save();
}
async function boot() {
  if (NATIVE_HOST) {
    const info = await fetch("/api/info").then(r => r.ok && r.json()).catch(() => null);
    if (info && info.native) {
      NATIVE = true; document.documentElement.classList.add("native");
      $("ver").innerHTML = 'شنیدار <span dir="ltr">۰٫۳٫۷</span>، نسخهٔ رایانه';
      plug(nativeEngine()); onMsg({ type: "ready" }); return;
    }
  }
  const [wasm, model, vad] = await Promise.all([bin("tinyasr.wasm"), getModel(), bin("silero_vad.onnx")]);
  const w = new Worker("worker.js?v=0.3.7");
  w.onmessage = ({ data }) => onMsg(data);
  w.onerror = e => { console.error(e.message); if (!ready) engineLost(); };
  w.postMessage({ type: "init", wasm, model, vad }, [model, vad]);
  plug(w);
}
function onMsg(m) {
  if (m.type === "ready") {
    ready = true; loadPct = null;
    if (cur) waitNote(cur, null);
    if (phase === "idle" || phase === "finishing" || phase === "error") setPhase(phase === "error" ? "idle" : phase);
    refresh();
    act("sh-ready-" + (NATIVE ? "native" : modelSrc), performance.now() - T0);
    return;
  }
  if (m.fatal) { track("err", { m: "sh-engine" }); console.error(m.text); return engineLost(); }
  if (m.id !== job) return; // answer of a cancelled job
  if (m.type === "events") {
    if (!cur) return;
    for (const e of m.ev) {
      if (e.type === "commit") { addWords(cur, e.words); setPartial(cur, []); saveSoon(); }
      else if (e.type === "partial") setPartial(cur, [...e.open, ...e.tail]);
    }
    if (phase === "finishing" && m.at && voiceN - m.at > 16000) setProgress(Math.min(98, m.at / voiceN * 100)); // a slow phone catching up
    refresh();
  } else if (m.type === "stopped") finishLive();
  else if (m.type === "words") {
    if (!cur) return;
    addWords(cur, m.words); saveSoon(); refresh();
    if (est) { est.done = m.done; est.at = performance.now(); est.rate = m.done / ((est.at - est.t0) / 1000); showEst(); }
  } else if (m.type === "done") {
    const b = cur; cur = null; fileJob = null; est = null;
    if (b) { setDur(b, m.audio); endBlock(b); mark(b, "در این فایل گفتاری پیدا نشد."); }
    setBusy(false); setPhase("idle"); keepAwake(false); refresh(); save(); buzz(20);
    const sp = m.audio / Math.max(m.secs, .01), big = m.audio >= 90;
    if (b && plain(b)) { toast(`تمام شد: ${big ? fa(Math.round(m.audio / 60)) + " دقیقه" : fa(Math.round(m.audio)) + " ثانیه"} صدا در ${m.secs >= 90 ? fa(Math.round(m.secs / 60)) + " دقیقه" : fa(Math.max(1, Math.round(m.secs))) + " ثانیه"}`); tapHint(b); }
    act("sh-file", m.audio); act("sh-file-speed", sp * 10);
  } else if (m.type === "error") {
    if (rec) stopMic(true);
    const b = cur; cur = null; if (b) { if (b.kind === "mic" && lastWav && !b.blob) { setAudio(b, lastWav); setDur(b, voiceSecs); } endBlock(b); }
    fileJob = null; setBusy(false); setPhase("idle"); keepAwake(false); save();
    toast("مشکلی پیش آمد. دوباره امتحان کنید."); console.error(m.text); track("err", { m: "sh-engine" });
  }
}
function finishLive() {
  const b = cur; cur = null;
  if (b) {
    if (lastWav) { setAudio(b, lastWav); setDur(b, voiceSecs); }
    if (!plain(b) && voiceSecs < 1.5) setAudio(b, null); // a slip of the finger leaves nothing behind
    endBlock(b); if (b.el.isConnected) mark(b, "گفتاری شنیده نشد. نزدیک‌تر به میکروفون بگویید.");
  }
  setBusy(false); setPhase("idle"); keepAwake(false); refresh(); save();
  if (b && b.el.isConnected && plain(b)) tapHint(b);
}
// once, after the first text on a phone: the one thing nobody guesses
function tapHint(b) {
  if (!TOUCH || !b.url) return;
  try { if (localStorage.getItem("shenava:hint-tap:v1")) return; localStorage.setItem("shenava:hint-tap:v1", "1"); } catch { return; }
  setTimeout(() => { if (!rec && !busy && blocks.length) toast("روی هر واژه بزنید تا صدای همان‌جا پخش شود."); }, 3200);
}

// ---------- file ----------
const downmix = d => { // stereo -> mono, as the browser's own mixer does
  const a = d.getChannelData(0); if (d.numberOfChannels < 2) return new Float32Array(a);
  const b = d.getChannelData(1), x = new Float32Array(a.length); for (let i = 0; i < x.length; i++) x[i] = (a[i] + b[i]) / 2; return x;
};
async function decode16k(buf) {
  try { // decode straight to 16 kHz: a third of the memory, which is what long files need on a phone
    const d = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(buf.slice(0));
    if (d.sampleRate === 16000 && d.numberOfChannels < 3) return { x: downmix(d), secs: d.duration };
  } catch {}
  const tmp = new AudioContext(); let dec; try { dec = await tmp.decodeAudioData(buf); } finally { tmp.close(); }
  const off = new OfflineAudioContext(1, Math.ceil(dec.duration * 16000), 16000);
  const src = off.createBufferSource(); src.buffer = dec; src.connect(off.destination); src.start();
  return { x: new Float32Array((await off.startRendering()).getChannelData(0)), secs: dec.duration };
}
async function transcribe(file, again) { // again: a block whose text is still missing
  if (busy || rec) return;
  const my = ++job, name = again ? again.name : file.name || "فایل"; fileJob = { id: my };
  edit(false); audio.pause(); hideCards();
  setBusy(true); setPhase("file-decode", name); setProgress(0); keepAwake(true);
  try {
    const { x, secs } = await decode16k(await file.arrayBuffer());
    if (my !== job) return;
    if (again && !again.el.isConnected) { fileJob = null; setBusy(false); setPhase("idle"); keepAwake(false); return; }
    stick = true;
    if (again) { cur = again; cur.pw = 0; cur.txt.textContent = ""; mark(cur); editable(cur); }
    else { cur = newBlock("file", name); setAudio(cur, file); }
    setDur(cur, secs);
    if (failed) { phase = ""; return engineLost(); } // no engine: the file stays, with «نوشتن متن»
    startEst(secs); setPhase("file-transcribe", name); refresh();
    post({ type: "file", id: my, x }, [x.buffer]);
  } catch (e) {
    if (my !== job) return;
    fileJob = null; setBusy(false); setPhase("idle"); keepAwake(false);
    toast("این فایل خوانده نشد. یک فایل صوتی یا ویدیویی دیگر امتحان کنید."); console.error(e); track("err", { m: "sh-file-read" });
  }
}
function cancelFile() {
  post({ type: "cancel", id: job }); waiting = waiting.filter(([m]) => m.type !== "file" && m.type !== "cancel");
  job++; fileJob = null; est = null;
  const b = cur; cur = null; if (b) endBlock(b);
  setBusy(false); setPhase("idle"); keepAwake(false); refresh(); save();
  toast(b && plain(b) ? "متوقف شد؛ متن تا همین‌جا ماند." : "متوقف شد."); act("sh-file-cancel");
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
async function startMic(my) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  let ctx;
  try {
  ctx = new AudioContext();
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([PROC], { type: "text/javascript" })));
  const src = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, "p");
  const self = { stream, ctx, paused: false };
  post({ type: "start", id: my });
  voice = []; voiceN = 0; hintQuiet = false; levels.fill(0);
  let peak = 0;
  node.port.onmessage = ev => {
    if (self.paused || self.done) return;
    const x = ev.data, s16 = new Int16Array(x.length); // kept as 16-bit: half the memory in a long recording
    for (let i = 0; i < x.length; i++) s16[i] = Math.max(-1, Math.min(1, x[i])) * 32767;
    voice.push(s16); voiceN += x.length;
    let e = 0; for (let i = 0; i < x.length; i++) e += x[i] * x[i];
    const lv = Math.min(1, Math.sqrt(e / x.length) * 8);
    dock.style.setProperty("--lvl", lv.toFixed(2));
    levels.pop(); levels.unshift(lv); if (rec) { drawWave(); tickRec(); }
    peak = Math.max(peak, lv);
    if (!hintQuiet && peak < .03 && voiceN > 16000 * 4 && rec) { hintQuiet = true; toast("صدایی نمی‌رسد؛ میکروفون را بررسی کنید."); }
    post({ type: "audio", x }, [x.buffer]);
  };
  // a phone call or an unplugged headset ends the microphone: finish calmly, keep every word
  stream.getAudioTracks().forEach(t => t.addEventListener("ended", () => { if (rec === self) { stopMic(); toast("میکروفون قطع شد؛ آنچه گفتید نگه داشته شد."); } }));
  src.connect(node);
  if (ctx.state !== "running") ctx.resume().catch(() => {});
  // iPhone: Siri or another app can stop the sound engine without ending the microphone; wake it again
  ctx.onstatechange = () => { if (!self.done && ctx.state !== "running" && ctx.state !== "closed" && document.visibilityState === "visible") ctx.resume().catch(() => {}); };
  return self;
  } catch (e) { stream.getTracks().forEach(t => t.stop()); try { ctx && ctx.close(); } catch {} throw e; } // never leave the microphone on
}
let voiceSecs = 0;
function wavBlob(chunks) {
  const n = chunks.reduce((s, c) => s + c.length, 0), b = new DataView(new ArrayBuffer(44));
  const w = (o, s) => { for (let i = 0; i < s.length; i++) b.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); b.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); b.setUint32(16, 16, true);
  b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 16000, true); b.setUint32(28, 32000, true);
  b.setUint16(32, 2, true); b.setUint16(34, 16, true); w(36, "data"); b.setUint32(40, n * 2, true);
  return new Blob([b, ...chunks], { type: "audio/wav" });
}
function stopMic(silent) {
  const r = rec; if (!r) return;
  r.done = true;
  r.stream.getTracks().forEach(t => t.stop()); try { r.ctx.close(); } catch {}
  rec = null;
  dock.style.setProperty("--lvl", "0");
  voiceSecs = recSecs();
  lastWav = voice.length ? wavBlob(voice) : null; voice = [];
  act("sh-live", voiceSecs);
  buzz(15);
  if (failed) engineLost();
  else if (!silent) { setPhase("finishing"); post({ type: "stop" }); }
  refresh();
}
function togglePause() {
  if (!rec) return;
  rec.paused = !rec.paused;
  rec.stream.getAudioTracks().forEach(t => { t.enabled = !rec.paused; }); // the microphone really is off while paused
  dock.style.setProperty("--lvl", "0"); buzz(10);
  if (!rec.paused && rec.ctx.state !== "running") rec.ctx.resume().catch(() => {});
  setPhase(rec.paused ? "paused" : "recording"); act("sh-pause");
}
$("pause").onclick = togglePause;
async function toggleMic() {
  if (rec) return stopMic();
  if (fileJob) return cancelFile();
  if (busy) return;
  if (failed) return init();
  const my = ++job;
  try {
    edit(false); hideCards(); audio.pause(); setBusy(true); setPhase("starting");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error("no mic api"), { name: "NoApi" });
    rec = await startMic(my); buzz(15);
    const d = new Date();
    stick = true;
    cur = newBlock("mic", "گفتهٔ ساعت " + faDigits(`${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`));
    setPartial(cur, []); if (!ready) waitNote(cur, waitText());
    setPhase("recording"); keepAwake(true); refresh();
  } catch (e) {
    rec = null; setBusy(false); setPhase("idle");
    toast(e.name === "NotFoundError" ? "میکروفونی پیدا نشد." : e.name === "NotReadableError" ? "میکروفون در برنامهٔ دیگری باز است. آن را ببندید و دوباره بزنید."
      : e.name === "NoApi" ? "این مرورگر به میکروفون راه ندارد. شنیدار را در کروم یا سافاری باز کنید." : e.name !== "NotAllowedError" ? "میکروفون باز نشد. دوباره بزنید." : "اجازهٔ میکروفون داده نشده است. آن را در تنظیمات مرورگر برای این صفحه روشن کنید."); console.error(e); track("err", { m: "sh-mic" });
  }
}
$("mic").onclick = toggleMic;
addEventListener("resize", () => redraw());
document.addEventListener("keydown", e => {
  const inText = e.target.closest && e.target.closest(".txt,input,textarea,button,a,[contenteditable='true']");
  if (e.code === "Space" && !e.repeat && !inText) { e.preventDefault(); toggleMic(); }
  if (e.key === "Escape") { closeMenu(); openFs(false); closeBlk(); }
});

// ---------- tools ----------
$("copy").onclick = async () => { try { await navigator.clipboard.writeText(allText()); toast("متن کپی شد."); act("sh-copy"); done(); } catch { toast("کپی انجام نشد؛ متن را انتخاب و کپی کنید."); } };
let doneT = 0;
function done() { // the copy button itself says it worked
  $("copy").querySelector("use").setAttribute("href", "#i-check");
  clearTimeout(doneT); doneT = setTimeout(() => { $("copy").querySelector("use").setAttribute("href", "#i-copy"); }, 1600);
}
// phones: hand the text to any app (messages, notes, mail)
if (navigator.share) $("shareTxt").hidden = false;
$("shareTxt").onclick = async () => { act("sh-share-text"); try { await navigator.share({ text: allText() }); } catch {} };
// phones: editing is a mode of its own, so a tap on a word plays it and never opens the keyboard by surprise
function edit(on) {
  if (!TOUCH || editing === on) return;
  editing = on; document.body.classList.toggle("editing", on);
  if (on) audio.pause(); else document.activeElement?.blur?.();
  blocks.forEach(editable); fitView();
  const b = $("edit"); b.setAttribute("aria-pressed", String(on)); b.querySelector("use").setAttribute("href", on ? "#i-check" : "#i-edit"); b.querySelector(".tl").textContent = on ? "پایان" : "ویرایش";
  $("footTxt").textContent = on ? "روی هر جای متن بزنید و بنویسید." : FOOT;
  if (!on) { redraw(); blocks.forEach(b => mark(b)); refresh(); save(); }
}
const FOOT = $("footTxt").textContent;
$("edit").onclick = () => edit(!editing);
// the keyboard covers part of the screen; while editing, the page is exactly the part that is left
const vv = window.visualViewport;
function fitView() { document.body.style.height = editing && vv ? Math.round(vv.height) + "px" : ""; if (editing) scrollTo(0, 0); }
const redraw = () => { sizeWave(); if (rec) drawWave(); else drawRest(); };
if (vv) { vv.addEventListener("resize", fitView); vv.addEventListener("scroll", () => { if (editing) fitView(); }); }
function stamp() { const d = new Date(), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; }
function download(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1500); }
const EXP = {
  txt: () => { download(new Blob(["﻿" + allText() + "\n"], { type: "text/plain;charset=utf-8" }), `shenava-${stamp()}.txt`); return "فایل متن ذخیره شد."; },
  wav: () => { download(lastWav, `shenava-voice-${stamp()}.wav`); return "فایل صدا ذخیره شد."; },
};
function openMenu() {
  openFs(false); closeBlk();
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
  if (!e.target.closest("#blkMenu")) closeBlk();
});
// one block: its own small menu
let blkAt = null;
function openBlk(b, btn) {
  const m = $("blkMenu"); if (!m.hidden && blkAt === b) return closeBlk();
  closeMenu(); openFs(false); blkAt = b; m.hidden = false;
  m.querySelector('[data-b="copy"]').disabled = !plain(b); m.querySelector('[data-b="wav"]').hidden = !b.blob; m.querySelector('[data-b="del"]').disabled = b === cur;
  const r = btn.getBoundingClientRect(), h = m.offsetHeight, w = m.offsetWidth;
  m.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + "px";
  m.style.top = (r.bottom + h + 12 > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6) + "px";
  m.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
}
function closeBlk() { $("blkMenu").hidden = true; blkAt = null; }
out.addEventListener("scroll", () => { if (blkAt) closeBlk(); }, { passive: true });
$("blkMenu").onclick = async e => {
  const it = e.target.closest("[data-b]"), b = blkAt; if (!it || it.disabled || !b) return;
  closeBlk();
  if (it.dataset.b === "copy") { try { await navigator.clipboard.writeText(plain(b)); toast("این بخش کپی شد."); act("sh-copy"); } catch { toast("کپی انجام نشد؛ متن را انتخاب و کپی کنید."); } }
  else if (it.dataset.b === "wav") { download(b.blob, b.kind === "file" ? b.name : `shenava-voice-${stamp()}.wav`); toast("فایل صدا ذخیره شد."); act("sh-save-wav"); }
  else remove([b], "این بخش پاک شد.");
};
// remove, with a few seconds to take it back
function closePlayer() {
  audio.pause(); audio.removeAttribute("src"); try { audio.load(); } catch {}
  $("player").classList.remove("playing"); $("player").hidden = true; $("docFoot").hidden = false;
  if (active) active.el.classList.remove("active"); active = null; spans = []; if (lit) lit.classList.remove("now"); lit = null;
}
function remove(list, msg) {
  const at = list.map(b => [b, blocks.indexOf(b)]).sort((a, b) => a[1] - b[1]), wav = lastWav; let back = false;
  if (list.includes(active)) closePlayer();
  list.forEach(b => { b.el.remove(); blocks.splice(blocks.indexOf(b), 1); });
  if (!blocks.length) { lastWav = null; stick = true; out.scrollTop = 0; edit(false); }
  refresh(); save();
  toast(msg, { label: "بازگرداندن", run: () => {
    back = true; // each one returns to its own place
    for (const [b, i] of at) { const next = blocks[i]; blocks.splice(i, 0, b); next ? next.el.before(b.el) : out.append(b.el); editable(b); }
    lastWav = lastWav || wav; refresh(); save();
  } });
  setTimeout(() => { if (!back) list.forEach(b => b.url && URL.revokeObjectURL(b.url)); }, 7000);
}
$("clear").onclick = () => remove([...blocks], "متن پاک شد.");
// text size: one clear «Aa» control with a live preview (remembered on this device)
const fsPop = $("fsPop"), fsBtn = $("fsBtn"), fsRange = $("fsRange");
function currentFs() { return Math.round(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--fs")) || 20); }
function applyFs(v, persist) {
  v = Math.max(16, Math.min(30, Math.round(+v || 20)));
  document.documentElement.style.setProperty("--fs", v + "px");
  if (+fsRange.value !== v) fsRange.value = String(v);
  fill(fsRange); $("fsVal").textContent = v.toLocaleString("fa-IR");
  $("fsMinus").disabled = v <= 16; $("fsPlus").disabled = v >= 30;
  if (persist) try { localStorage.setItem("shenava:font:v1", String(v)); } catch {}
}
function openFs(open) {
  if (open) { closeMenu(); closeBlk(); }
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
  const d = { title: "شنیدار — گفتار فارسی به متن", text: "گفتار فارسی را به متن تبدیل کنید؛ صدا از دستگاه بیرون نمی‌رود.", url: "https://farazheh.com/shenava/" };
  act("sh-share"); try { if (navigator.share) return await navigator.share(d); await navigator.clipboard.writeText(d.url); toast("پیوند شنیدار کپی شد."); } catch {}
};
// install as an app (Chrome/Edge/Android prompt; iPhone/iPad = Share > Add to Home Screen); works offline after the first load
let deferred = null;
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
if (!standalone && ios && !NATIVE_HOST) $("installBtn").hidden = false;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); if (NATIVE_HOST) return; deferred = e; if (!standalone) $("installBtn").hidden = false; });
addEventListener("appinstalled", () => { track("install", { k: "shenava" }); $("installBtn").hidden = true; $("nudge").hidden = true; toast("شنیدار نصب شد."); });
$("installBtn").onclick = async () => {
  try { if (deferred) { const d = deferred; deferred = null; d.prompt(); const r = await d.userChoice; if (r.outcome === "accepted") $("installBtn").hidden = true; } else if (ios) toast("در سافاری، دکمهٔ هم‌رسانی را بزنید و «افزودن به صفحهٔ اصلی» (Add to Home Screen) را انتخاب کنید."); } catch {}
};
// install card (same rules as واژه‌کاو's card): phones only, 7 s on the page, never inside the installed app,
// never in in-app browsers (Telegram, Instagram: they cannot install), «بعداً» or × hides it for 30 days.
const NKEY = "shenava:install-card-dismissed:v1";
const IOS_STEPS = "در Safari دکمهٔ «اشتراک» (مربع با پیکان رو به بالا) را بزنید، سپس «Add to Home Screen».";
const iosSafari = /iPhone|iPad|iPod/.test(navigator.userAgent) && /Safari\//.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|Telegram|Instagram|FBAN|FBAV/.test(navigator.userAgent);
let nudgeSteps = false;
const atWork = () => busy || !!rec || editing || !audio.paused || !!document.activeElement?.closest?.(".txt") || !$("expMenu").hidden || !fsPop.hidden || !$("blkMenu").hidden || $("toast").classList.contains("on");
function hideCards() { $("nudge").hidden = true; if (xto) { xto = null; $("xcard").hidden = true; } } // work starts: step aside, count nothing
function nudgeShow() {
  if (atWork()) { setTimeout(nudgeShow, 2000); return; }
  if (standalone || innerWidth >= 768 || NATIVE_HOST) return;
  try { const at = Number(localStorage.getItem(NKEY) || 0); if (at && (Date.now() - at) / 86400000 < 30) return; } catch { return; }
  if (!deferred && !iosSafari) return;
  try { if (["cross", "rename"].includes(sessionStorage.getItem(CARD_SESSION))) return; sessionStorage.setItem(CARD_SESSION, "install"); } catch {}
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
    ic: '<img src="fz-mark.png?v=2" width="40" height="40" alt="">' },
  vz: { href: "/vazhekav/intro", t: "واژه‌کاو: واژه‌ها در ادب فارسی", go: "آشنایی با واژه‌کاو", d: "ببینید هر واژه در آثار شاعران و نویسندگان فارسی، از رودکی تا بهار و پروین، کی و چگونه به کار رفته است.",
    ic: '<svg viewBox="0 0 40 40"><rect x="1" y="1" width="38" height="38" rx="11" fill="#007d75"/><path d="M7.6 11.0c3.76-1.4 7.52-1.1 10.45 1.1v15.80c-2.93-2.2-6.69-2.5-10.45-1.1z" fill="#fff"/><g transform="translate(37.2 0) scale(-1 1)" opacity="0.7"><path d="M7.6 11.0c3.76-1.4 7.52-1.1 10.45 1.1v15.80c-2.93-2.2-6.69-2.5-10.45-1.1z" fill="#fff"/></g><rect x="19" y="23.2" width="3" height="6.5" rx="0" fill="#007d75"/><circle cx="25.6" cy="22.4" r="6.900" fill="#007d75"/><path d="M29.400 26.200L31.1 27.900" fill="none" stroke="#007d75" stroke-width="5.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="25.6" cy="22.4" r="4.500" fill="#b2d8d6"/><circle cx="25.6" cy="22.4" r="4.5" fill="none" stroke="#ffd83d" stroke-width="2.6"/><path d="M29.68 26.48L31.1 27.90" fill="none" stroke="#ffd83d" stroke-width="3.1" stroke-linecap="round" stroke-linejoin="round"/></svg>' },
  fh: { href: "/farhangestan/mosavab/", t: "واژه‌های مصوب فرهنگستان", go: "جست‌وجوی واژه‌های مصوب", d: "معادل فارسی اصطلاح‌های علمی و فنی، با تعریف و حوزه؛ از دفترهای ۱ تا ۲۰ فرهنگستان زبان و ادب فارسی.",
    ic: '<svg viewBox="0 0 40 40"><rect x="1" y="1" width="38" height="38" rx="11" fill="#007d75"/><rect x="10.2" y="7.7" width="18" height="24.6" rx="2.6" fill="#fff"/><path d="M14.500 13.400h9.400M14.500 18h5.400" fill="none" stroke="#007d75" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="25.7" cy="26" r="6.9" fill="#007d75"/><circle cx="25.7" cy="26" r="5.4" fill="#ffd83d"/><g transform="translate(25.7 26) scale(0.86)"><path d="M-2.900.2L-.8 2.300 3-1.900" fill="none" stroke="#007d75" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></g></svg>' },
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
  const ago = (t) => (t ? (Date.now() - t) / 86400000 : Infinity);
  if ((card.x || 0) >= 3 || ago(card.at) < 7) return; // 7 days between any two cards; 3 closed = never again (farazheh FAMILY.md)
  const target = ["fz", "vz", "fh"].find(s => !xvisited(s, days) && !(card.done && card.done[s]) && ((card.n && card.n[s]) || 0) < 2 && ago(card.atBy && card.atBy[s]) >= 30);
  if (!target) return;
  const start = Date.now() + 12000;
  const tryShow = () => {
    if (atWork() && Date.now() - start < 60000) { setTimeout(tryShow, 400); return; }
    if (atWork()) return;
    try { if (sessionStorage.getItem(CARD_SESSION)) return; } catch { return; }
    if (!$("nudge").hidden) return;
    try { sessionStorage.setItem(CARD_SESSION, "cross"); } catch {}
    const c = xjson(XKEY); c.at = Date.now(); c.atBy = { ...c.atBy, [target]: c.at }; c.n = c.n || {}; c.n[target] = (c.n[target] || 0) + 1; xput(XKEY, JSON.stringify(c));
    const x = XTEXT[target];
    $("xc-ic").innerHTML = x.ic; $("xc-t").textContent = x.t; $("xc-d").textContent = x.d; $("xc-go").textContent = x.go;
    $("xc-go").href = `${x.href}?utm_source=cross&utm_medium=card&utm_campaign=sh-${target}`;
    xto = target; $("xcard").hidden = false; act(`cross-sh-${target}`);
  };
  setTimeout(tryShow, 12000);
})();
function xclose(went) {
  if (!xto) return;
  if (xto === "rename") { xput(RNKEY, "1"); xto = null; $("xcard").hidden = true; return; }
  act(`cross-sh-${xto}-${went ? "yes" : "x"}`);
  const c = xjson(XKEY); if (went) c.done = { ...c.done, [xto]: 1 }; else c.x = (c.x || 0) + 1; xput(XKEY, JSON.stringify(c));
  xto = null; $("xcard").hidden = true;
}
$("xc-x").onclick = () => xclose(false);
$("xc-later").onclick = () => xclose(false);
$("xc-go").onclick = () => xclose(true);
document.addEventListener("keydown", e => { if (e.key === "Escape" && xto) xclose(false); });
// The section's new name (2027-01): told once, calmly, to people who knew the old one; new visitors never see it.
// Same card as above, one card per session. Inside the installed app it also says how the icon gets the new name.
const RNKEY = "shenava:renamed:v1";
(function renamed() {
  if (NATIVE_HOST) return;
  if (isNew) return xput(RNKEY, "1");
  if (xget(RNKEY)) return;
  const text = !standalone ? "همان ابزار است، با همان نشانی و همان کارهای شما؛ فقط نامش عوض شده است."
    : ios ? "نام زیر نشان برنامه در آیفون خودبه‌خود عوض نمی‌شود. برای نام تازه، این صفحه را در سافاری باز کنید، «افزودن به صفحهٔ اصلی» را بزنید و سپس نشان قدیمی را بردارید. پیش از آن، متن‌های لازم را کپی کنید."
    : "اگر دستگاه پرسید، نام تازه را بپذیرید. اگر نام قدیمی ماند، برنامه را بردارید و دوباره نصب کنید؛ پیش از آن، متن‌های لازم را کپی کنید.";
  const show = () => {
    if (xget(RNKEY)) return;
    if (atWork()) { setTimeout(show, 2500); return; }
    try { if (sessionStorage.getItem(CARD_SESSION)) return; sessionStorage.setItem(CARD_SESSION, "rename"); } catch { return; }
    $("xc-ic").innerHTML = '<img src="icon.svg?v=2" width="40" height="40" alt="">';
    $("xc-t").textContent = "نام تازه: «شنوا» شد «شنیدار»"; $("xc-d").textContent = text;
    $("xc-go").textContent = "باشه"; $("xc-go").removeAttribute("href"); $("xc-go").setAttribute("role", "button"); $("xc-go").tabIndex = 0;
    $("xc-later").style.display = "none";
    xto = "rename"; $("xcard").hidden = false; act("sh-renamed");
  };
  setTimeout(show, 1500);
})();
$("xc-go").addEventListener("keydown", (e) => { if (xto === "rename" && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); xclose(true); } });

if ("serviceWorker" in navigator && isSecureContext && !NATIVE_HOST) navigator.serviceWorker.register("sw.js?v=0.3.7").catch(() => {});
$("themeBtn").onclick = () => {
  const t = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]').content = t === "dark" ? "#0a1428" : "#f8fafc";
  try { localStorage.setItem("darkMode", String(t === "dark")); } catch {} // same key as farazheh.com
  if (rec) drawWave(); else drawRest();
};
refresh();
sizeWave(); setPhase("idle");
init();
// Android: a voice message shared from another app («هم‌رسانی» > شنیدار). sw.js puts it in a private cache; it is read once and deleted.
(async () => {
  if (!/[?&]shared=1\b/.test(location.search)) return;
  history.replaceState(null, "", "./");
  try {
    const c = await caches.open("shenava-share"), r = await c.match("file"); if (!r) return toast("فایل هم‌رسانی‌شده نرسید. دوباره امتحان کنید.");
    const f = new File([await r.blob()], decodeURIComponent(r.headers.get("x-name") || "") || "صدای هم‌رسانی‌شده"); await c.delete("file");
    act("sh-shared-in"); transcribe(f);
  } catch (e) { console.error(e); }
})();
