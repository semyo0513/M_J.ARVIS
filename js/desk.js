// 설치형 자비스(이 PC에서 실행 중인 프로그램)와의 실시간 연결
export class Desk extends EventTarget {
  constructor() { super(); this.info = null; this.calls = new Map(); this.n = 0; this.retry = 0; }
  get on() { return !!this.info; }

  connect(port, token, keep) {
    this.args = [port, token, keep]; clearTimeout(this.timer);
    return new Promise((ok, no) => {
      let ws;
      try { ws = new WebSocket(`ws://localhost:${port}/ws?token=${encodeURIComponent(token)}`); } catch (e) { return no(e); }
      this.ws = ws;
      const limit = setTimeout(() => ws.close(), 15000);
      ws.onopen = async () => {
        try {
          this.info = await this.call('hello'); clearTimeout(limit); this.retry = 0;
          this.emit('open'); ok(this.info);
        } catch (e) { ws.close(); no(e); }
      };
      ws.onmessage = e => {
        const m = JSON.parse(e.data);
        if (m.ev) return this.emit(m.ev, m);
        const c = this.calls.get(m.id); if (!c) return;
        this.calls.delete(m.id); m.ok ? c.ok(m.result) : c.no(new Error(m.error));
      };
      ws.onclose = () => {
        clearTimeout(limit);
        const was = this.on; this.info = null;
        for (const c of this.calls.values()) c.no(new Error('자비스 프로그램과 연결이 끊겼습니다.'));
        this.calls.clear();
        if (was) this.emit('close');
        no(new Error('연결하지 못했습니다. 이 PC에서 설치형 자비스가 실행 중인지, 연결 코드가 맞는지 확인하세요.'));
        if (this.args?.[2] && (was || this.retry)) { this.retry++; this.timer = setTimeout(() => this.connect(...this.args).catch(() => {}), Math.min(30000, 1000 * 2 ** this.retry)); }
      };
    });
  }
  disconnect() { this.args = null; clearTimeout(this.timer); this.ws?.close(); }
  call(op, args = {}) {
    if (this.ws?.readyState !== 1) return Promise.reject(new Error('자비스 프로그램과 연결되어 있지 않습니다.'));
    const id = String(++this.n);
    return new Promise((ok, no) => { this.calls.set(id, { ok, no }); this.ws.send(JSON.stringify({ id, op, args })); });
  }
  tool(name, args) { return this.call('tool', { name, args }); }
  emit(t, d) { this.dispatchEvent(new CustomEvent(t, { detail: d })); }
}
