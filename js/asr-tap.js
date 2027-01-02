// 마이크 소리를 작은 조각으로 모아 화면 쪽으로 넘긴다(기기 안 음성 인식용). 저장하거나 전송하지 않는다.
registerProcessor('tap', class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(1024); this.n = 0; }
  process(inputs) {
    const x = inputs[0][0]; if (!x) return true;
    for (const v of x) { this.b[this.n++] = v; if (this.n === 1024) { this.port.postMessage(this.b); this.b = new Float32Array(1024); this.n = 0; } }
    return true;
  }
});
