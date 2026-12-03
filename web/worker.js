// Recognition worker: tinyasr WebAssembly, single thread. Based on dkaraush/tinyasr web demo (GPL-3.0).
let x = null, MEM = null, M = 0, S = 0;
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

onmessage = ev => {
  const m = ev.data;
  try {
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
      if (S) { x.tinyasr_session_free(S); S = 0; }
      const l = cstr("fa");
      S = x.tinyasr_session_new(M, l[0], 0, x.tinyasr_clock(), BEAM, 0);
      free(l);
    } else if (m.type === "audio") {
      if (S) postMessage({ type: "events", ev: JSON.parse(str(withPcm(m.x, p => x.tinyasr_session_push(S, p, m.x.length)))) });
    } else if (m.type === "stop") {
      if (S) {
        postMessage({ type: "events", ev: JSON.parse(str(x.tinyasr_session_finish(S))) });
        x.tinyasr_session_free(S); S = 0;
      }
      postMessage({ type: "stopped" });
    } else if (m.type === "file") {
      const t = performance.now(), l = cstr("fa");
      const f = withPcm(m.x, p => x.tinyasr_file_new(M, p, m.x.length, l[0], BEAM));
      free(l);
      for (let r; (r = x.tinyasr_file_next(f));) {
        postMessage({ type: "words", words: JSON.parse(str(r)), done: x.tinyasr_file_progress(f) });
      }
      x.tinyasr_file_free(f);
      postMessage({ type: "done", secs: (performance.now() - t) / 1000, audio: m.x.length / 16000 });
    }
  } catch (err) { postMessage({ type: "error", text: String(err && err.stack || err) }); }
};
