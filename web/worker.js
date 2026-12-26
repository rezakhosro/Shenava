// Recognition worker: tinyasr WebAssembly, single thread. Based on dkaraush/tinyasr web demo (GPL-3.0).
let x = null, MEM = null, M = 0, S = 0, id = 0, stopFile = 0;
// Sound that arrives while the engine is busy is joined (up to 2 s at a time) and read in one go, so a slow phone keeps
// up with the speaker; after «stop» the rest is read the same way, and `at` tells the page how far it is.
let pend = [], due = false, ending = false, at = 0;
const chan = new MessageChannel(), later = []; chan.port1.onmessage = () => later.shift()();
const soon = f => { later.push(f); chan.port2.postMessage(0); }; // after the messages that are already waiting
function push() {
  due = false; if (!S) { pend = []; return; }
  if (pend.length) {
    let n = 0, k = 0; while (k < pend.length && (!k || n + pend[k].length <= 32000)) n += pend[k++].length;
    const a = new Float32Array(n); let o = 0; for (const c of pend.splice(0, k)) { a.set(c, o); o += c.length; }
    at += n;
    postMessage({ type: "events", id, at, ev: JSON.parse(str(withPcm(a, p => x.tinyasr_session_push(S, p, a.length)))) });
  }
  if (pend.length) return again();
  if (ending) {
    ending = false;
    postMessage({ type: "events", id, at, ev: JSON.parse(str(x.tinyasr_session_finish(S))) });
    x.tinyasr_session_free(S); S = 0; postMessage({ type: "stopped", id });
  }
}
const again = () => { if (!due) { due = true; soon(() => guard(push)); } };
const guard = f => { try { f(); } catch (err) { postMessage({ type: "error", id, fatal: !M, text: String(err && err.stack || err) }); } };
const BEAM = 1;
const mem = () => new Uint8Array(MEM.buffer);
function put(b) { const p = x.tinyasr_alloc(b.length); mem().set(b, p); return [p, b.length]; }
function cstr(s) { return put(new TextEncoder().encode(s + "\0")); }
function str(p) { if (!p) return null; const m = mem(); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.slice(p, e)); }
function free([p, n]) { x.tinyasr_dealloc(p, n); }
function withPcm(a, f) {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM.buffer, p, a.length).set(a);
  try { return f(p); } finally { x.tinyasr_dealloc(p, a.length * 4); }
}

onmessage = ev => guard(() => {
  const m = ev.data;
  if (m.type === "init") {
    x = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), { env: { now: () => performance.now() / 1000 } }).exports;
    MEM = x.memory;
    const a = put(new Uint8Array(m.model)), v = put(new Uint8Array(m.vad)), err = x.tinyasr_alloc(256);
    M = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
    free(a); free(v);
    const e = str(err); x.tinyasr_dealloc(err, 256);
    if (!M) throw new Error(e || "load failed");
    postMessage({ type: "ready" });
  } else if (m.type === "start") {
    id = m.id; pend = []; ending = false; at = 0;
    if (S) { x.tinyasr_session_free(S); S = 0; }
    const l = cstr("fa");
    S = x.tinyasr_session_new(M, l[0], 0, x.tinyasr_clock(), BEAM, 0);
    free(l);
  } else if (m.type === "audio") {
    if (S) { pend.push(m.x); again(); }
  } else if (m.type === "stop") {
    if (S) { ending = true; again(); } else postMessage({ type: "stopped", id });
  } else if (m.type === "cancel") stopFile = m.id;
  else if (m.type === "file") {
    const my = id = m.id, t = performance.now(), l = cstr("fa");
    const f = withPcm(m.x, p => x.tinyasr_file_new(M, p, m.x.length, l[0], BEAM));
    free(l);
    const step = () => guard(() => {
      const r = stopFile === my ? 0 : x.tinyasr_file_next(f);
      if (r) { postMessage({ type: "words", id: my, words: JSON.parse(str(r)), done: x.tinyasr_file_progress(f) }); return soon(step); }
      x.tinyasr_file_free(f);
      if (stopFile !== my) postMessage({ type: "done", id: my, secs: (performance.now() - t) / 1000, audio: m.x.length / 16000 });
    });
    step();
  }
});
