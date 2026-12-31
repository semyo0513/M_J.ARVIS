// AI 연결: Gemini, Claude API, 클로드코드. 셋 다 같은 도구 목록과 같은 방식으로 답을 흘려보낸다.
import { S, CONFIG } from './state.js';

const readError = async r => {
  let m = ''; try { const j = await r.json(); m = j.error?.message || ''; } catch { /* 본문 없음 */ }
  if (r.status === 401 || r.status === 403 || /api key not valid/i.test(m)) return 'API 키가 맞지 않거나 권한이 없습니다. 설정에서 키를 확인하세요.';
  if (r.status === 429) return '사용 한도를 넘었습니다. 잠시 뒤 다시 시도하거나 다른 모델을 고르세요.';
  if (r.status === 404) return '이 모델을 쓸 수 없습니다. 설정에서 모델 목록을 다시 불러와 고르세요.';
  if (r.status >= 500) return 'AI 서버가 응답하지 않습니다. 잠시 뒤 다시 시도하세요.';
  return m || `요청이 실패했습니다(${r.status}).`;
};

async function* sse(res) {
  const rd = res.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
  for (;;) {
    const { value, done } = await rd.read(); if (done) break;
    buf += value; let i;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const d = buf.slice(0, i).split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\n');
      buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
      if (d && d !== '[DONE]') yield JSON.parse(d);
    }
  }
}

/** 도구 하나를 실행한다. 실패해도 AI가 이유를 알 수 있게 글로 돌려준다. */
async function exec(tools, name, args, o) {
  const t = tools.find(x => x.name === name);
  o.onTool?.(name, args);
  if (!t) return { text: '없는 도구입니다: ' + name, error: true };
  try { return await t.run(args || {}); } catch (e) { return { text: e.message, error: true }; }
}

// ---------- Gemini ----------
const GEM = 'https://generativelanguage.googleapis.com/v1beta/';
const gemHead = () => ({ 'Content-Type': 'application/json', 'x-goog-api-key': S.cfg.geminiKey });

async function gemini(o) {
  const search = {
    name: 'web_search', description: '최신 정보가 필요할 때 구글에서 검색한다.', parameters: { type: 'object', properties: { query: { type: 'string', description: '검색어' } }, required: ['query'] },
    run: async a => {
      const r = await fetch(`${GEM}models/${S.cfg.geminiModel}:generateContent`, { method: 'POST', headers: gemHead(), signal: o.signal, body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: a.query + '\n위 내용을 검색해 핵심만 정리해 줘.' }] }], tools: [{ google_search: {} }] }) });
      if (!r.ok) throw new Error(await readError(r));
      const c = (await r.json()).candidates?.[0];
      const src = (c?.groundingMetadata?.groundingChunks || []).map(g => g.web?.title).filter(Boolean).slice(0, 5);
      return { text: (c?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('') + (src.length ? '\n출처: ' + src.join(', ') : '') };
    }
  };
  const tools = [...o.tools, search];
  const contents = o.history.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text }] }));
  contents.push({ role: 'user', parts: [...(o.image ? [{ inlineData: { mimeType: 'image/jpeg', data: o.image } }] : []), { text: o.text }] });
  let full = '';
  for (let n = 0; n < CONFIG.TOOL_ROUNDS; n++) {
    const r = await fetch(`${GEM}models/${S.cfg.geminiModel}:streamGenerateContent?alt=sse`, {
      method: 'POST', headers: gemHead(), signal: o.signal,
      body: JSON.stringify({ contents, systemInstruction: { parts: [{ text: o.system }] }, tools: [{ functionDeclarations: tools.map(({ name, description, parameters }) => ({ name, description, parameters: Object.keys(parameters.properties).length ? parameters : undefined })) }] })
    });
    if (!r.ok) throw new Error(await readError(r));
    const parts = []; let finish = '', blocked = '';
    for await (const ev of sse(r)) {
      if (ev.error) throw new Error(ev.error.message);
      blocked = ev.promptFeedback?.blockReason || blocked;
      const c = ev.candidates?.[0]; if (!c) continue;
      finish = c.finishReason || finish;
      // 생각 서명(thoughtSignature)이 있어 받은 조각을 그대로 보관했다가 돌려보낸다
      for (const p of c.content?.parts || []) { parts.push(p); if (p.text && !p.thought) { full += p.text; o.onText(p.text); } }
    }
    const calls = parts.filter(p => p.functionCall);
    if (!calls.length) {
      if (!full) throw new Error(blocked || /SAFETY|PROHIBITED/.test(finish) ? 'AI가 이 요청에 답하지 않았습니다. 표현을 바꿔 보세요.' : 'AI가 빈 답을 보냈습니다. 다시 시도해 주세요.');
      return full;
    }
    contents.push({ role: 'model', parts });
    const out = [];
    for (const { functionCall: f } of calls) {
      o.signal.throwIfAborted();
      const x = await exec(tools, f.name, f.args, o);
      out.push({ functionResponse: { ...(f.id ? { id: f.id } : {}), name: f.name, response: x.error ? { error: x.text } : { result: x.text } } });
      if (x.image) out.push({ inlineData: { mimeType: 'image/jpeg', data: x.image } });
    }
    contents.push({ role: 'user', parts: out });
    if (full && !full.endsWith('\n')) { full += '\n'; o.onText('\n'); }
  }
  throw new Error('작업이 너무 길어져 멈췄습니다. 나누어 요청해 주세요.');
}

// ---------- Claude API ----------
const ANT = 'https://api.anthropic.com/v1/';
const antHead = () => ({ 'content-type': 'application/json', 'x-api-key': S.cfg.claudeKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' });

async function claude(o) {
  const messages = o.history.map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text }));
  while (messages.length && messages[0].role !== 'user') messages.shift();
  messages.push({ role: 'user', content: [...(o.image ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: o.image } }] : []), { type: 'text', text: o.text }] });
  let full = '', plain = false;
  for (let n = 0; n < CONFIG.TOOL_ROUNDS; n++) {
    const body = {
      model: S.cfg.claudeModel, max_tokens: 16000, stream: true, system: o.system, messages, cache_control: { type: 'ephemeral' },
      tools: [...o.tools.map(t => ({ name: t.name, description: t.description, input_schema: t.parameters })), { type: plain ? 'web_search_20250305' : 'web_search_20260318', name: 'web_search', max_uses: 5 }]
    };
    const head = antHead();
    // 안전 분류기가 잘못 막은 요청은 서버가 다른 모델로 이어 답하게 한다
    if (!plain) { body.output_config = { effort: 'low' }; body.fallbacks = 'default'; head['anthropic-beta'] = 'server-side-fallback-2026-07-01'; }
    const r = await fetch(ANT + 'messages', { method: 'POST', headers: head, signal: o.signal, body: JSON.stringify(body) });
    if (r.status === 400 && !plain) { const e = await r.clone().json().catch(() => ({})); if (/effort|fallback|web_search|output_config/i.test(e.error?.message || '')) { plain = true; n--; continue; } }
    if (!r.ok) throw new Error(await readError(r));
    const blocks = []; let stop = '';
    for await (const ev of sse(r)) {
      if (ev.type === 'error') throw new Error(ev.error?.message || '연결이 끊겼습니다.');
      if (ev.type === 'content_block_start') blocks[ev.index] = { ...ev.content_block };
      if (ev.type === 'content_block_delta') {
        const b = blocks[ev.index], d = ev.delta;
        if (d.type === 'text_delta') { b.text += d.text; full += d.text; o.onText(d.text); }
        else if (d.type === 'input_json_delta') b._json = (b._json || '') + d.partial_json;
        else if (d.type === 'thinking_delta') b.thinking += d.thinking;
        else if (d.type === 'signature_delta') b.signature = d.signature;
        else if (d.type === 'citations_delta') (b.citations ||= []).push(d.citation);
      }
      if (ev.type === 'message_delta') stop = ev.delta.stop_reason || stop;
    }
    for (const b of blocks) if (b._json !== undefined) { const j = b._json; delete b._json; if (stop === 'tool_use' || stop === 'pause_turn') b.input = j ? JSON.parse(j) : {}; }
    if (stop === 'refusal') throw new Error('Claude가 이 요청에 답하지 않았습니다. 표현을 바꿔 보세요.');
    if (stop === 'pause_turn') { messages.push({ role: 'assistant', content: blocks }); continue; }
    if (stop !== 'tool_use') { if (!full) throw new Error('AI가 빈 답을 보냈습니다. 다시 시도해 주세요.'); return full; }
    messages.push({ role: 'assistant', content: blocks });
    const out = [];
    for (const b of blocks.filter(b => b.type === 'tool_use')) {
      o.signal.throwIfAborted();
      const x = await exec(o.tools, b.name, b.input, o);
      out.push({ type: 'tool_result', tool_use_id: b.id, is_error: !!x.error, content: [{ type: 'text', text: x.text || '완료' }, ...(x.image ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: x.image } }] : [])] });
    }
    messages.push({ role: 'user', content: out });
    if (full && !full.endsWith('\n')) { full += '\n'; o.onText('\n'); }
  }
  throw new Error('작업이 너무 길어져 멈췄습니다. 나누어 요청해 주세요.');
}

// ---------- 클로드코드 ----------
/** channel: chat(일상 대화) 또는 code(폴더 작업) */
export function claudeCode(desk, channel, o) {
  return new Promise((ok, no) => {
    let full = '', gap = false;
    const end = (f, v) => { desk.removeEventListener('claude', on); desk.removeEventListener('close', lost); o.signal.removeEventListener('abort', abort); f(v); };
    const on = ({ detail: m }) => {
      if (m.ch !== channel) return;
      if (m.kind === 'text') { if (gap && full && !full.endsWith('\n')) { full += '\n'; o.onText('\n'); } gap = false; full += m.text; o.onText(m.text); }
      else if (m.kind === 'tool') { gap = true; if (m.text !== 'approve') o.onTool?.(m.text, m.detail); }
      else if (m.kind === 'done') {
        o.onSession?.(m.session);
        if (m.error) end(no, /log ?in|oauth|authenticat|credential/i.test(m.text) ? Object.assign(new Error('클로드 로그인이 필요합니다. 로그인한 뒤 다시 말씀해 주세요.'), { code: 'login' }) : new Error(m.text || '클로드코드가 작업을 마치지 못했습니다.'));
        else { if (!full && m.text) { full = m.text; o.onText(full); } end(ok, full || '완료했습니다.'); }
      }
      else if (m.kind === 'error') { o.onSession?.(''); end(no, new Error(m.text)); }
      else if (m.kind === 'stopped') end(no, new DOMException('중지', 'AbortError'));
    };
    const lost = () => end(no, new Error('자비스 프로그램과 연결이 끊겼습니다.'));
    const abort = () => { desk.call('claude.stop', { channel }).catch(() => {}); end(no, new DOMException('중지', 'AbortError')); };
    if (o.signal.aborted) return no(new DOMException('중지', 'AbortError'));
    desk.addEventListener('claude', on); desk.addEventListener('close', lost); o.signal.addEventListener('abort', abort);
    desk.call('claude.send', { channel, ...o.send }).catch(e => end(no, e));
  });
}

/** 사용자가 말하거나 쓰기 시작할 때 클로드코드를 미리 켠다. */
let warmed = 0;
export function warm(desk, system) {
  if (pickBrain(desk) !== 'code' || Date.now() - warmed < 60000) return; warmed = Date.now();
  desk.call('claude.warm', { system, model: S.cfg.codeModel, session: S.chatSession }).catch(() => {});
}

/** 지금 쓸 AI를 정한다. */
export function pickBrain(desk) {
  const c = S.cfg, code = desk.on && desk.info.claude && desk.account?.loggedIn !== false;
  const can = { gemini: !!c.geminiKey, claude: !!c.claudeKey, code };
  if (c.brain !== 'auto') return can[c.brain] ? c.brain : '';
  return code ? 'code' : c.claudeKey ? 'claude' : c.geminiKey ? 'gemini' : '';
}

/** o: {text, image, history, system, tools, signal, onText, onTool} */
export function ask(brain, desk, o) {
  if (brain === 'gemini') return gemini(o);
  if (brain === 'claude') return claude(o);
  const first = !S.chatSession && o.history.length ? '지금까지의 대화:\n' + o.history.map(m => (m.role === 'user' ? '사용자: ' : '자비스: ') + m.text).join('\n') + '\n\n이번 말: ' : '';
  return claudeCode(desk, 'chat', { ...o, onSession: s => { S.chatSession = s; }, send: { prompt: first + o.text, image: o.image || '', system: o.systemStable || o.system, model: S.cfg.codeModel, session: S.chatSession } });
}

export async function listModels(kind) {
  if (kind === 'gemini') {
    const r = await fetch(GEM + 'models?pageSize=200', { headers: gemHead() }); if (!r.ok) throw new Error(await readError(r));
    return (await r.json()).models.filter(m => m.supportedGenerationMethods?.includes('generateContent') && /^models\/gemini/.test(m.name) && !/tts|image|audio|live|embedding|robotics|computer/.test(m.name)).map(m => m.name.slice(7));
  }
  const r = await fetch(ANT + 'models?limit=100', { headers: antHead() }); if (!r.ok) throw new Error(await readError(r));
  return (await r.json()).data.map(m => m.id);
}
