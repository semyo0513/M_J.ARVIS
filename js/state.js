// 설정과 자료 보관. 웹 버전은 브라우저에, 설치형은 윈도우 계정으로 암호화된 파일에 저장한다.
export const CONFIG = {
  PORT: 47800,                                    // 설치형 자비스가 여는 포트
  DOWNLOAD: 'download/ModuJarvis-Setup.exe',      // 웹에서 설치 파일을 받는 주소
  GEMINI_MODEL: 'gemini-3.8-flash',
  CLAUDE_MODEL: 'claude-opus-5-6',
  HISTORY_TURNS: 16,                              // AI에게 함께 보내는 최근 대화 수
  CHAT_KEEP: 200,                                 // 화면에 보관하는 대화 수
  TOOL_ROUNDS: 20                                 // 한 요청에서 도구를 이어 쓰는 최대 횟수
};

export const newState = () => ({
  v: 3,
  cfg: {
    brain: 'auto', geminiKey: '', geminiModel: CONFIG.GEMINI_MODEL, claudeKey: '', claudeModel: CONFIG.CLAUDE_MODEL, codeModel: 'sonnet',
    callMe: '선생님', persona: '차분하고 정중하며 재치가 있다.', region: '', speak: true, sounds: true, voice: '', pitch: 0.95, rate: 1.05,
    localAsr: false, wake: false, clap: false, follow: false, briefing: false, advice: true, perf: 'auto', pairCode: ''
  },
  todos: [], memos: [], facts: [], alarms: [], chat: [],
  routines: [{ phrase: '수업 준비', steps: '오늘 할 일 알려줘\n50분 타이머' }],
  code: { cwd: '', mode: 'ask', model: '', session: '', log: [] }, chatSession: '', lastBriefing: ''
});

const KEY = 'modu_jarvis_v3';
export let S = newState();
let backend = {
  read: async () => localStorage.getItem(KEY),
  write: async v => localStorage.setItem(KEY, v)
};
export const useBackend = b => { backend = b; };

const merge = (base, v) => {
  for (const k of Object.keys(base)) {
    if (!v || v[k] === undefined || v[k] === null) continue;
    if (Array.isArray(base[k])) { if (Array.isArray(v[k])) base[k] = v[k]; }
    else if (typeof base[k] === 'object') merge(base[k], v[k]);
    else if (typeof v[k] === typeof base[k]) base[k] = v[k];
  }
  return base;
};
export const load = json => { S = merge(newState(), json); return S; };

export async function init(isDesktop) {
  const raw = await backend.read();                // 읽지 못하면 멈춘다. 빈 자료로 덮어쓰지 않기 위해서다.
  let v = null;
  try { v = raw ? JSON.parse(raw) : null; } catch { /* 손상된 자료는 새로 시작 */ }
  load(v);
  if (!v && !isDesktop) migrateV2();
  ready = true;
  return S;
}

// 이전 버전(v2)에서 저장한 키를 그대로 이어받는다. 종료된 모델 이름은 가져오지 않는다.
function migrateV2() {
  const k = localStorage.getItem('gemini_api_key');
  if (k) S.cfg.geminiKey = k;
}

let timer = 0, ready = false;
export let lastError = '';
export function save(now) {
  if (!ready) return;
  clearTimeout(timer);
  const run = async () => { try { await backend.write(JSON.stringify(S)); lastError = ''; } catch (e) { lastError = '저장하지 못했습니다: ' + e.message; dispatchEvent(new CustomEvent('saveerror', { detail: lastError })); } };
  if (now) return run();
  timer = setTimeout(run, 250);
}
export const uid = () => Math.random().toString(36).slice(2, 10);
