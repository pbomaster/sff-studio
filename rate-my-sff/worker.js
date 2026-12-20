const ORT_DIST = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.2/dist/';
const ENCODER_URL = 'https://huggingface.co/Xenova/siglip-base-patch16-224/resolve/fcfb9c9412c581073df8d39c527d7155718f0522/onnx/vision_model_quantized.onnx';
const ENCODER_BYTES = 99_499_129;
const ENCODER_SHA256 = 'ef14a954f3d57e1806666432bd9785004c1dc27100aa260eee0cb0f10a5de058';
let model;

// Only complete blocks of the pinned encoder are persisted. Photos stay in memory.
const BLOCK = 2 ** 22;
function openCache() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('sff-' + ENCODER_SHA256, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('blocks');
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(new Error('Cache unavailable'));
  });
}

async function loadEncoder() {
  let db = await openCache().catch(() => null);
  async function cache(method, ...args) {
    if (!db) return;
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('blocks', method === 'get' ? 'readonly' : 'readwrite');
        const request = tx.objectStore('blocks')[method](...args);
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      });
    } catch {
      db.close();
      db = null;
    }
  }
  const bytes = new Uint8Array(ENCODER_BYTES);
  try {
    let offset = 0;
    while (db && offset < bytes.length) {
      const part = await cache('get', offset);
      if (!(part instanceof Uint8Array) || part.length !== Math.min(BLOCK, bytes.length - offset)) break;
      bytes.set(part, offset);
      offset += part.length;
    }
    if (offset < bytes.length) await download(bytes, offset, cache);
    postMessage({ type: 'loading' });
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
    if (hex !== ENCODER_SHA256) {
      await cache('clear');
      throw new Error('Encoder checksum mismatch');
    }
    return bytes;
  } finally {
    db?.close();
  }
}

async function download(bytes, received, cache) {
  const report = () => postMessage({ type: 'download', percent: Math.floor(100 * received / bytes.length) });
  report();
  let response;
  if (received) {
    response = await fetch(ENCODER_URL, {
      cache: 'no-store', headers: { Range: `bytes=${received}-` },
    }).catch(() => null);
  }
  if (!response || ![200, 206].includes(response.status)) {
    response = await fetch(ENCODER_URL, { cache: 'no-store' });
  }
  if (response.status === 200) received = 0;
  else if (response.status !== 206) throw new Error(`Encoder response ${response.status}`);
  let saved = received;
  let lastReport = 0;
  report();
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes.set(value, received);
      received += value.byteLength;
      if (Date.now() - lastReport >= 500 || received - saved >= BLOCK || received === bytes.length) {
        report();
        lastReport = Date.now();
      }
      while (saved < received && (received - saved >= BLOCK || received === bytes.length)) {
        const end = Math.min(saved + BLOCK, bytes.length);
        await cache('put', bytes.slice(saved, end), saved);
        saved = end;
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (received !== bytes.length) throw new Error('Incomplete encoder file');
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
