// 기기 안에서 음성 인식(베타). 모델을 한 번 받아 두고, 마이크 소리를 밖으로 보내지 않고 글자로 바꾼다.
// 브라우저의 음성 인식(SpeechRecognition)과 같은 모양으로 만들어 듣기 코드가 둘을 똑같이 다룬다.
const STORE = 'tinyasr-ko-1';       // 모델을 바꾸면 이름을 올린다
const BASE = location.hostname === 'localhost' && (sessionStorage.getItem('t') || /[#&]t=/.test(location.hash)) ? 'https://semyo0513.github.io/M_J.ARVIS/asr/' : new URL('asr/', document.baseURI).href;   // 설치형은 설치 파일이 커지지 않도록 공개 주소에서 받는다
const FILES = [['ko.tzf.gz', 37771646, '90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0'], ['silero_vad.onnx.gz', 1936861, '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13']];
export const SIZE_MB = Math.round(FILES.reduce((a, f) => a + f[1], 0) / 1e6);
const SET = { RATE: 16000, PRE: 0.5, SOON: 0.35, END: 0.8, MAX: 20, WAIT: 12 };      // 초: 말 앞 여유, 미리 풀어 보기, 말 끝, 가장 긴 말, 말이 없을 때 모아 두는 길이

export const supported = () => !!(window.WebAssembly && window.DecompressionStream && window.AudioWorkletNode && window.caches && navigator.mediaDevices?.getUserMedia);
export async function installed() { try { const c = await caches.open(STORE); for (const [n] of FILES) if (!await c.match(BASE + n)) return false; return true; } catch { return false; } }
export async function remove() { unload(); await caches.delete(STORE); }

/** 모델을 받아 저장한다. 중간에 끊기거나 깨진 파일은 저장하지 않는다. */
export async function download(onProgress, signal) {
  const c = await caches.open(STORE), total = FILES.reduce((a, f) => a + f[1], 0); let got = 0;
  for (const [name, size, sum] of FILES) {
    if (await c.match(BASE + name)) { got += size; onProgress(got / total); continue; }
    const r = await fetch(BASE + name, { signal, cache: 'no-store' }); if (!r.ok) throw new Error(`모델을 받지 못했습니다(${r.status}).`);
    const parts = [], rd = r.body.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProgress(Math.min(1, got / total)); }
    const b = await new Blob(parts).arrayBuffer(), h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(v => v.toString(16).padStart(2, '0')).join('');
    if (h !== sum) throw new Error('받은 모델이 온전하지 않습니다. 다시 시도하세요.');
    await c.put(BASE + name, new Response(b, { headers: { 'content-type': 'application/gzip' } }));
  }
  navigator.storage?.persist?.().catch(() => {});
}

// ---------- 엔진 ----------
let worker = null, loading = null, seq = 0, cost = Infinity; const wait = new Map();
const call = (m, move) => new Promise((ok, no) => { const id = ++seq; wait.set(id, { ok, no }); worker.postMessage({ ...m, id }, move); });
function unload() { worker?.terminate(); worker = null; loading = null; for (const w of wait.values()) w.no(new Error('음성 인식을 멈췄습니다.')); wait.clear(); }
export function ready() {
  return loading ||= (async () => {
    const c = await caches.open(STORE), open = async n => { const r = await c.match(BASE + n); if (!r) throw new Error('모델이 이 기기에 없습니다.'); return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); };
    const code = async n => { const r = await fetch(new URL('asr/' + n, document.baseURI)); if (!r.ok) throw new Error('엔진 파일을 읽지 못했습니다.'); return r.arrayBuffer(); };
    const [model, vad, fast] = await Promise.all([open(FILES[0][0]), open(FILES[1][0]), code('tinyasr-relaxed.wasm')]);
    const wasm = WebAssembly.validate(fast) ? fast : await code('tinyasr.wasm');      // 빠른 명령을 모르는 브라우저(아이폰 등)는 일반 엔진을 쓴다
    worker = new Worker(new URL('asr-worker.js', import.meta.url));
    worker.onmessage = ({ data: m }) => { const w = wait.get(m.id); wait.delete(m.id); if (w) m.error ? w.no(Object.assign(new Error(m.error), { engine: true })) : w.ok(m); };
    worker.onerror = e => { e.preventDefault(); unload(); };
    try { await call({ type: 'init', wasm, model, vad }, [wasm, model, vad]); } catch (e) { if (e.engine) await caches.delete(STORE); throw e; }      // 깨진 모델은 지워 다음에 새로 받는다
  })().catch(e => { unload(); throw e; });
}
/** 모델이 자주 잘못 듣는 이름을 바로잡고, 명령을 알아보기 쉽게 끝의 마침표를 뗀다 */
export const tidy = t => t.trim().replace(/^(헤이 |안녕 )?(?:[차챠샤자쟈][비뷔][스쓰즈]|[cj]ha?r?[bv]i[sz]a?)(?=[\s,.!?야님]|$)/i, '$1자비스').replace(/그롬/g, '크롬').replace(/[\s.!?。]+$/, '');
async function toText(chunks, rate) {
  const n = chunks.reduce((a, c) => a + c.length, 0), all = new Float32Array(n); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
  let pcm = all;
  if (rate !== SET.RATE) { const oc = new OfflineAudioContext(1, Math.ceil(n / rate * SET.RATE), SET.RATE), b = oc.createBuffer(1, n, rate), s = oc.createBufferSource(); b.copyToChannel(all, 0); s.buffer = b; s.connect(oc.destination); s.start(); pcm = (await oc.startRendering()).getChannelData(0).slice(); }
  await ready(); const r = await call({ type: 'decode', pcm }, [pcm.buffer]); cost = r.ms; return tidy(r.text);
}

// ---------- 듣기 ----------
export class LocalRecognition extends EventTarget {
  constructor() { super(); this.local = true; this.continuous = false; this.pre = []; this.talk = null; this.floor = 0.003; this.loud = this.quiet = 0; this.state = 'new'; this.peak = 0; }
  emit(type, more = {}) { const e = Object.assign(new Event(type), more); this['on' + type]?.(e); this.dispatchEvent(e); }
  /** src: 이미 열어 둔 마이크({ c: 오디오, node: 마이크 소리 }) */
  async start(src) {
    this.state = 'on'; ready().catch(e => this.fail('asr-load', e));
    try {
      const c = this.c = src.c; this.rate = c.sampleRate; if (c.state !== 'running') await Promise.race([c.resume(), new Promise(r => setTimeout(r, 1500))]);
      if (c.state !== 'running') throw new Error('마이크 소리를 받을 수 없습니다.');
      await (c.tap ||= c.audioWorklet.addModule(new URL('asr-tap.js', import.meta.url))); if (this.state !== 'on') return;
      this.node = new AudioWorkletNode(c, 'tap', { numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' }); this.node.port.onmessage = e => this.hear(e.data);
      this.src = src.node; this.src.connect(this.node); this.node.connect(c.destination);     // 소리를 내지는 않지만, 이어 두어야 조각이 넘어오는 브라우저가 있다
      this.emit('start'); this.emit('audiostart');
    } catch (e) { this.fail('asr-mic', e); }
  }
  hear(b) {
    if (this.state !== 'on') return; const dt = b.length / this.rate; let s = 0; for (const v of b) s += v * v; s = Math.sqrt(s / b.length); this.peak = Math.max(this.peak, s);
    if (!this.talk) {
      this.pre.push(b); this.floor += (Math.min(s, this.floor * 4) - this.floor) * (s < this.floor ? 0.2 : 0.01); this.floor = Math.max(0.0008, this.floor);
      this.loud = s > Math.max(0.006, this.floor * 3) ? this.loud + dt : Math.max(0, this.loud - dt);
      const keep = (this.continuous ? SET.PRE : SET.WAIT) + this.loud; while (this.pre.length * dt > keep) this.pre.shift();
      if (this.loud > 0.1) { this.talk = this.pre.splice(-Math.ceil((SET.PRE + this.loud) / dt)); this.pre = []; this.quiet = 0; this.guess = null; this.seen = 0; this.top = s; this.emit('speechstart'); }
      return;
    }
    this.talk.push(b); this.top = Math.max(this.top * 0.999, s);
    this.quiet = s < Math.max(0.005, this.floor * 2, this.top * 0.06) ? this.quiet + dt : 0;
    const len = this.talk.length * dt;
    if (!this.quiet) this.guess = null;                                                // 다시 말하면 미리 푼 것은 버린다
    if (this.quiet > SET.SOON && !this.guess) this.guess = this.solve(this.talk);       // 끝난 것 같으면 미리 풀어 두어 답을 앞당긴다
    if (this.quiet > SET.END || len > SET.MAX) { const g = this.guess || this.solve(this.talk); this.talk = null; this.loud = 0; this.give(g); return; }
    // 빠른 기기에서는 말하는 도중의 글자도 보여 준다
    if (!this.continuous && cost < 300 && !this.peek && !this.guess && len - this.seen > 0.8) { this.seen = len; this.peek = toText([...this.talk], this.rate).then(t => { if (t && this.state === 'on' && this.talk) this.result(t, false); }, () => {}).finally(() => { this.peek = null; }); }
  }
  solve(chunks) { const p = toText([...chunks], this.rate); p.catch(() => {}); return p; }
  result(t, isFinal) { const r = [{ transcript: t }]; r.isFinal = isFinal; this.emit('result', { results: [r] }); }
  /** 푼 글자를 알린다. 한 번 듣기면 여기서 끝낸다. */
  async give(p, last) {
    if (!this.continuous) { this.state = 'closing'; this.emit('solving'); }
    let t; try { t = await p; } catch (e) { return this.fail('asr-load', e); }
    if (this.state === 'dead') return; if (t) this.result(t, true);
    if (this.continuous) return;
    if (t || last) this.end(); else { this.state = 'on'; this.talk = null; this.pre = []; this.loud = 0; this.emit('nomatch'); }      // 효과음이나 잡음이었으면 이어서 듣는다
  }
  stop() {
    if (this.state !== 'on') return;
    const c = this.talk || this.pre; this.talk = null; this.pre = [];
    if (c.length && this.peak > 0.003) { this.continuous = false; this.give(this.solve(c), true); } else this.end();
  }
  abort() { this.unhook(); if (this.state !== 'dead') { this.state = 'dead'; this.emit('end'); } }
  end() { this.unhook(); if (this.state === 'dead') return; this.state = 'dead'; this.emit('end'); }
  fail(error, e) { if (this.state === 'dead') return; console.warn(e); this.emit('error', { error }); this.end(); }
  unhook() { if (!this.node) return; this.node.port.onmessage = null; try { this.src.disconnect(this.node); this.node.disconnect(); } catch { /* 이미 닫힘 */ } this.node = null; }
}
