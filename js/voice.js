// 듣기(음성 인식)와 말하기(음성 합성), 효과음, 박수 감지
import { S } from './state.js';
import { pulse } from './hud.js';

// ---------- 효과음 ----------
let current = null;
export function sound(name, vol = 0.5) {
  if (!S.cfg.sounds) return;
  current?.pause(); current = new Audio(`sounds/${name}.wav`); current.volume = vol; current.play().catch(() => {});
}
export const ack = () => sound('ack_' + (1 + Math.floor(Math.random() * 10)));
let ringer = null;
export function ring() {
  // 알림음은 파일 없이 만든다
  const c = ringer ||= new AudioContext(); c.resume();
  for (let i = 0; i < 6; i++) { const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * 0.45; o.frequency.value = i % 2 ? 880 : 660; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38); o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.4); }
}

// ---------- 말하기 ----------
const synth = window.speechSynthesis;
export const voices = () => (synth?.getVoices() || []).filter(v => /^ko/i.test(v.lang));
export function pickVoice() {
  const v = voices();
  return v.find(x => x.name === S.cfg.voice) || v.find(x => /injoon|인준/i.test(x.name)) || v.find(x => /hyunsu|현수|minsu|male/i.test(x.name)) || v.find(x => /natural|google/i.test(x.name)) || v[0] || null;
}
export const speakable = t => t.replace(/```[\s\S]*?(```|$)/g, ' 코드는 화면에 표시했습니다. ').replace(/https?:\/\/\S+/g, ' 링크 ').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^\s*[-*•]\s+/gm, '').replace(/[*#_`>|~]/g, ' ').replace(/\p{Extended_Pictographic}/gu, '').replace(/[ \t]+/g, ' ').trim();

export class Speaker {
  constructor(onState) { this.onState = onState; this.queue = []; this.buf = ''; this.live = null; this.code = false; }
  get busy() { return !!this.live || this.queue.length > 0; }
  /** 답이 오는 대로 문장 단위로 읽는다. 전체가 끝나길 기다리지 않아 빠르게 느껴진다. */
  feed(t) {
    if (!S.cfg.speak || !synth) return;
    this.buf += t;
    if ((this.buf.match(/```/g) || []).length % 2) return;          // 코드 블록이 닫힐 때까지 기다린다
    const m = this.buf.match(/^[\s\S]*(?:[.!?。…](?=\s)|\n)/);
    if (m && m[0].trim().length > 3) { this.buf = this.buf.slice(m[0].length); this.push(m[0]); }
  }
  flush() { const b = this.buf; this.buf = ''; if (b.trim()) this.push(b); }
  say(t) { if (S.cfg.speak && synth) this.push(t); }
  push(t) {
    for (const s of speakable(t).split(/(?<=[.!?。])\s+|\n+/)) if (/[\p{L}\p{N}]/u.test(s)) this.queue.push(s);
    this.next();
  }
  next() {
    if (this.live) return;
    const s = this.queue.shift(); if (!s) { this.onState(false); return; }
    const u = this.live = new SpeechSynthesisUtterance(s); const v = pickVoice();
    if (v) u.voice = v; u.lang = 'ko-KR'; u.pitch = S.cfg.pitch; u.rate = S.cfg.rate;
    u.onboundary = () => pulse(0.55 + Math.random() * 0.35); u.onstart = () => pulse(0.7);
    // 일부 브라우저는 끝났다는 신호를 주지 않아 멈춘 것처럼 보인다 → 시간 제한으로 다음 문장 진행
    const done = () => { clearTimeout(this.guard); if (this.live !== u) return; this.live = null; this.next(); };
    u.onend = u.onerror = done; this.guard = setTimeout(() => { synth.cancel(); done(); }, 4000 + s.length * 350);
    this.onState(true); synth.speak(u);
  }
  stop() { this.queue = []; this.buf = ''; this.live = null; clearTimeout(this.guard); synth?.cancel(); this.onState(false); }
}

// ---------- 듣기 ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canListen = !!SR;
export const WAKE = /(?:헤이\s*|안녕\s*)?(?:자비스|쟈비스|자비쓰|재비스|jarvis)(?:야|님)?[\s,.!?]*/i;
const ERR = { 'not-allowed': '마이크를 쓸 수 없습니다. 주소창 왼쪽의 자물쇠를 눌러 마이크를 허용하세요.', 'service-not-allowed': '이 브라우저에서 음성 인식이 막혀 있습니다. Edge나 Chrome을 쓰세요.', 'audio-capture': '마이크를 찾지 못했습니다. 연결 상태를 확인하세요.', network: '음성 인식 서버에 연결하지 못했습니다. 인터넷 연결을 확인하세요.' };

/** mode: 'off' | 'command'(한 번 듣기) | 'wake'(부르는 말 기다리기) */
export class Listener {
  constructor(h) { this.h = h; this.mode = 'off'; this.paused = false; this.fail = 0; }
  command() { this.want('command'); }
  wake() { this.want('wake'); }
  off() { this.mode = 'off'; clearTimeout(this.t); this.stopRec(); this.h.mode('off'); }
  stopRec() { const r = this.rec; this.rec = null; if (r) { r.onend = r.onresult = r.onerror = null; r.abort(); } }
  /** 자비스가 말하는 동안에는 자기 목소리를 듣지 않게 쉰다 */
  pause(p) { if (this.paused === p) return; this.paused = p; if (this.mode === 'off') return; if (p) this.stopRec(); else this.start(); }
  want(m) { if (!SR) return this.h.error('이 브라우저는 음성 인식을 지원하지 않습니다. Edge나 Chrome을 쓰거나 글로 입력하세요.'); this.mode = m; this.text = ''; this.h.mode(m); this.stopRec(); if (!this.paused) this.start(); }
  start() {
    clearTimeout(this.t);
    const r = this.rec = new SR(); r.lang = 'ko-KR'; r.continuous = true; r.interimResults = true; const born = Date.now();
    r.onresult = e => {
      this.fail = 0; let s = ''; for (const x of e.results) s += x[0].transcript;
      if (this.mode === 'wake') {
        const i = s.search(WAKE); if (i < 0) { if (e.results.length > 12) { this.stopRec(); this.start(); } return; }
        s = s.slice(i).replace(WAKE, ''); if (!this.woke) { this.woke = true; this.h.woke(); }
      }
      this.text = s.trim(); this.h.interim(this.text); clearTimeout(this.t);
      this.t = setTimeout(() => this.finish(), this.text ? 1200 : 3500);
    };
    r.onerror = e => { if (ERR[e.error]) { this.off(); this.h.error(ERR[e.error]); } };
    r.onend = () => {
      if (this.rec !== r) return; this.rec = null; if (this.text) return this.finish();
      if (this.mode === 'command') { this.h.empty(); return; }
      if (this.mode === 'wake' && !this.paused) { this.fail = Date.now() - born < 1500 ? this.fail + 1 : 0; setTimeout(() => { if (this.mode === 'wake' && !this.rec && !this.paused) this.start(); }, Math.min(15000, 300 * 2 ** this.fail)); }
    };
    if (this.mode === 'command') this.t = setTimeout(() => this.finish(), 8000);
    try { r.start(); } catch (e) { this.off(); this.h.error('음성 인식을 시작하지 못했습니다: ' + e.message); }
  }
  finish() {
    clearTimeout(this.t); const s = this.text, woke = this.woke; this.text = ''; this.woke = false; this.stopRec();
    if (s) return this.h.final(s);
    if (woke) return this.command();              // "자비스"만 부르면 다음 말을 기다린다
    this.h.empty();
  }
}

// ---------- 마이크 크기 ----------
let mic = null;
/** 듣는 동안 구체가 실제 목소리 크기에 반응하도록 크기만 잰다. 소리를 저장하거나 보내지 않는다. */
export async function micLevel(on) {
  if (!on) { mic?.stop(); mic = null; return null; } if (mic) return mic.read;
  if ((await navigator.permissions.query({ name: 'microphone' })).state !== 'granted') return null;   // 권한 창을 두 번 띄우지 않는다
  const st = await navigator.mediaDevices.getUserMedia({ audio: true }), c = new AudioContext(), a = c.createAnalyser(), d = new Float32Array(a.fftSize = 512); c.createMediaStreamSource(st).connect(a);
  mic = { read: () => { a.getFloatTimeDomainData(d); let s = 0; for (const x of d) s += x * x; return Math.min(1, Math.sqrt(s / d.length) * 7); }, stop: () => { st.getTracks().forEach(t => t.stop()); c.close(); } };
  return mic.read;
}

// ---------- 박수 두 번 ----------
let clapStop = null;
export async function clap(on, cb) {
  clapStop?.(); clapStop = null; if (!on) return;
  const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } });
  const c = new AudioContext(), a = c.createAnalyser(); a.fftSize = 1024; c.createMediaStreamSource(st).connect(a);
  const d = new Float32Array(1024); let last = 0, quiet = 0, avg = 0.01;
  const id = setInterval(() => {
    a.getFloatTimeDomainData(d); let p = 0; for (const x of d) p = Math.max(p, Math.abs(x)); const now = Date.now();
    if (p > 0.35 && p > avg * 6 && now - quiet > 120) { if (now - last > 150 && now - last < 750) { last = 0; cb(); } else last = now; quiet = now; }
    avg = avg * 0.95 + Math.min(p, 0.2) * 0.05;
  }, 22);
  clapStop = () => { clearInterval(id); st.getTracks().forEach(t => t.stop()); c.close(); };
}
