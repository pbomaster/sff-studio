const ORT_DIST = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/';
const ENCODER_URL = 'https://huggingface.co/Xenova/siglip-base-patch16-224/resolve/fcfb9c9412c581073df8d39c527d7155718f0522/onnx/vision_model_quantized.onnx';
const ENCODER_BYTES = 99_499_129;
const ENCODER_SHA256 = 'ef14a954f3d57e1806666432bd9785004c1dc27100aa260eee0cb0f10a5de058';
let model;

async function loadEncoder() {
  postMessage({ type: 'download', percent: 0 });
  const response = await fetch(ENCODER_URL, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok || !response.body) throw new Error(`Encoder response ${response.status}`);
  const bytes = new Uint8Array(ENCODER_BYTES);
  let received = 0;
  let lastPercent = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes.set(value, received);
      received += value.byteLength;
      const percent = Math.floor(100 * received / bytes.length);
      if (percent >= lastPercent + 3 || percent === 100) {
        postMessage({ type: 'download', percent });
        lastPercent = percent;
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (received !== bytes.length) throw new Error('Incomplete encoder file');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
  if (hex !== ENCODER_SHA256) throw new Error('Encoder checksum mismatch');
  return bytes;
}

async function loadModel() {
  const ort = await import(`${ORT_DIST}ort.wasm.min.mjs`);
  ort.env.wasm.wasmPaths = ORT_DIST;
  ort.env.wasm.numThreads = 1;
  const [encoder, head] = await Promise.all([
    loadEncoder(),
    fetch(new URL('./head.json', import.meta.url)).then(response => {
      if (!response.ok) throw new Error(`Head response ${response.status}`);
      return response.json();
    }),
  ]);
  if (head.coefficients.length !== 768 || !head.coefficients.every(Number.isFinite) ||
      !Number.isFinite(head.intercept)) throw new Error('Invalid scoring head');
  const session = await ort.InferenceSession.create(encoder, { executionProviders: ['wasm'] });
  return { ort, session, head };
}

self.addEventListener('message', async ({ data }) => {
  try {
    model ??= loadModel().catch(error => { model = undefined; throw error; });
    const { ort, session, head } = await model;
    postMessage({ type: 'running' });
    const input = new ort.Tensor('float32', data, [1, 3, 224, 224]);
    const { pooler_output: output } = await session.run({ pixel_values: input }, ['pooler_output']);
    let sumSquares = 0;
    let dot = 0;
    for (let i = 0; i < head.coefficients.length; i++) {
      sumSquares += output.data[i] * output.data[i];
      dot += output.data[i] * head.coefficients[i];
    }
    output.dispose();
    input.dispose();
    const value = head.intercept + dot / Math.max(Math.sqrt(sumSquares), 1e-12);
    if (!Number.isFinite(value)) throw new Error('Model returned an invalid score');
    postMessage({ type: 'score', value: Math.max(1, Math.min(10, value)) });
  } catch (error) {
    console.error(error);
    postMessage({ type: 'error', message: '평가를 완료하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.' });
  }
});
