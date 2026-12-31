// 자비스의 얼굴: 목소리에 반응하는 입체 구체와 계기 고리.
// 그래픽카드 없이 2D 캔버스로만 그리고, 상태에 따라 프레임 수를 낮춘다.
import { S } from './state.js';

const TONE = { idle: [64, 176, 226], listening: [222, 245, 255], thinking: [255, 184, 77], speaking: [96, 224, 255] };
const still = matchMedia('(prefers-reduced-motion: reduce)'), TAU = Math.PI * 2;
let cv, g, state = 'idle', raf = 0, last = 0, slow = 0, autoEco = false, col = [...TONE.idle], phase = 0, level = 0, kickLv = 0, born = 0, meter = null, gauge = null, focus = true;
let pts = [], glow = null, glowKey = '';

/** 저사양 모드인지: 직접 고르거나, 부품이 낮거나, 실제로 느리면 켠다 */
export const isEco = () => S.cfg.perf === 'eco' || (S.cfg.perf === 'auto' && (autoEco || (navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 2));
export function initHud(canvas) {
  cv = canvas; g = cv.getContext('2d', { willReadFrequently: true });
  new ResizeObserver(size).observe(cv); document.addEventListener('visibilitychange', kick); still.addEventListener('change', kick);
  addEventListener('blur', () => { focus = false; }); addEventListener('focus', () => { focus = true; }); size();
}
function size() {
  const r = Math.min(devicePixelRatio || 1, isEco() ? 1 : 1.5), w = cv.clientWidth; cv.width = cv.height = Math.max(1, Math.round(w * r)); glowKey = '';
  // 구 표면에 고르게 뿌린 점. 저사양이나 작은 화면에서는 수를 줄인다.
  const n = isEco() ? 130 : w < 220 ? 200 : 460; if (pts.length !== n) pts = Array.from({ length: n }, (_, i) => { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963; return [Math.cos(a) * r, y, Math.sin(a) * r, Math.sin(i * 12.9898) * 0.5 + 0.5]; });
  draw(); kick();
}
export function setHud(s) { if (state === s) return; state = s; kick(); }
export function applyPerf() { document.documentElement.classList.toggle('eco', isEco()); size(); }
/** 말소리에 맞춰 한 번 튄다 */
export const pulse = v => { kickLv = Math.max(kickLv, v); };
/** 마이크 크기를 읽는 함수를 붙인다(0~1). 없으면 null */
export const setMeter = f => { meter = f; };
export const setGauge = v => { gauge = v; if (!raf) draw(); };
export const getLevel = () => level;
/** 켜질 때 고리와 점이 모여드는 장면 */
export function intro() { if (isEco() || still.matches) return; born = performance.now(); kick(); }

const fps = () => still.matches ? 0 : born ? 30 : state === 'idle' ? (isEco() ? 0 : focus ? 24 : 8) : isEco() ? 12 : 30;
function kick() { cancelAnimationFrame(raf); raf = 0; if (document.hidden) return; last = 0; if (!fps()) { col = [...TONE[state]]; level = 0; draw(); return; } raf = requestAnimationFrame(loop); }
function loop(t) {
  if (!fps()) return kick(); raf = requestAnimationFrame(loop); const gap = 1000 / fps(); if (last && t - last < gap - 3) return;
  const dt = last ? t - last : gap; last = t;
  if (S.cfg.perf === 'auto' && !autoEco && state !== 'idle' && !born) { slow = dt > gap * 2.2 ? slow + 1 : Math.max(0, slow - 0.2); if (slow > 25) { autoEco = true; applyPerf(); return; } }
  phase += Math.min(dt, 120) / 1000; for (let i = 0; i < 3; i++) col[i] += (TONE[state][i] - col[i]) * 0.16;
  const want = state === 'listening' ? (meter ? meter() : 0.12 + 0.08 * Math.sin(phase * 3)) : state === 'speaking' ? Math.max(kickLv, 0.22 + 0.1 * Math.sin(phase * 9)) : state === 'thinking' ? 0.16 + 0.1 * Math.sin(phase * 4) : 0;
  level += (want - level) * 0.35; kickLv *= 0.86; draw();
}

const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : 1 - (1 - x) ** 3;
function draw() {
  if (!g) return; const n = cv.width, c = n / 2, u = n / 440, rgb = col.map(Math.round), C = a => `rgba(${rgb},${a})`, act = state !== 'idle', eco = isEco();
  const age = born ? (performance.now() - born) / 1900 : 1; if (born && age >= 1) born = 0; const k = i => ease(age * 1.7 - i * 0.14);
  g.clearRect(0, 0, n, n);
  const arc = (r, a, b, w, al) => { g.beginPath(); g.arc(c, c, r * u, a, b); g.lineWidth = w * u; g.strokeStyle = C(al); g.stroke(); };

  // 빛 번짐은 미리 그려 두고 붙인다
  const key = rgb.map(x => x >> 3).join() + n; if (key !== glowKey) { glowKey = key; glow ||= document.createElement('canvas'); const m = glow.width = glow.height = Math.max(2, Math.round(300 * u)), x = glow.getContext('2d'), h = x.createRadialGradient(m / 2, m / 2, 0, m / 2, m / 2, m / 2); h.addColorStop(0, C(0.75)); h.addColorStop(0.18, C(0.36)); h.addColorStop(0.5, C(0.1)); h.addColorStop(1, C(0)); x.fillStyle = h; x.fillRect(0, 0, m, m); }
  const gs = 300 * u * (0.95 + level * 0.7) * k(0); g.globalAlpha = act ? 1 : 0.75; g.drawImage(glow, c - gs / 2, c - gs / 2, gs, gs); g.globalAlpha = 1;

  // 점으로 이루어진 구. 소리가 커지면 표면이 일렁인다.
  const R = 92 * u * k(0), ay = phase * (act ? 0.55 : 0.16), ax = 0.42 + Math.sin(phase * 0.21) * 0.12, cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax), bins = [[], [], [], []];
  for (const [x, y, z, f] of pts) {
    const w = 1 + level * 0.55 * Math.sin(y * 5 + phase * 6 + f * 2) * (0.4 + f) + (1 - k(1)) * (0.6 + f * 1.6), X = x * cy + z * sy, Z0 = z * cy - x * sy, Y = y * cx - Z0 * sx, Z = y * sx + Z0 * cx, p = 1 / (1.9 - Z * 0.62) * 1.75;
    bins[Math.min(3, Math.max(0, (Z + 1) * 2 | 0))].push(c + X * R * w * p, c + Y * R * w * p);
  }
  bins.forEach((b, i) => { g.fillStyle = C([0.2, 0.36, 0.62, 0.95][i]); const s = [1.3, 1.6, 2, 2.6][i] * u; for (let j = 0; j < b.length; j += 2) g.fillRect(b[j] - s / 2, b[j + 1] - s / 2, s, s); });

  // 기울어진 궤도 고리
  for (let i = 0; i < (eco ? 2 : 3); i++) {
    const q = k(i + 1); if (!q) continue; const rx = (118 + i * 9) * u, tilt = [0.32, -0.55, 1.35][i], sp = phase * [0.7, -0.5, 0.34][i] * (act ? 2 : 1);
    g.save(); g.translate(c, c); g.rotate(tilt + Math.sin(phase * 0.13 + i) * 0.06); g.beginPath(); g.ellipse(0, 0, rx, rx * [0.3, 0.38, 0.24][i], 0, sp, sp + TAU * q * 0.86); g.lineWidth = 1.3 * u; g.strokeStyle = C(0.42); g.stroke();
    g.beginPath(); g.arc(Math.cos(sp) * rx, Math.sin(sp) * rx * [0.3, 0.38, 0.24][i], 2.6 * u, 0, TAU); g.fillStyle = C(0.95); g.fill(); g.restore();
  }

  // 바깥 눈금 60칸은 실제 초침이고, 듣고 말할 때는 소리 크기만큼 자란다
  const q = k(3), sec = new Date().getSeconds(); g.lineWidth = 1.8 * u;
  for (const on of [0, 1]) {
    g.beginPath(); g.strokeStyle = C(on ? 0.9 : 0.28);
    for (let i = 0; i < 60 * q; i++) { if ((i <= sec) !== !!on) continue; const a = i / 60 * TAU - Math.PI / 2, h = (i % 5 ? 5 : 10) + level * 34 * Math.abs(Math.sin(i * 0.9 + phase * 7) * Math.sin(i * 0.37 - phase * 4)); g.moveTo(c + Math.cos(a) * 163 * u, c + Math.sin(a) * 163 * u); g.lineTo(c + Math.cos(a) * (163 + h) * u, c + Math.sin(a) * (163 + h) * u); }
    g.stroke();
  }
  const s = phase * (act ? 0.8 : 0.14), o = k(2); arc(150, s, s + 1.25 * o, 3.2, 0.85); arc(150, s + Math.PI, s + Math.PI + 1.25 * o, 3.2, 0.85); arc(156, 0, TAU * o, 0.8, 0.3);

  // CPU(왼쪽)와 메모리(오른쪽) 실제 사용률
  if (gauge) {
    const e = k(4), span = 1.15; g.font = `600 ${12 * u}px Bahnschrift, sans-serif`; g.textBaseline = 'middle';
    [[gauge.cpu, Math.PI + span / 2, -1, 'CPU'], [gauge.mem, -span / 2, 1, 'MEM']].forEach(([v, a0, d, t], i) => {
      const hot = v >= 90, len = span * v / 100 * e; g.beginPath(); g.arc(c, c, 207 * u, i ? -span / 2 : Math.PI - span / 2, i ? span / 2 : Math.PI + span / 2); g.lineWidth = 2 * u; g.strokeStyle = C(0.16); g.stroke();
      const from = i ? span / 2 : Math.PI - span / 2; g.beginPath(); g.arc(c, c, 207 * u, from, from + (i ? -len : len), !!i); g.lineWidth = 4.5 * u; g.strokeStyle = hot ? '#ffb84d' : C(0.9); g.stroke();
    });
  }
}
