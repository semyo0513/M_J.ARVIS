// 듣기(음성 인식)와 말하기(음성 합성), 효과음, 박수 감지
import { S } from './state.js';
import { pulse } from './hud.js';
import { LocalRecognition, supported as localOk } from './asr.js';

const UA = navigator.userAgent;
export const MOBILE = /Android|iPhone|iPad|Mobile/i.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);   // 아이패드는 맥으로 표시된다
export const IOS = MOBILE && !/Android/i.test(UA);
/** 카카오톡·네이버 같은 앱 안에서 열린 화면인지. 음성 인식이 막혀 있는 경우가 많다. */
export const IN_APP = /KAKAOTALK|NAVER\(|Instagram|FBAN|FBAV|Line\/|; wv\)/i.test(UA);

// ---------- 효과음 ----------
let current = null;
export function sound(name, vol = 0.5) {
  if (!S.cfg.sounds) return;
  if (MOBILE) return phoneSound(name, vol);
  current?.pause(); current = new Audio(`sounds/${name}.wav`); current.volume = vol; current.play().catch(() => {});
}
// 휴대폰: 재생과 듣기가 겹치면 인식이 멈출 수 있다. 오디오 태그 대신 웹 오디오로 내고, 듣는 중에는 내지 않으며, 끝나면 오디오를 쉬게 한다.
let actx = null, stopClip = null; const clips = {};
/** 지금 나는 효과음이 끝나면 풀리는 약속 */
export let playing = Promise.resolve();
export let hearing = false;
const clip = n => clips[n] ||= fetch(`sounds/${n}.wav`).then(r => r.arrayBuffer()).then(b => actx.decodeAudioData(b)).catch(() => { delete clips[n]; return null; });
export const hush = () => stopClip?.();
function phoneSound(name, vol) {
  if ((IOS && name !== 'standby') || hearing || !actx) return playing;   // 아이폰은 답을 말하기 직전의 효과음은 내지 않는다
  hush();
  return playing = new Promise(done => {
    let src = null, over = false; const t = setTimeout(() => { if (IOS && !src) { actx.close().catch(() => {}); actx = null; } end(); }, IOS ? 2500 : 3500);   // 아이폰에서 오디오가 깨어나지 않으면 다음에 새로 만든다
    const end = () => { if (over) return; over = true; clearTimeout(t); if (stopClip === end) stopClip = null; try { src?.stop(); } catch { /* 이미 끝남 */ } if (stopClip || !actx) return done(); const rest = actx.suspend().catch(() => {}); if (IOS) Promise.race([rest, new Promise(r => setTimeout(r, 300))]).then(done); else done(); };
    stopClip = end;
    Promise.all([clip(name), actx.resume()]).then(([b]) => {
      if (over) return; if (!b) return end();
      const g = actx.createGain(); g.gain.value = Math.min(1, vol * 2); src = actx.createBufferSource(); src.buffer = b; src.connect(g).connect(actx.destination); src.onended = end; src.start();
    }).catch(end);
  });
}
/** 아이폰: 누른 순간에 불러야 소리를 낼 수 있다 */
export function wakeAudio() { try { actx ||= new AudioContext(); actx.resume().catch(() => {}); clip('standby'); } catch { /* 효과음 없이 쓴다 */ } }
if (MOBILE && !IOS) addEventListener('touchend', () => { try { actx = new AudioContext(); actx.resume(); clip('standby'); } catch { /* 효과음 없이 쓴다 */ } }, { capture: true, once: true });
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

// 휴대폰은 화면을 누른 순간에 한 번 말해 두어야, 나중에(듣고 난 뒤에) 말하는 것이 허용된다.
// 아이폰은 허용되지 않은 말하기를 오류도 없이 무시한다. 스크롤한 터치는 인정되지 않으므로 click을 쓴다.
export let unlocked = false;
if (MOBILE && synth) {
  const unlock = () => {
    if (unlocked || hearing || !S.cfg.speak) return; unlocked = true; if (synth.speaking || synth.pending) return;
    const u = new SpeechSynthesisUtterance(IOS ? '네' : ' '); u.volume = 0; u.lang = 'ko-KR'; synth.speak(u);
  };
  addEventListener('click', unlock); addEventListener('keydown', unlock); synth.getVoices();
}
/** 아이폰: 누른 순간 짧게 대답하고, 끝나면 풀린다. 말하기 허용도 함께 받는다. 대답이 안 나와도 듣기는 시작한다. */
export function askPhrase(text, vol) {
  if (!synth) return Promise.resolve();
  return new Promise(done => {
    let over = false, t = 0; const u = new SpeechSynthesisUtterance(text); u.lang = 'ko-KR'; u.volume = vol; u.rate = S.cfg.rate; u.pitch = S.cfg.pitch;
    const v = voices().find(x => x.name === S.cfg.voice); if (v) u.voice = v;
    const end = cut => { if (over) return; over = true; clearTimeout(t); if (stopClip === skip) stopClip = null; if (cut) synth.cancel(); setTimeout(done, cut ? 100 : 250); };
    const skip = () => end(true); stopClip = skip;
    u.onstart = () => { clearTimeout(t); t = setTimeout(skip, 4000); }; u.onend = () => end(false); u.onerror = () => end(false);
    t = setTimeout(skip, 1500); unlocked = true; synth.speak(u);
  });
}
/** 음성 인식이 마이크를 완전히 놓으면 풀리는 약속 */
let released = Promise.resolve();

export class Speaker {
  constructor(onState, onFail) { this.onFail = onFail; this.onState = onState; this.queue = []; this.buf = ''; this.live = null; this.code = false; this.lost = null; }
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
    const to = this.lost || this.queue;      // 소리가 막혔으면 모아 두었다가 단추를 누를 때 읽는다
    for (const s of speakable(t).split(/(?<=[.!?。])\s+|\n+/)) if (/[\p{L}\p{N}]/u.test(s)) to.push(s);
    if (this.lost) return;
    this.next();
  }
  /** 막혔던 답을 단추를 누른 순간에 바로 읽는다 */
  replay(list) {
    this.stop(); this.queue = [...list]; const s = this.queue.shift(); if (!s) return;
    this.onState(true); const me = this.live = { s }; unlocked = true; this.speak(s, me, 1);
  }
  next() {
    if (this.live) return;
    const s = this.queue.shift(); if (!s) { this.onState(false); return; }
    this.onState(true);      // 듣고 있었다면 여기서 마이크를 놓는다
    const me = this.live = { s };
    if (MOBILE) Promise.all([playing, released]).then(() => {
      if (this.live !== me) return; const stuck = synth.speaking || synth.pending; if (stuck) synth.cancel();   // 끝나지 않은 말이 뒤를 막고 있으면 비운다
      this.watch = setTimeout(() => { if (this.live === me) this.speak(s, me, 0); }, stuck ? 350 : 200);
    }); else this.speak(s, me, 0);   // 휴대폰은 마이크가 완전히 꺼질 틈을 준다
  }
  /** 한 문장을 읽는다. 소리가 시작되지 않으면 기본 목소리로 한 번 더 해 보고, 그래도 안 되면 알린다. */
  speak(s, me, tries) {
    const u = me.u = new SpeechSynthesisUtterance(s); let began = false, over = false;
    // 휴대폰은 목소리를 직접 지정하면 소리가 안 나는 기기가 있어, 사용자가 고른 경우에만 지정한다
    const v = tries ? null : MOBILE ? voices().find(x => x.name === S.cfg.voice) : pickVoice();
    if (v) u.voice = v; u.lang = 'ko-KR'; u.pitch = S.cfg.pitch; u.rate = S.cfg.rate;
    const next = () => { if (over) return; over = true; clearTimeout(this.guard); clearTimeout(this.watch); if (this.live !== me) return; this.live = null; this.next(); };
    const fail = why => {
      if (over || this.live !== me) return; over = true; clearTimeout(this.guard); clearTimeout(this.watch); synth.cancel();
      if (!tries) { this.watch = setTimeout(() => { if (this.live === me) this.speak(s, me, 1); }, 300); return; }
      this.lost = [s, ...this.queue]; this.queue = []; this.live = null; this.onFail?.(`${why}, 허용 ${unlocked ? '받음' : '안 받음'}, 한국어 목소리 ${voices().length}개`, this.lost); this.next();
    };
    u.onstart = () => { began = true; clearTimeout(this.watch); pulse(0.7); };
    u.onboundary = () => { began = true; pulse(0.55 + Math.random() * 0.35); };
    u.onend = next; u.onerror = e => { if (began || !MOBILE) next(); else fail(e.error || '오류'); };
    // 일부 브라우저는 끝났다는 신호를 주지 않아 멈춘 것처럼 보인다 → 시간 제한으로 다음 문장 진행
    this.guard = setTimeout(() => { if (over) return; synth.cancel(); next(); }, (MOBILE ? 9000 : 4000) + s.length * 350);
    if (MOBILE) this.watch = setTimeout(() => { if (!began) fail('시작 안 됨'); }, 3000);
    synth.resume(); synth.speak(u);
  }
  stop() { this.lost = null; this.queue = []; this.buf = ''; this.live = null; clearTimeout(this.guard); clearTimeout(this.watch); if (synth && (synth.speaking || synth.pending)) synth.cancel(); this.onState(false); }
}

// ---------- 마이크 ----------
// 마이크를 한 번만 열어 인식과 크기 재기에 함께 쓴다. 소리를 저장하지 않는다.
// 휴대폰은 두 곳에서 마이크를 쓰면 인식이 끊기므로 브라우저에 맡긴다.
const OWN_MIC = !MOBILE && +(UA.match(/Chrome\/(\d+)/)?.[1] || 0) >= 135;
class Mic {
  constructor(st) { this.st = st; this.track = st.getAudioTracks()[0]; this.name = this.track.label; this.c = new AudioContext(); this.a = this.c.createAnalyser(); this.d = new Float32Array(this.a.fftSize = 512); this.node = this.c.createMediaStreamSource(st); this.node.connect(this.a); this.c.resume(); this.peak = 0; this.t = setInterval(() => this.level(), 100); }
  level() { this.a.getFloatTimeDomainData(this.d); let s = 0; for (const x of this.d) s += x * x; s = Math.sqrt(s / this.d.length); this.peak = Math.max(this.peak, s); return Math.min(1, s * 7); }
  close() { clearInterval(this.t); this.st.getTracks().forEach(t => t.stop()); this.c.close(); }
}

// ---------- 듣기 ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canListen = () => !!SR || (S.cfg.localAsr && localOk());
export const WAKE = /(?:헤이\s*|안녕\s*)?(?:자비스|쟈비스|자비쓰|재비스|jarvis)(?:야|님)?[\s,.!?]*/i;
const ERR = { 'not-allowed': '마이크를 쓸 수 없습니다. 주소창 왼쪽의 자물쇠를 눌러 마이크를 허용하세요.', 'service-not-allowed': '이 브라우저에서 음성 인식이 막혀 있습니다. 크롬(아이폰은 사파리)에서 열어 주세요.', 'audio-capture': '마이크를 찾지 못했습니다. 연결 상태를 확인하세요.', 'asr-load': '기기 안 음성 인식을 시작하지 못해 기본 방식으로 바꿨습니다. 다시 눌러 말씀하세요.', 'asr-mic': '마이크 소리를 받지 못했습니다. 다시 눌러 말씀하세요.', network: '음성 인식 서버에 연결하지 못했습니다. 인터넷 연결을 확인하세요.' };

/** mode: 'off' | 'command'(한 번 듣기) | 'wake'(부르는 말 기다리기) */
export class Listener {
  constructor(h) { this.h = h; this.mode = 'off'; this.paused = false; this.fail = 0; this.log = []; }
  command() { this.want('command'); }
  wake() { this.want('wake'); }
  off() { this.mode = 'off'; clearTimeout(this.t); this.stopRec(); this.closeMic(); this.h.mode('off'); }
  /** 지금 목소리 크기(0~1). 잴 수 없으면 null */
  level() { return this.mic?.level() ?? null; }
  closeMic() { this.mic?.close(); this.mic = null; }
  /** 왜 못 들었는지: quiet(소리가 안 들어옴) | browser(소리는 났는데 글자로 못 바꿈) | '' */
  why() { const p = this.mic?.peak; return p !== undefined && p < 0.004 ? 'quiet' : this.blank && (p === undefined || p > 0.02) ? 'browser' : ''; }
  /** 실패했을 때 보여 줄 진행 기록. 말한 내용은 넣지 않는다. */
  trace() { const b = UA.match(/(SamsungBrowser|CriOS|FxiOS|EdgA?|KAKAOTALK|NAVER|Chrome|Version)[\/ (]*[\d.]*/)?.[0] || '브라우저 모름', os = UA.match(/Android [\d.]+|OS \d+_\d+/)?.[0] || ''; return `${os} ${b} ${this.local ? '기기안 ' : ''}${this.log.join(' ')}`.trim(); }
  note(k) { this.log.push(k + ((Date.now() - this.t0) / 1000).toFixed(1)); if (this.log.length > 12) this.log.shift(); }
  miss() { this.h.empty(this.why(), this.mic?.name || ''); }
  /** 소리나 말이 들어온 흔적도, 오류도 없이 끝났는지 */
  get dead() { return !this.local && !this.log.some(x => /^(말|결과|오류)/.test(x)); }
  stopRec() { hearing = false; const r = this.rec; this.rec = null; if (!r) return; r.onend = r.onresult = r.onerror = null;
    if (r.local) { r.abort(); if (MOBILE) { this.closeMic(); released = new Promise(ok => setTimeout(ok, 300)); } return; }      // 아이폰은 마이크를 놓아야 소리가 원래대로 난다
    if (!MOBILE) { r.abort(); return; }
    // 휴대폰은 강제로 끊으면 뒤이은 말하기나 듣기가 막힐 수 있어, 멈춘 뒤 닫힐 때까지 기다린다
    released = new Promise(ok => { const t = setTimeout(() => { r.abort(); this.note('강제닫힘'); ok(); }, 1500); r.addEventListener('end', () => { clearTimeout(t); this.note('닫힘'); ok(); }, { once: true }); });
    try { r.stop(); } catch { r.abort(); }
  }
  /** 자비스가 말하는 동안에는 자기 목소리를 듣지 않게 쉰다 */
  pause(p) { if (this.paused === p) return; this.paused = p; if (this.mode === 'off') return; if (p) this.stopRec(); else this.start(); }
  want(m) { if (!canListen()) return this.h.error('이 브라우저는 음성 인식을 지원하지 않습니다. 크롬(아이폰은 사파리)에서 열거나 글로 입력하세요.'); this.mode = m; this.log = []; this.t0 = Date.now(); this.again = false; this.text = ''; this.blank = false; if (this.mic) this.mic.peak = 0; this.h.mode(m); this.stopRec(); if (!this.paused) this.start(); }
  async start() {
    clearTimeout(this.t); this.ending = false; if (MOBILE) { hush(); hearing = true; }
    // 휴대폰의 '계속 듣기'는 결과가 오지 않거나 겹쳐 오는 일이 있어 한 번씩 듣는다
    const local = this.local = S.cfg.localAsr && localOk(), r = this.rec = local ? new LocalRecognition() : new SR(); r.lang = 'ko-KR'; r.continuous = local ? this.mode === 'wake' : !MOBILE; r.interimResults = true; const born = Date.now();
    for (const [k, n] of [['start', '시작'], ['audiostart', '소리'], ['speechstart', '말'], ['nomatch', '불일치']]) r.addEventListener(k, () => this.note(n));
    if (local) {      // 말하는 동안에는 기다리고, 잡음이었으면 조금 더 듣는다
      const until = (k, ms) => r.addEventListener(k, () => { if (this.rec !== r || this.mode !== 'command' || this.ending) return; clearTimeout(this.t); this.t = setTimeout(() => this.finish(), ms); });
      until('speechstart', 30000); until('nomatch', 6000); r.addEventListener('solving', () => { if (this.rec === r) this.h.interim('글자로 바꾸고 있습니다.'); });
    }
    r.onresult = e => {
      if (local && !e.results[0].isFinal) { this.h.interim(e.results[0][0].transcript); return; }
      if (!this.text) this.note('결과');
      // 엣지는 못 알아들으면 빈 글자를 결과로 보낸다. 들은 것으로 치지 않는다.
      if (![...e.results].some(x => x[0].transcript.trim())) { this.blank = true; return; }
      this.fail = 0; let s = ''; for (const x of e.results) { const w = x[0].transcript; s = MOBILE && s && w.trim().startsWith(s.trim()) ? w : s + w; }   // 안드로이드는 앞말을 다시 붙여 보내기도 한다
      if (this.mode === 'wake') {
        const i = s.search(WAKE); if (i < 0) { if (e.results.length > 12) { this.stopRec(); this.start(); } return; }
        s = s.slice(i).replace(WAKE, ''); if (!this.woke) { this.woke = true; this.h.woke(); }
      }
      this.text = s.trim(); this.h.interim(this.text); clearTimeout(this.t);
      this.t = setTimeout(() => this.finish(), local ? 50 : this.text ? (MOBILE && e.results[e.results.length - 1].isFinal ? 500 : 1200) : 3500);
    };
    r.onerror = e => { this.note('오류:' + e.error); if (ERR[e.error]) { this.off(); this.h.error(ERR[e.error], e.error); } };
    r.onend = () => {
      if (this.rec !== r) return; this.rec = null; hearing = false; this.note('끝'); if (this.text) return this.finish();
      if (this.mode === 'command' && !this.ending && !this.again && Date.now() - born < 1500) { this.again = true; this.t = setTimeout(() => { if (this.mode === 'command' && !this.rec && !this.paused) this.start(); }, 250); return; }   // 켜지자마자 꺼지면 한 번 더
      if (this.mode === 'command') { this.miss(); return; }
      if (this.mode === 'wake' && !this.paused) { this.fail = Date.now() - born < 1500 ? this.fail + 1 : 0; setTimeout(() => { if (this.mode === 'wake' && !this.rec && !this.paused) this.start(); }, Math.min(15000, 300 * 2 ** this.fail)); }
    };
    // 마이크 허용 창을 읽는 시간은 빼고, 실제로 듣기 시작한 뒤부터 센다
    r.onaudiostart = () => { if (this.rec === r && this.mode === 'command' && !this.text) { clearTimeout(this.t); this.t = setTimeout(() => this.finish(), 8000); } };
    // 아무 신호도 주지 않는 브라우저에서 끝없이 듣는 척하지 않는다
    r.onstart = () => { if (this.rec === r && this.mode === 'command' && !this.text) { clearTimeout(this.t); this.t = setTimeout(() => this.finish(), 12000); } };
    if (MOBILE) { await released; if (this.rec !== r) return; }
    if (this.mic?.track.readyState === 'ended') this.closeMic();   // 마이크를 뽑았다 꽂은 경우
    if ((OWN_MIC || local) && !this.mic) {
      try {
        const st = await navigator.mediaDevices.getUserMedia({ audio: local ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : true });
        if (this.rec !== r) { st.getTracks().forEach(t => t.stop()); return; }
        this.mic = new Mic(st);
      } catch (e) {
        if (this.rec !== r) return; const k = { NotAllowedError: 'not-allowed', NotFoundError: 'audio-capture' }[e.name];
        if (k || local) { this.off(); this.h.error(ERR[k || 'asr-mic']); return; }
      }
    }
    if (this.mode === 'command') this.t = setTimeout(() => this.finish(), 25000);
    try { if (local) r.start(this.mic); else if (this.mic) r.start(this.mic.track); else r.start(); } catch (e) { this.off(); this.h.error('음성 인식을 시작하지 못했습니다: ' + e.message); }
  }
  finish(late) {
    if (this.local && this.ending && this.rec && !this.text && !late) return;      // 글자로 바꾸는 중에 한 번 더 눌러도 버리지 않는다
    clearTimeout(this.t);
    // 글자가 아직 없으면 바로 끊지 않고, 지금까지 들은 것을 글자로 바꿀 틈을 준다
    if (!this.text && !this.woke && this.rec && !this.ending) { this.ending = true; try { this.rec.stop(); } catch { /* 시작 전이면 아래에서 끝난다 */ } this.t = setTimeout(() => this.finish(true), this.local ? 20000 : 1500); return; }
    const s = this.text, woke = this.woke; this.text = ''; this.woke = false; this.stopRec();
    if (s) return this.h.final(s);
    if (woke) return this.command();              // "자비스"만 부르면 다음 말을 기다린다
    this.miss();
  }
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
