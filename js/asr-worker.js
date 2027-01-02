// TinyASR(Apache-2.0)을 돌리는 작업자. 16kHz 소리를 받아 한국어 글자로 바꾼다. 화면이 멈추지 않도록 따로 돈다.
let x, model;
const mem = () => new Uint8Array(x.memory.buffer);
const put = b => { const p = x.tinyasr_alloc(b.length); mem().set(b, p); return [p, b.length]; };
const str = p => { if (!p) return ''; const m = mem(); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.slice(p, e)); };
const ERR = 512;
function make(f) {      // 오류 글을 받을 자리를 만들어 부르고, 실패하면 그 까닭을 알린다
  const e = x.tinyasr_alloc(ERR); mem()[e] = 0; const p = f(e), why = str(e); x.tinyasr_dealloc(e, ERR);
  if (!p) throw new Error(why || '음성 인식 엔진 오류'); return p;
}
function decode(pcm) {
  const lang = put(new TextEncoder().encode('ko\0')), f = make(e => x.tinyasr_file_new(model, lang[0], 1, e, ERR)); x.tinyasr_dealloc(...lang);
  try {
    const p = x.tinyasr_alloc(pcm.length * 4); new Float32Array(x.memory.buffer, p, pcm.length).set(pcm); x.tinyasr_file_push(f, p, pcm.length); x.tinyasr_dealloc(p, pcm.length * 4); x.tinyasr_file_finish(f);
    let out = ''; for (let r; (r = x.tinyasr_file_next(f));) for (const w of JSON.parse(str(r))) out += (out && !w.join ? ' ' : '') + w.text;
    return out;
  } finally { x.tinyasr_file_free(f); }
}
onmessage = ({ data: m }) => {
  try {
    if (m.type === 'init') {
      x = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), { env: { now: () => performance.now() / 1000 } }).exports;
      const a = put(new Uint8Array(m.model)), v = put(new Uint8Array(m.vad)); model = make(e => x.tinyasr_load(a[0], a[1], v[0], v[1], e, ERR)); x.tinyasr_dealloc(...a); x.tinyasr_dealloc(...v);
      postMessage({ id: m.id });
    } else { const t = performance.now(), text = decode(m.pcm); postMessage({ id: m.id, text, ms: performance.now() - t }); }
  } catch (e) { postMessage({ id: m.id, error: String(e?.message || e) }); }
};
