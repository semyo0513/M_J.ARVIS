// 화면과 기능을 잇는 곳
import { S, CONFIG, init, save, load, useBackend, newState, uid } from './state.js';
import { Desk } from './desk.js';
import { ask, warm, pickBrain, claudeCode, listModels } from './ai.js';
import { Speaker, Listener, sound, ack, ring, voices, pickVoice, clap, canListen, MOBILE, IOS, IN_APP, hush, askPhrase, wakeAudio, unlocked } from './voice.js';
import * as asr from './asr.js';
import { initHud, setHud, applyPerf, setMeter, setGauge, getLevel, intro, isEco } from './hud.js';
import { tryLocal, uiTools, openTool, systemPrompt, weatherData, briefing, hhmm } from './skills.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const desk = new Desk();

// ---------- 설치형인지 판단 ----------
const hash = new URLSearchParams(location.hash.slice(1)).get('t');
if (hash) { sessionStorage.setItem('t', hash); history.replaceState(null, '', location.pathname); }
const token = sessionStorage.getItem('t');
const DESKTOP = location.hostname === 'localhost' && !!token;

// ---------- 상태 표시 ----------
const LABEL = { idle: '대기 중', listening: '듣고 있습니다', thinking: '생각하고 있습니다', speaking: '말하고 있습니다' };
let job = null, codeJob = null, tab = 'talk', image = '', listenMode = 'off';
function setState(s) {
  document.body.dataset.state = s; setHud(s); $('status').textContent = s === 'idle' && listenMode === 'wake' ? '"자비스"라고 불러 주세요' : LABEL[s];
  $('mic').setAttribute('aria-pressed', String(s === 'listening')); tellOverlay();
}
// 다른 프로그램 위의 작은 자비스에 지금 상태와 말을 보낸다
let ovT = 0, ovLast = '';
function tellOverlay() {
  if (!DESKTOP || !desk.on) return; ovT ||= setTimeout(() => {
    ovT = 0; const state = document.body.dataset.state, text = state === 'idle' ? '' : $('caption').textContent, level = state === 'idle' ? 0 : Math.round(getLevel() * 20) / 20, k = state + text + level;
    if (k !== ovLast) { ovLast = k; desk.call('overlay', { state, text, level }).catch(() => {}); } if (state !== 'idle' && !document.hasFocus()) tellOverlay();
  }, 140);
}
function refresh() {
  setState(listenMode === 'command' ? 'listening' : speaker.busy ? 'speaking' : job || (tab === 'code' && codeJob) ? 'thinking' : 'idle');
  const busy = tab === 'code' ? codeJob : job; $('stop').hidden = !(busy || speaker.busy); $('send').hidden = !$('stop').hidden;
  const inCode = tab === 'code' && canCode(); $('input').placeholder = inCode ? '클로드코드에 맡길 일' : '무엇을 도와드릴까요?';
}
const caption = t => { $('caption').textContent = t.replace(/[*#`]/g, '').replace(/\s+/g, ' ').trim().slice(-160); tellOverlay(); };
// 지금 무엇을 하고 있는지 단계로 보여 준다
let steps = [];
function step(name, detail) {
  const now = performance.now(), prev = steps[steps.length - 1]; if (prev && !prev.end) prev.end = now; if (name) steps.push({ name, detail: detail || '', at: now }); drawSteps();
}
const clearSteps = () => { steps = []; drawSteps(); };
function drawSteps() {
  const on = steps.length > 0; $('steps').hidden = !on; $('chips').hidden = on; if (!on) return;
  $('steps').replaceChildren(...steps.slice(-3).map(s => { const l = el('li', s.bad ? 'bad' : s.end ? '' : 'now'), x = el('span', '', s.name + (s.detail ? '  ' + s.detail : '')); l.append(el('i'), x, el('b', '', s.note || (s.end ? ((s.end - s.at) / 1000).toFixed(1) + '초' : ''))); return l; }));
}
let toastT = 0;
function toast(t, err) { const e = $('toast'); e.textContent = t; e.className = err ? 'err' : ''; e.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { e.hidden = true; }, err ? 7000 : 3500); }
function confirmBox(text) { return new Promise(ok => { $('askText').textContent = text; const d = $('askDlg'); let v = false; $('askYes').onclick = () => { v = true; d.close(); }; $('askNo').onclick = () => d.close(); d.onclose = () => ok(v); d.showModal(); }); }

// ---------- 대화 표시 (HTML을 해석하지 않고 글로만 그린다) ----------
function inline(box, s) {
  let last = 0; for (const m of s.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)"']+)/g)) {
    box.append(s.slice(last, m.index)); last = m.index + m[0].length;
    if (m[1]) box.append(el('code', '', m[1])); else if (m[2]) box.append(el('b', '', m[2]));
    else { const a = el('a', '', m[3] || m[5]); a.href = m[4] || m[5]; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.onclick = e => { if (desk.on && DESKTOP) { e.preventDefault(); desk.tool('open_url', { url: a.href }).catch(x => toast(x.message, true)); } }; box.append(a); }
  }
  box.append(s.slice(last));
}
function markdown(box, t) {
  box.replaceChildren();
  t.split(/```/).forEach((part, i) => {
    if (i % 2) {
      const code = part.replace(/^[\w+-]*\n/, ''), pre = el('pre'), b = el('button', 'copy', '코드 복사'); b.type = 'button'; b.onclick = () => copy(code, '코드를 복사했습니다.'); pre.append(el('code', '', code)); box.append(b, pre); return;
    }
    part.split('\n').forEach((line, n, all) => {
      const li = line.match(/^\s*[-*•]\s+(.*)/), h = line.match(/^#{1,6}\s+(.*)/);
      if (li || h) { const x = el('span', li ? 'li' : 'h'); if (li) x.append('· '); inline(x, (li || h)[1]); box.append(x); } else { inline(box, line); if (n < all.length - 1) box.append('\n'); }
    });
  });
}
function add(log, role, text, img) {
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 120, d = el('div', 'msg ' + role);
  if (img) { const i = el('img'); i.src = 'data:image/jpeg;base64,' + img; i.alt = '첨부한 이미지'; d.append(i); }
  const body = el('div'); role === 'ai' ? markdown(body, text) : body.textContent = text; d.append(body); log.append(d); while (log.children.length > CONFIG.CHAT_KEEP) log.firstChild.remove();
  if (near || role === 'user') log.scrollTop = log.scrollHeight; return body;
}
/** 흘러오는 답을 화면에 모아 그린다. 글자마다 그리지 않아 느린 PC에서도 끊기지 않는다. */
function streamer(log, live) {
  let box = null, text = '', t = 0; const draw = () => { t = 0; if (!box) return; const near = log.scrollHeight - log.scrollTop - log.clientHeight < 120; markdown(box, text); if (near) log.scrollTop = log.scrollHeight; if (live) caption(text); };
  return { push(s) { if (!box) { if (!s.trim()) return; box = add(log, 'ai', ''); text = ''; } text += s; t ||= setTimeout(draw, 120); }, cut() { clearTimeout(t); draw(); box = null; }, end() { clearTimeout(t); draw(); } };
}
function keep(role, text) { S.chat.push({ role, text, at: Date.now() }); if (S.chat.length > CONFIG.CHAT_KEEP) S.chat.splice(0, S.chat.length - CONFIG.CHAT_KEEP); save(); }
async function copy(t, msg) { try { await navigator.clipboard.writeText(t); toast(msg); } catch { toast('복사하지 못했습니다. 창을 한 번 누른 뒤 다시 시도하세요.', true); } }

// ---------- 말하기·듣기 ----------
const speaker = new Speaker(on => {
  listener.pause(on); refresh();
  if (!on && speaker.wasOn && !job && spoken && S.cfg.follow && listenMode !== 'command') { spoken = false; listener.command(); }
  speaker.wasOn = on;
}, (why, lost) => {
  const box = add($('log'), 'err', `휴대폰이 소리를 막았습니다. 아래 단추를 누르면 읽어 드립니다. 그래도 안 들리면 음량과 무음 모드를 확인하세요.\n진단: ${why}, ${listener.trace()}`), b = el('button', 'replay');
  b.type = 'button'; b.textContent = '눌러서 듣기'; b.onclick = () => { spoken = false; speaker.replay(lost); }; box.append(b); $('log').scrollTop = 1e9;
});
let spoken = false;     // 말로 시작한 대화인지
const listener = new Listener({
  mode: m => { listenMode = m; refresh(); if (m === 'command') caption('말씀하세요.'); },
  woke: () => { sound('yes_sir'); listenMode = 'command'; refresh(); }, interim: t => caption(t || '말씀하세요.'),
  final: t => { deaf = 0; rest(); spoken = true; submit(t, true); }, empty: (why, mic) => {
    // 효과음 때문에 인식이 먹통이 되는 휴대폰이면 효과음을 스스로 끈다
    if (MOBILE && S.cfg.sounds && listener.dead && ++deaf >= 2) { deaf = 0; if (IOS && S.cfg.iosClip !== false) { S.cfg.iosClip = false; save(); add($('log'), 'note', '음성 인식이 잘 되도록 누를 때 나는 소리를 "네, ' + S.cfg.callMe + '"으로 바꿨습니다.'); } else { S.cfg.sounds = false; save(); add($('log'), 'note', '음성 인식이 잘 되도록 이 휴대폰의 효과음을 껐습니다. 설정에서 다시 켤 수 있습니다.'); const b = document.querySelector('[data-cfg="sounds"]'); if (b) b.checked = false; } }
    rest(); const chrome = !/Edg\//.test(navigator.userAgent);
    const m = why === 'quiet' ? `마이크에서 소리가 들어오지 않습니다(${mic || '기본 마이크'}). 마이크 ${MOBILE ? '권한과 연결된 이어폰을 확인하세요.' : '전원과 윈도우 설정의 입력 장치를 확인하세요.'}`
      : why === 'browser' ? `목소리는 들리지만 ${chrome ? '브라우저가' : '엣지가'} 글자로 바꾸지 못했습니다. ${chrome ? '다시 말씀해 주세요.' : DESKTOP ? '크롬을 설치한 뒤 자비스를 다시 켜 주세요.' : '크롬에서 열어 주세요.'}`
      : IN_APP ? '이 앱 안에서는 음성 인식이 막혀 있을 수 있습니다. 크롬(아이폰은 사파리)에서 열어 주세요.'
      : '들은 말이 없습니다. 다시 눌러 말씀하세요.';
    caption(m); if (why || MOBILE) add($('log'), 'err', m + (MOBILE ? ` 급하면 입력칸을 누르고 키보드의 마이크로 말씀하세요.\n진단: ${listener.trace()}` : ''));
  }, error: (t, code) => { listenMode = 'off'; if (code === 'asr-load') { S.cfg.localAsr = false; save(); if (S.cfg.wake && canListen()) setTimeout(rest, 500); } refresh(); if (code) caption(t); toast(t, true); if (MOBILE) add($('log'), 'err', `${t}\n진단: ${listener.trace()}`); }
});
setMeter(() => listener.level());
const rest = () => S.cfg.wake ? listener.wake() : listener.off();
let cue = null, deaf = 0;     // 휴대폰에서 듣기 전에 내는 효과음, 효과음 뒤 듣기가 먹통이었던 횟수
/** 아이폰: 원래 음성을 낸 뒤 듣는다. 처음 누를 때는 말하기 허용부터 소리 없이 받는다. */
function iosCue(me) {
  if (!S.cfg.sounds || S.cfg.iosClip === false) return S.cfg.speak ? askPhrase(`네, ${S.cfg.callMe}.`, S.cfg.sounds ? 1 : 0) : null;
  wakeAudio(); const ready = S.cfg.speak && !unlocked ? askPhrase('네', 0) : Promise.resolve();
  return ready.then(() => cue === me && !me.skip ? sound('standby', 0.5) : null);
}
function talk() {
  if (listenMode === 'command') { listener.finish(); return; }
  if (cue) { cue.skip = true; hush(); return; }                 // 효과음 도중에 한 번 더 누르면 바로 듣는다
  stopAll(false);
  if (!MOBILE) { sound('standby', 0.35); listener.command(); }
  else {
    navigator.vibrate?.(30);
    const first = IOS ? (S.cfg.speak || S.cfg.sounds) && iosCue : S.cfg.sounds && (() => sound('standby', 0.35));
    if (!first) listener.command();
    else { listener.off(); const me = cue = {}; caption('준비합니다.'); Promise.resolve(first(me)).then(() => { if (cue !== me) return; cue = null; listener.command(); }); }
  }
  warm(desk, systemPrompt(desk, false));
}
function stopAll(note = true) {
  cue = null;
  const had = job || speaker.busy || codeJob; if (tab === 'code' && codeJob) codeJob.abort(); else { job?.abort(); routineStop = true; } speaker.stop();
  if (note && had) caption('멈췄습니다.'); refresh();
}

// ---------- 요청 처리 ----------
const ctx = { desk, openUrl: async url => {
  if (desk.on && DESKTOP) { await desk.tool('open_url', { url }); return; }
  const w = window.open(url, '_blank'); if (w) { w.opener = null; return; }
  add($('log'), 'ai', `브라우저가 새 창을 막았습니다. 눌러서 여세요: [페이지 열기](${url.replace(/\)/g, '%29')})`); return '팝업이 막혀 링크를 화면에 표시했습니다.';
} };
const NAMES = { open_app: '프로그램 열기', open_url: '웹페이지 열기', list_windows: '열린 창 확인', window: '창 배치', read_ui: '화면 읽기', ui_action: '화면 조작', screenshot: '화면 캡처', mouse: '마우스', type_text: '글 입력', press_key: '키 입력', clipboard: '클립보드', volume: '소리 조절', media: '재생 조작', find_files: '파일 찾기', arrange_windows: '창 나란히 놓기', brightness: '밝기 조절', recent_files: '최근 파일 찾기', large_files: '큰 파일 찾기', ToolSearch: '도구 준비', list_folder: '폴더 보기', open_path: '파일 열기', read_file: '파일 읽기', write_file: '파일 쓰기', run_powershell: '명령 실행', system_info: 'PC 상태 확인', power: '전원', news: '뉴스', read_webpage: '웹페이지 읽기', set_timer: '타이머', set_alarm: '알람', todo: '할 일', memo: '메모', remember: '기억하기', weather: '날씨', web_search: '웹 검색', WebSearch: '웹 검색', WebFetch: '웹페이지 읽기', Read: '파일 읽기', Write: '파일 쓰기', Edit: '파일 수정', Bash: '명령 실행', PowerShell: '명령 실행', Glob: '파일 찾기', Grep: '내용 찾기' };
const about = a => (typeof a === 'string' ? a : a && typeof a === 'object' ? String(a.name || a.url || a.query || a.reason || a.path || a.window || a.label || a.action || '') : '').slice(0, 80);
const toolLine = (log, n, a) => { const d = about(a); add(log, 'tool', (NAMES[n] || n) + (d ? ': ' + d : '')); step(NAMES[n] || n, d); };

let routineStop = false;
async function submit(text, voice) {
  text = text.trim(); if (!text && !image) return; if (!voice) spoken = false;
  const clean = text.replace(/^(?:헤이\s*)?자비스(?:야)?[\s,]+/, '');
  if (/^(그만|멈춰|중지|조용히? ?해?|스톱)(해|해줘| ?해 ?줘)?[.!]?$/.test(clean)) { stopAll(); sound('interrupt_' + (1 + Math.floor(Math.random() * 4))); return; }
  const m = clean.match(/^클로드(?:코드| 코드)?(?:야|에게|한테|에)?[,\s]+(.+)/s);
  if ((tab === 'code' && !voice && canCode()) || m) { if (canCode()) return sendCode(m ? m[1] : text); showTab('code'); return; }
  const r = S.routines.find(r => r.phrase.replace(/\s/g, '') === clean.replace(/[\s.!]/g, ''));
  if (r) { add($('log'), 'user', text); routineStop = false; for (const s of r.steps.split('\n').map(x => x.trim()).filter(Boolean)) { if (routineStop) break; await run(s, false); } return; }
  return run(clean || '이 이미지를 설명해 줘.', voice, text);
}

async function run(text, voice, shown) {
  cue = null; if (job) job.abort(); speaker.stop(); const me = job = new AbortController(), img = image; setImage(''); const log = $('log'); add(log, 'user', shown || text, img); refresh();
  const history = S.chat.filter(m => m.role !== 'note').slice(-CONFIG.HISTORY_TURNS); keep('user', text);
  const out = streamer(log, true);
  try {
    const quick = img ? null : await tryLocal(text, ctx);
    if (me.signal.aborted) return;
    if (quick !== null) { add(log, 'ai', quick); caption(quick); keep('ai', quick); if (job === me) job = null; speaker.say(quick); return; }
    const brain = pickBrain(desk); if (!brain) throw needLogin() ? loginError() : new Error(S.cfg.brain === 'auto' ? '이 질문에 답하려면 AI 연결이 필요합니다. 설정에서 Gemini나 Claude API 키를 넣거나 설치형 자비스를 쓰세요. 타이머, 할 일, 날씨 같은 기본 명령은 지금도 됩니다.' : '고른 AI를 쓸 수 없습니다. 설정에서 키나 연결을 확인하세요.');
    caption('…'); steps = []; step('답 준비'); if (voice) ack();
    const tools = [...uiTools, ...(desk.on ? desk.info.tools.map(t => ({ ...t, run: a => desk.tool(t.name, a) })) : [openTool(ctx.openUrl)])];
    const answer = await ask(brain, desk, { text: brain === 'code' ? `(지금: ${new Date().toLocaleString('ko-KR', { dateStyle: 'full', timeStyle: 'short' })})\n${text}` : text, image: img, history, tools, signal: me.signal, system: systemPrompt(desk, true), systemStable: systemPrompt(desk, false),
      onText: t => { if (!me.signal.aborted) { if (steps.length && !steps[steps.length - 1].end) step(); out.push(t); speaker.feed(t); } }, onTool: (n, a) => { if (me.signal.aborted) return; out.cut(); toolLine(log, n, a); caption((NAMES[n] || n) + ' 중'); } });
    out.end(); keep('ai', answer); speaker.flush();
  } catch (e) {
    out.end();
    if (me.signal.aborted || e.name === 'AbortError') add(log, 'note', '중지했습니다.');
    else { console.error(e); if (e.code === 'login') checkAccount().then(() => openLogin()); const t = e instanceof TypeError && /fetch/i.test(e.message) ? '인터넷에 연결하지 못했습니다. 연결을 확인하고 다시 시도하세요.' : e.message; add(log, 'err', t); caption(t); if (!MOBILE || !S.cfg.speak) sound('camera_fail', 0.35); spoken = false; speaker.say(t.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ')); }
  } finally { if (job === me) { job = null; step(); const n = steps; setTimeout(() => { if (steps === n && !job) clearSteps(); }, 2500); } refresh(); }
}

// ---------- 클로드코드 작업 ----------
const canCode = () => desk.on && desk.info.claude && desk.account?.loggedIn !== false;
async function sendCode(text) {
  showTab('code'); const c = S.code, log = $('codeLog'); if (codeJob) return toast('이전 작업이 끝난 뒤에 보내거나 중지하세요.', true);
  if (!c.cwd && !(await chooseFolder())) return;
  const img = image; setImage(''); add(log, 'user', text, img); const me = codeJob = new AbortController(); refresh(); const out = streamer(log, false); const rec = t => { c.log.push(t); c.log.splice(0, Math.max(0, c.log.length - 60)); save(); }; rec({ role: 'user', text });
  try {
    const a = await claudeCode(desk, 'code', { signal: me.signal, onSession: s => { c.session = s; save(); }, onText: t => out.push(t), onTool: (n, d) => { out.cut(); toolLine(log, n, d); }, send: { prompt: text, image: img, cwd: c.cwd, mode: c.mode, model: c.model, session: c.session } });
    out.end(); rec({ role: 'ai', text: a }); sound('end_of_report', 0.35); speaker.say(document.hidden || tab !== 'code' ? '클로드코드 작업이 끝났습니다.' : '');
  } catch (e) { out.end(); if (e.code === 'login') checkAccount().then(() => openLogin()); add(log, e.name === 'AbortError' ? 'note' : 'err', e.name === 'AbortError' ? '중지했습니다. 이어서 말하면 하던 작업을 계속합니다.' : e.message); }
  finally { codeJob = null; if (!job) clearSteps(); refresh(); }
}
async function chooseFolder() { try { const p = await desk.call('pickFolder'); if (!p) return false; if (p !== S.code.cwd) { S.code.cwd = p; newCode(); } save(); renderCode(); return true; } catch (e) { toast(e.message, true); return false; } }
function newCode() { S.code.session = ''; S.code.log = []; save(); $('codeLog').replaceChildren(); codeHello(); }
const codeHello = () => add($('codeLog'), 'note', '폴더를 고르고 맡길 일을 적으세요. 파일을 바꾸거나 명령을 실행하기 전에 승인 창이 뜹니다.');
function renderCode() {
  const on = canCode(); $('codeOn').hidden = !on; $('codeOff').hidden = on; $('codeSteps').hidden = desk.on; $('codeLogin').hidden = !(DESKTOP && desk.on);
  $('codeWhy').textContent = desk.on ? DESKTOP ? '클로드에 연결하면 폴더를 정해 파일 만들기, 고치기, 정리하기를 맡길 수 있습니다.' : '설치형 자비스에서 클로드에 먼저 로그인하세요.' : '클로드코드는 내 PC에서 실행되므로 웹 버전만으로는 쓸 수 없습니다. 설치형 자비스를 연결하면 이 화면에서 바로 일을 맡길 수 있습니다.';
  $('cwdBtn').textContent = S.code.cwd ? '폴더: ' + S.code.cwd : '작업할 폴더 고르기'; $('cwdBtn').title = S.code.cwd; $('codeMode').value = S.code.mode; $('codeModel').value = S.code.model;
}

// ---------- 목록 ----------
function rows(id, list, none, make) { const u = $(id); u.replaceChildren(...(list.length ? list.map(make) : [el('li', 'none', none)])); }
const btn = (t, f, label) => { const b = el('button', '', t); b.type = 'button'; b.onclick = f; if (label) b.setAttribute('aria-label', label); return b; };
const changed = () => { save(); render(); };
function render() {
  const li = (...x) => { const l = el('li'); l.append(...x); return l; };
  rows('todos', [...S.todos].sort((a, b) => a.done - b.done), '할 일이 없습니다.', x => { const c = el('input'); c.type = 'checkbox'; c.checked = x.done; c.setAttribute('aria-label', x.text + ' 완료'); c.onchange = () => { x.done = c.checked; changed(); }; return li(c, el('span', x.done ? 'done' : '', x.text), btn('삭제', () => { S.todos = S.todos.filter(y => y !== x); changed(); }, x.text + ' 삭제')); });
  rows('memos', S.memos, '메모가 없습니다.', x => li(el('span', '', x.text), btn('복사', () => copy(x.text, '메모를 복사했습니다.')), btn('삭제', () => { S.memos = S.memos.filter(y => y !== x); changed(); }, '메모 삭제')));
  rows('facts', S.facts, '"나는 2학년 담임이야 기억해줘"처럼 말하면 기억합니다.', x => li(el('span', '', x), btn('잊기', () => { S.facts = S.facts.filter(y => y !== x); changed(); }, x + ' 잊기')));
  rows('alarms', S.alarms.slice(0, 6), '없음', x => li(el('span', '', `${hhmm(x.at)} ${x.label}`), btn('취소', () => { S.alarms = S.alarms.filter(y => y !== x); changed(); }, x.label + ' 알림 취소')));
  rows('routines', S.routines, '아직 없습니다.', x => li(el('span', '', `${x.phrase}\n${x.steps.replace(/\n/g, ' → ')}`), btn('실행', () => { showTab('talk'); submit(x.phrase); }), btn('고치기', () => { $('rtName').value = x.phrase; $('rtSteps').value = x.steps; $('rtSteps').focus(); }), btn('삭제', () => { S.routines = S.routines.filter(y => y !== x); changed(); }, x.phrase + ' 삭제')));
  $('chips').replaceChildren(...['브리핑', '10분 타이머', '할 일 보여줘', ...(desk.on ? ['이 창 내용 요약해줘', '컴퓨터 상태'] : ['날씨']), ...S.routines.slice(0, 2).map(r => r.phrase), '도움말'].map(t => btn(t, () => { showTab('talk'); submit(t); })));
  if (DESKTOP && desk.on) desk.call('alarms', { list: S.alarms.map(({ at, label }) => ({ at, label })) }).catch(() => {});
}
function badges() {
  const b = pickBrain(desk), n = { code: '클로드코드', claude: 'Claude', gemini: 'Gemini' }[b]; $('brainBadge').textContent = n || (needLogin() ? '클로드 로그인' : 'AI 연결 필요'); $('brainBadge').className = 'badge ' + (n ? 'on' : 'warn');
  $('deskBadge').textContent = desk.on ? 'PC 연결됨' : DESKTOP ? 'PC 연결 끊김' : '웹 버전'; $('deskBadge').title = $('deskBadge').textContent; $('deskBadge').setAttribute('aria-label', $('deskBadge').textContent); $('deskBadge').className = 'badge ' + (desk.on ? 'on' : DESKTOP ? 'warn' : '');
  document.body.classList.toggle('linked', desk.on); $('pc').hidden = !desk.on; $('miniBtn').hidden = !(DESKTOP && desk.on); $('fullBtn').hidden = !document.fullscreenEnabled;
  $('pairState').textContent = desk.on ? '설치형 자비스와 연결되어 있습니다.' : '설치형 자비스와 연결되어 있지 않습니다.'; $('unpair').hidden = !desk.on; $('goPair').hidden = desk.on; renderCode(); render(); refresh();
}
function showTab(t) { tab = t; for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-selected', String(b.dataset.tab === t)); for (const d of document.querySelectorAll('.tab')) d.hidden = d.id !== 'tab-' + t; const l = $(t === 'code' ? 'codeLog' : 'log'); l.scrollTop = l.scrollHeight; refresh(); }

// ---------- 이미지 ----------
function setImage(b) { image = b; $('thumb').hidden = !b; if (b) $('thumb').src = 'data:image/jpeg;base64,' + b; }
async function shrink(src, w, h) { const k = Math.min(1, 1280 / Math.max(w, h)), c = document.createElement('canvas'); c.width = w * k; c.height = h * k; c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.8).split(',')[1]; }
async function useFile(f) { try { const b = await createImageBitmap(f); setImage(await shrink(b, b.width, b.height)); b.close(); $('input').focus(); } catch { toast('이미지를 읽지 못했습니다. JPG나 PNG 파일을 고르세요.', true); } }
let cam = null;
async function openCam() { try { cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } }); $('video').srcObject = cam; $('camDlg').showModal(); sound('camera_on', 0.35); } catch { toast('카메라를 쓸 수 없습니다. 연결과 권한을 확인하세요.', true); } }
$('camDlg').addEventListener('close', () => { cam?.getTracks().forEach(t => t.stop()); cam = null; });

// ---------- 설정 ----------
function fillModels() { for (const [id, k, extra] of [['gemModel', 'geminiModel', CONFIG.GEMINI_MODEL], ['claModel', 'claudeModel', CONFIG.CLAUDE_MODEL]]) { const s = $(id), have = [...s.options].map(o => o.value); for (const m of [extra, S.cfg[k]]) if (!have.includes(m)) { s.add(new Option(m, m)); have.push(m); } } }
function fillVoices() { const s = $('voiceSel'); s.replaceChildren(new Option(voices().length ? '자동 (한국어 남성 음성 우선)' : '이 기기에 한국어 음성이 없습니다', ''), ...voices().map(v => new Option(v.name.replace(/^Microsoft /, '').replace(/ - Korean.*$/, ''), v.name))); s.value = S.cfg.voice; }
function openSettings(sec) {
  fillModels(); fillVoices(); for (const i of document.querySelectorAll('[data-cfg]')) i.type === 'checkbox' ? i.checked = S.cfg[i.dataset.cfg] : i.value = S.cfg[i.dataset.cfg];
  if (DESKTOP && desk.on) { $('control').value = desk.info.controlMode; $('autostart').checked = desk.info.autostart; $('overlayOn').checked = desk.info.overlay; showAccount(); }
  $('keyNote').textContent = DESKTOP ? 'API 키는 이 PC에 윈도우 계정으로 암호화해 저장합니다.' : 'API 키는 이 브라우저에만 저장되고 각 AI 회사로만 전송됩니다. 여러 사람이 쓰는 컴퓨터에서는 넣지 마세요.';
  showAsr(); $('settings').showModal(); if (sec) $(sec).scrollIntoView();
}
document.querySelector('.dbody').addEventListener('change', async e => {
  const i = e.target, k = i.dataset.cfg; if (!k) return; S.cfg[k] = i.type === 'checkbox' ? i.checked : typeof S.cfg[k] === 'number' ? +i.value : i.value.trim(); save();
  if (k === 'wake') { if (S.cfg.wake && !canListen()) { S.cfg.wake = i.checked = false; toast('이 브라우저는 음성 인식을 지원하지 않습니다. 크롬(아이폰은 사파리)을 쓰세요.', true); } rest(); }
  if (k === 'clap') await startClap(); if (k === 'perf') applyPerf(); if (k === 'region') showWeather(); if (k === 'sounds' && S.cfg.sounds) S.cfg.iosClip = true; if (k === 'speak' && !S.cfg.speak) speaker.stop(); badges();
});
// 기기 안에서 음성 인식(베타): 켤 때 한 번 모델을 받고, 끄면 기본 방식으로 돌아간다
let asrJob = null;
async function showAsr() {
  const ok = asr.supported(), have = ok && await asr.installed(); $('asrOn').checked = S.cfg.localAsr || !!asrJob; $('asrOn').disabled = !ok; $('asrDel').hidden = !have || !!asrJob; $('asrBar').hidden = !asrJob;
  $('asrNote').textContent = !ok ? '이 브라우저에서는 쓸 수 없습니다.' : asrJob ? '모델을 받고 있습니다. 체크를 풀면 취소합니다.' : S.cfg.localAsr ? '켜져 있습니다. 목소리를 이 기기 안에서만 글자로 바꿉니다.' : have ? '모델이 이 기기에 있어 바로 켤 수 있습니다.' : `처음 켤 때 한국어 모델 ${asr.SIZE_MB}MB를 받습니다. 휴대폰은 와이파이를 권합니다.`;
}
$('asrOn').onchange = async () => {
  if (!$('asrOn').checked) { asrJob?.abort(); S.cfg.localAsr = false; save(); rest(); showAsr(); return; }
  const me = asrJob = new AbortController(); $('asrBar').value = 0; showAsr();
  try { await asr.download(p => { $('asrBar').value = p; }, me.signal); if (me.signal.aborted) return; $('asrNote').textContent = '엔진을 준비하고 있습니다.'; await asr.ready(); if (me.signal.aborted) return; S.cfg.localAsr = true; save(); rest(); toast('이제 이 기기 안에서 음성을 알아듣습니다.'); }
  catch (e) { if (!me.signal.aborted) toast(e instanceof TypeError ? '모델을 받지 못했습니다. 인터넷 연결을 확인하세요.' : e.message, true); }
  finally { if (asrJob === me) asrJob = null; showAsr(); }
};
$('asrDel').onclick = async () => { if (!(await confirmBox('이 기기에 받아 둔 음성 인식 모델을 지울까요? 다시 켜면 새로 받습니다.'))) return; S.cfg.localAsr = false; save(); rest(); await asr.remove(); showAsr(); toast('모델을 지웠습니다.'); };
async function prepareAsr() {
  if (!S.cfg.localAsr) return; if (!asr.supported() || !await asr.installed()) { S.cfg.localAsr = false; save(); if (S.cfg.wake) rest(); toast('이 기기에 음성 인식 모델이 없어 기본 방식으로 듣습니다. 설정에서 다시 켤 수 있습니다.'); return; }
  asr.ready().catch(() => {});      // 실패하면 들을 때 알리고 기본 방식으로 바꾼다
}
async function startClap() { try { await clap(S.cfg.clap, () => { if (listenMode !== 'command') talk(); }); } catch { S.cfg.clap = false; save(); toast('마이크를 쓸 수 없어 박수 감지를 껐습니다.', true); } }
for (const b of document.querySelectorAll('[data-models]')) b.onclick = async () => {
  const g = b.dataset.models === 'gemini', key = document.querySelector(`[data-cfg=${g ? 'geminiKey' : 'claudeKey'}]`).value.trim(); if (!key) return toast('API 키를 먼저 넣으세요.', true); S.cfg[g ? 'geminiKey' : 'claudeKey'] = key; save(); b.disabled = true;
  try { const l = await listModels(b.dataset.models), s = $(g ? 'gemModel' : 'claModel'), k = g ? 'geminiModel' : 'claudeModel'; if (!l.length) throw new Error('쓸 수 있는 모델이 없습니다.'); s.replaceChildren(...l.map(m => new Option(m, m))); if (!l.includes(S.cfg[k])) S.cfg[k] = l[0]; s.value = S.cfg[k]; save(); toast(`모델 ${l.length}개를 불러왔습니다. 키가 정상입니다.`); } catch (e) { toast(e.message, true); } finally { b.disabled = false; badges(); }
};
const guard = f => async () => { try { await f(); } catch (e) { toast(e.message, true); } };
$('control').onchange = async e => { try { desk.info.controlMode = await desk.call('control.set', { mode: e.target.value }); toast('PC 조작 설정을 바꿨습니다.'); } catch (x) { e.target.value = desk.info?.controlMode || 'ask'; toast(x.message, true); } };
$('autostart').onchange = guard(async () => { desk.info.autostart = $('autostart').checked = await desk.call('autostart', { on: $('autostart').checked }); });
$('overlayOn').onchange = guard(async () => { desk.info.overlay = $('overlayOn').checked = await desk.call('overlay.on', { on: $('overlayOn').checked }); });
$('copyCode').onclick = guard(async () => copy(await desk.call('web.code'), '연결 코드를 복사했습니다. 웹앱의 클로드코드 탭에 붙여 넣으세요.'));
$('resetCode').onclick = guard(async () => { if (await confirmBox('연결 코드를 새로 만들면 지금 연결된 웹앱이 모두 끊깁니다. 계속할까요?')) { await desk.call('web.reset'); toast('새 코드를 만들었습니다.'); } });
$('copyMcp').onclick = guard(async () => copy(await desk.call('mcp.command'), '명령을 복사했습니다. 터미널에 붙여 넣어 실행하세요.'));
$('goPair').onclick = () => { $('settings').close(); showTab('code'); };
$('unpair').onclick = () => { S.cfg.pairCode = ''; save(); desk.disconnect(); };
$('voiceTest').onclick = () => { const v = S.cfg.speak; S.cfg.speak = true; speaker.stop(); speaker.say(`안녕하십니까, ${S.cfg.callMe}. 자비스입니다.`); S.cfg.speak = v; };
$('exportBtn').onclick = () => { const d = JSON.parse(JSON.stringify(S)); d.cfg.geminiKey = d.cfg.claudeKey = d.cfg.pairCode = ''; d.chatSession = d.code.session = ''; const a = el('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 1)], { type: 'application/json' })); a.download = `자비스_자료_${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
$('importBtn').onclick = () => { const f = el('input'); f.type = 'file'; f.accept = '.json'; f.onchange = async () => { try { const j = JSON.parse(await f.files[0].text()); if (j.v !== 3 || !j.cfg) throw 0; if (!(await confirmBox('지금 있는 할 일, 메모, 대화를 가져온 자료로 바꿀까요?'))) return; const { geminiKey, claudeKey, pairCode } = S.cfg; load(j); Object.assign(S.cfg, { geminiKey, claudeKey, pairCode }); await save(true); location.reload(); } catch { toast('자비스에서 내보낸 파일이 아닙니다.', true); } }; f.click(); };
$('clearChat').onclick = async () => { if (!(await confirmBox('대화 내용을 모두 지울까요? 할 일과 메모는 남습니다.'))) return; S.chat = []; S.chatSession = ''; save(); $('log').replaceChildren(); toast('대화를 지웠습니다.'); };

// ---------- 시계·날씨·알림 ----------
function clock() {
  const d = new Date(); $('clock').textContent = d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }); $('date').textContent = d.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' });
  const due = S.alarms.filter(a => a.at <= Date.now()); if (!due.length) return;
  S.alarms = S.alarms.filter(a => a.at > Date.now()); changed(); ring();
  for (const a of due) { const late = Date.now() - a.at > 12e4, t = late ? `${hhmm(a.at)}에 예정된 알림이 있었습니다: ${a.label}` : `${S.cfg.callMe}, 시간이 되었습니다. ${a.label}`; add($('log'), 'ai', t); keep('ai', t); caption(t); toast(t); setTimeout(() => speaker.say(t), 2800); if (document.hidden && window.Notification?.permission === 'granted') new Notification('모두의 자비스', { body: a.label, icon: 'icon-192.png' }); }
}
async function showWeather() { if (!S.cfg.region) { $('wx').textContent = '지역 미설정'; $('wx2').textContent = '설정에서 지역을 적으면 표시됩니다.'; return; } try { const w = await weatherData(); $('wx').textContent = `${w.temp}° ${w.sky}`; $('wx2').textContent = `${w.name}, 최고 ${w.days[0].hi}° 최저 ${w.days[0].lo}°, 강수 ${w.days[0].rain}%`; } catch (e) { $('wx').textContent = '-'; $('wx2').textContent = e.message; } }
const past = [], speed = k => k >= 1024 ? (k / 1024).toFixed(1) + 'MB' : k + 'KB';
function showStats(s) {
  past.push([s.cpu, s.mem]); if (past.length > 60) past.shift(); setGauge(s); $('cpuV').textContent = s.cpu + '%'; $('memV').textContent = s.mem + '%';
  $('pcWin').textContent = s.active || '없음'; $('pcWin').title = s.active || ''; $('pcDown').textContent = speed(s.down) + '/초'; $('pcUp').textContent = speed(s.up) + '/초'; $('pcDisk').textContent = `${s.diskFreeGb}GB 남음`;
  $('pcBat').hidden = $('pcBatT').hidden = s.battery < 0; $('pcBat').textContent = s.battery + '%' + (s.charging ? ' 충전 중' : '');
  $('pcTop').replaceChildren(...(s.top || []).map(x => { const l = el('li'); l.append(el('span', '', x.name), el('b', '', speed(x.mb).replace('KB', 'MB').replace(/(\d\.\d)MB/, '$1GB'))); return l; }));
  const c = $('trace'), w = c.width = c.clientWidth * Math.min(2, devicePixelRatio), h = c.height = c.clientHeight * Math.min(2, devicePixelRatio), g = c.getContext('2d'); if (!w) return;
  [['#60d4ff', 0], ['#ffb84d', 1]].forEach(([color, i]) => { g.beginPath(); past.forEach((p, n) => g.lineTo(w - (past.length - 1 - n) * w / 59, h - 3 - p[i] / 100 * (h - 6))); g.lineWidth = 1.5 * Math.min(2, devicePixelRatio); g.strokeStyle = color; g.stroke(); });
}
const stats = () => { if (desk.on) desk.call('stats', { on: !document.hidden && innerWidth > 1080 }).then(showStats).catch(() => {}); };

// ---------- 이벤트 ----------
$('reactor').onclick = $('mic').onclick = talk; $('stop').onclick = () => stopAll();
$('composer').onsubmit = e => { e.preventDefault(); const t = $('input').value; if (!t.trim() && !image) return; $('input').value = ''; grow(); submit(t); };
const grow = () => { const i = $('input'); i.style.height = 'auto'; i.style.height = Math.min(140, i.scrollHeight + 2) + 'px'; }; $('input').oninput = () => { grow(); if (tab !== 'code') warm(desk, systemPrompt(desk, false)); };
$('input').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); } };
$('input').onpaste = e => { const f = [...e.clipboardData.files].find(f => f.type.startsWith('image/')); if (f) { e.preventDefault(); useFile(f); } };
document.addEventListener('dragover', e => e.preventDefault()); document.addEventListener('drop', e => { e.preventDefault(); const f = [...e.dataTransfer.files].find(f => f.type.startsWith('image/')); if (f) useFile(f); });
$('attach').onclick = () => $('file').click(); $('file').onchange = e => { if (e.target.files[0]) useFile(e.target.files[0]); e.target.value = ''; }; $('thumb').onclick = () => setImage('');
$('cam').onclick = openCam; $('camClose').onclick = () => $('camDlg').close(); $('camShot').onclick = async () => { const v = $('video'); if (!v.videoWidth) return; setImage(await shrink(v, v.videoWidth, v.videoHeight)); $('camDlg').close(); $('input').focus(); };
for (const b of document.querySelectorAll('nav button')) b.onclick = () => showTab(b.dataset.tab);
$('setBtn').onclick = () => openSettings(); $('brainBadge').onclick = () => needLogin() ? openLogin() : openSettings(DESKTOP ? 'secAcc' : 'secAI'); $('deskBadge').onclick = () => openSettings('secDesk'); $('setClose').onclick = () => $('settings').close();
$('todoIn').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && e.target.value.trim()) { S.todos.push({ id: uid(), text: e.target.value.trim(), done: false }); e.target.value = ''; changed(); } };
$('memoIn').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && e.target.value.trim()) { S.memos.unshift({ id: uid(), text: e.target.value.trim(), at: Date.now() }); e.target.value = ''; changed(); } };
$('rtSave').onclick = () => { const p = $('rtName').value.trim(), s = $('rtSteps').value.trim(); if (!p || !s) return toast('부르는 말과 할 일을 모두 적으세요.', true); S.routines = [...S.routines.filter(r => r.phrase !== p), { phrase: p, steps: s }]; $('rtName').value = $('rtSteps').value = ''; changed(); toast(`"${p}"(이)라고 말하면 실행합니다.`); };
$('cwdBtn').onclick = chooseFolder; $('codeNew').onclick = () => { if (codeJob) return toast('작업이 끝난 뒤에 새로 시작하세요.', true); newCode(); }; $('codeMode').onchange = e => { S.code.mode = e.target.value; save(); }; $('codeModel').onchange = e => { S.code.model = e.target.value; save(); };
$('pairBtn').onclick = async () => { const c = $('pairIn').value.trim(); if (!c) return toast('연결 코드를 붙여 넣으세요.', true); $('pairBtn').disabled = true; try { await desk.connect(CONFIG.PORT, c, false); desk.args[2] = true; S.cfg.pairCode = c; save(); $('pairIn').value = ''; toast('설치형 자비스와 연결했습니다.'); } catch (e) { toast(e.message, true); } finally { $('pairBtn').disabled = false; } };
$('fullBtn').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
document.addEventListener('fullscreenchange', () => { const on = !!document.fullscreenElement; $('fullBtn').title = on ? '전체 화면 끝내기' : '전체 화면'; $('fullBtn').setAttribute('aria-label', $('fullBtn').title); });

// ---------- 클로드 로그인 (모두의 교무실과 같은 순서) ----------
const INSTALL = 'irm https://claude.ai/install.ps1 | iex', GUIDE = 'https://code.claude.com/docs/ko/setup', PLAN = { pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise', free: 'Free' };
const needLogin = () => DESKTOP && desk.on && !!desk.account && !desk.account.loggedIn && (S.cfg.brain === 'auto' || S.cfg.brain === 'code');
const loginError = () => Object.assign(new Error('클로드 로그인이 필요합니다. 열린 창에서 로그인해 주세요.'), { code: 'login' });
const who = a => (a.method === 'claude.ai' ? 'Claude 구독 계정' : a.method === 'console' ? 'Anthropic Console 계정(API 결제)' : 'Claude 계정') + (a.plan ? `, ${PLAN[a.plan] || a.plan} 요금제` : '');
function showAccount() {
  const a = desk.account, d = $('login'), was = d.dataset.step; d.dataset.step = !a ? 'check' : !a.installed ? 'install' : a.pending ? 'wait' : a.loggedIn ? 'in' : 'out';
  if (a) { desk.info && (desk.info.claude = a.installed); $('loginErr').textContent = a.error || ''; $('loginWho').textContent = `연결되었습니다. ${who(a)}`; }
  $('accState').textContent = !a ? '확인하고 있습니다.' : !a.installed ? '클로드코드가 설치되어 있지 않습니다.' : a.loggedIn ? who(a) + '로 연결되어 있습니다.' : '로그인되어 있지 않습니다.'; $('accBtn').textContent = a?.loggedIn ? '계정 확인·바꾸기' : '계정 연결';
  if (d.open && was === 'wait' && a?.loggedIn && !a.pending) { sound('yes_sir'); caption('클로드에 연결되었습니다.'); }
}
async function setAccount(p) { const a = await p; desk.account = a; showAccount(); badges(); return a; }
const checkAccount = () => setAccount(desk.call('account'));
function openLogin() { if (!DESKTOP) return; showAccount(); if (!$('login').open) $('login').showModal(); }
const acc = (id, f) => { $(id).onclick = async () => { $(id).disabled = true; try { await f(); } catch (e) { toast(e.message, true); } finally { $(id).disabled = false; } }; };
const startLogin = () => setAccount(desk.call('account.login'));
acc('loginGo', startLogin); acc('loginSwitch', startLogin); acc('loginCancel', () => setAccount(desk.call('account.cancel'))); acc('loginPage', () => desk.call('account.page'));
acc('loginSend', async () => { const code = $('loginCode').value.trim(); if (code.length < 8) throw new Error('브라우저에 나온 코드를 붙여 넣으세요.'); await setAccount(desk.call('account.code', { code })); $('loginCode').value = ''; });
acc('instCopy', () => copy(INSTALL, '설치 명령을 복사했습니다. PowerShell에 붙여 넣으세요.')); acc('instGuide', () => desk.tool('open_url', { url: GUIDE }));
for (const b of document.querySelectorAll('[data-recheck]')) b.onclick = async () => { b.disabled = true; try { await checkAccount(); toast('다시 확인했습니다.'); } catch (e) { toast(e.message, true); } finally { b.disabled = false; } };
$('loginClose').onclick = $('loginDone').onclick = $('loginLater').onclick = () => $('login').close(); $('login').addEventListener('close', () => { $('loginCode').value = ''; });
$('codeLogin').onclick = openLogin; $('accBtn').onclick = () => { $('settings').close(); openLogin(); };
desk.addEventListener('account', e => setAccount(Promise.resolve(e.detail.account)));
desk.addEventListener('advice', ({ detail: m }) => { if (!S.cfg.advice) return; add($('log'), 'ai', m.text); toast(m.text); if (!job && listenMode !== 'command') { caption(m.text); speaker.say(`${S.cfg.callMe}, ${m.text}`); } });

let mini = false; $('miniBtn').onclick = () => { mini = !mini; desk.call('mini', { on: mini }).catch(e => toast(e.message, true)); $('miniBtn').title = mini ? '원래 크기로' : '작은 창'; };
document.addEventListener('keydown', e => { if (document.querySelector('dialog[open]')) return; if (e.key === 'Escape') { stopAll(); if (listenMode === 'command') rest(); } if (e.code === 'Space' && (e.target === document.body || e.target === $('reactor'))) { e.preventDefault(); talk(); } });
document.addEventListener('visibilitychange', stats); addEventListener('resize', stats); addEventListener('datachange', render); addEventListener('saveerror', e => toast(e.detail, true)); addEventListener('pagehide', () => save(true));
// 웹에서는 사용자가 알림을 만들 때 한 번만 권한을 묻는다
addEventListener('datachange', () => { if (!DESKTOP && S.alarms.length && window.Notification?.permission === 'default') Notification.requestPermission().catch(() => {}); });
if (window.speechSynthesis) speechSynthesis.onvoiceschanged = () => { if ($('settings').open) fillVoices(); };
desk.addEventListener('open', () => { if (DESKTOP) desk.call('ui.register', { tools: uiTools.map(({ name, description, parameters }) => ({ name, description, parameters })) }); badges(); stats(); });
desk.addEventListener('close', () => { badges(); if (DESKTOP) toast('자비스 프로그램과 연결이 끊겨 다시 연결하고 있습니다.', true); });
desk.addEventListener('stats', e => showStats(e.detail.stats)); desk.addEventListener('stop', () => { job?.abort(); codeJob?.abort(); routineStop = true; speaker.stop(); toast('모든 작업을 중지했습니다.'); refresh(); }); desk.addEventListener('summon', () => { if (listenMode !== 'command') talk(); });
desk.addEventListener('uitool', async ({ detail: m }) => { let ok = true, text; try { text = (await uiTools.find(t => t.name === m.name).run(m.args || {})).text; } catch (e) { ok = false; text = e.message; } desk.call('ui.result', { call: m.call, ok, text }).catch(() => {}); });

// ---------- 시작 ----------
/** 켜질 때 실제로 점검한 결과를 보여 준다. */
async function startup() {
  $('status').textContent = '시스템 점검'; caption('자비스를 준비하고 있습니다.'); sound('system_online_final', 0.35); const list = [];
  const check = async (name, f) => { const s = { name, at: performance.now() }; list.push(s); steps = list; drawSteps(); try { [s.note, s.bad] = await f(); } catch { s.note = '확인 못 함'; s.bad = true; } s.end = performance.now(); drawSteps(); if (!isEco()) await new Promise(r => setTimeout(r, 130)); };
  const account = checkAccount().catch(() => null);
  await check('PC 조작', async () => [{ ask: '물어보고 실행', auto: '바로 실행', off: '꺼짐' }[desk.info.controlMode], desk.info.controlMode === 'off']);
  document.body.classList.remove('boot');
  await check('목소리', async () => { for (let i = 0; i < 10 && !voices().length; i++) await new Promise(r => setTimeout(r, 100)); const v = pickVoice(); return [v ? '준비됨' : '한국어 음성 없음', !v]; });
  await check('마이크', async () => { const s = (await navigator.permissions.query({ name: 'microphone' })).state; return [s === 'granted' ? '준비됨' : s === 'denied' ? '막혀 있음' : '처음 말할 때 허용', s === 'denied']; });
  await check('클로드', async () => { const a = await account; return [!a ? '확인 못 함' : !a.installed ? '설치 필요' : a.loggedIn ? '연결됨' : '로그인 필요', !a?.loggedIn]; });
  const h = new Date().getHours(), a = desk.account; caption(`${h < 5 ? '늦은 밤입니다' : h < 11 ? '좋은 아침입니다' : h < 18 ? '안녕하십니까' : '좋은 저녁입니다'}, ${S.cfg.callMe}. 무엇을 도와드릴까요?`); refresh();
  setTimeout(() => { if (steps === list) clearSteps(); }, 2600); if (a && !a.loggedIn && needLogin() && !S.cfg.geminiKey && !S.cfg.claudeKey) openLogin();
}
async function boot() {
  if (DESKTOP) { document.body.classList.add('desktop', 'boot'); useBackend({ read: () => desk.call('data.get'), write: v => desk.call('data.set', { value: v }) }); 
    for (let i = 0; !desk.on; i++) try { await desk.connect(location.port, token, false); } catch (e) {
      if (i < 5) { await new Promise(r => setTimeout(r, 700)); continue; }
      caption('자비스 프로그램에 연결하지 못했습니다. 트레이 아이콘에서 자비스를 다시 열어 주세요.'); $('status').textContent = '연결 안 됨'; return;
    }
    desk.args[2] = true;
  }
  await init(DESKTOP); $('dl').href = CONFIG.DOWNLOAD; initHud($('hud')); applyPerf(); intro();
  for (const m of S.chat.slice(-40)) add($('log'), m.role, m.text); for (const m of S.code.log) add($('codeLog'), m.role, m.text); if (!S.code.log.length) codeHello();
  if (!S.chat.length) add($('log'), 'ai', `안녕하십니까, ${S.cfg.callMe}. 자비스입니다. "도움말"이라고 하시면 할 수 있는 일을 알려 드립니다.`);
  badges(); clock(); setInterval(clock, 1000); showWeather(); setInterval(() => { if (!document.hidden) showWeather(); }, 9e5);
  if (!DESKTOP && S.cfg.pairCode) desk.connect(CONFIG.PORT, S.cfg.pairCode, true).catch(() => {});
  await prepareAsr(); if (S.cfg.wake) rest(); if (S.cfg.clap) startClap(); if (DESKTOP) await startup();
  const d = new Date().toDateString(); if (S.cfg.briefing && S.lastBriefing !== d) { S.lastBriefing = d; save(); const t = await briefing(ctx); add($('log'), 'ai', t); keep('ai', t); caption(t); speaker.say(t); }
  if (!DESKTOP && 'serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot().catch(e => { console.error(e); caption('자비스를 시작하지 못했습니다: ' + e.message); });
