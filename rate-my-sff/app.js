const input = document.querySelector('#photo-file');
const dropArea = document.querySelector('#drop-area');
const preview = document.querySelector('#photo-preview');
const prompt = document.querySelector('#photo-prompt');
const fileName = document.querySelector('#photo-name');
const button = document.querySelector('#rate-button');
const score = document.querySelector('#score');
const progress = document.querySelector('#progress');
const status = document.querySelector('#status-message');

const SIZE = 224;
const MAX_BYTES = 25_000_000;
let photo;
let selection = 0;
let pending = false;
let worker;

function message(text, isError = false) {
  status.textContent = text;
  status.toggleAttribute('data-error', isError);
}

async function supportedImage(file) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const tag = String.fromCharCode(...bytes);
  return tag.startsWith('\xff\xd8\xff') || tag.startsWith('\x89PNG\r\n\x1a\n') ||
    (tag.startsWith('RIFF') && tag.slice(8, 12) === 'WEBP');
}

async function selectPhoto(file) {
  if (!file || pending) return;
  const request = ++selection;
  if (photo) URL.revokeObjectURL(photo.url);
  photo = undefined;
  preview.hidden = true;
  preview.removeAttribute('src');
  prompt.hidden = false;
  button.disabled = true;
  score.value = '—';
  fileName.textContent = '';
  message('사진을 불러오는 중입니다.');

  let url;
  try {
    if (file.size > MAX_BYTES) throw new Error('25 MB 이하의 사진을 선택해 주세요.');
    if (!(await supportedImage(file))) throw new Error('JPG, PNG, WebP 사진을 선택해 주세요.');
    url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new Error('사진을 읽을 수 없습니다. 다른 파일을 선택해 주세요.');
    }
    if (request !== selection) {
      URL.revokeObjectURL(url);
      return;
    }
    if (image.naturalWidth * image.naturalHeight > 50_000_000) {
      throw new Error('5,000만 픽셀 이하의 사진을 선택해 주세요.');
    }
    photo = { image, url };
    preview.src = url;
    preview.hidden = false;
    prompt.hidden = true;
    fileName.textContent = file.name;
    button.disabled = false;
    message('평가하기를 눌러 디자인 점수를 확인하세요.');
  } catch (error) {
    if (url) URL.revokeObjectURL(url);
    if (request === selection) message(error.message, true);
  }
}

function makePixels(image) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const scale = SIZE / Math.max(image.naturalWidth, image.naturalHeight);
  const width = Math.max(1, Math.floor(image.naturalWidth * scale));
  const height = Math.max(1, Math.floor(image.naturalHeight * scale));
  ctx.fillStyle = '#7f7f7f';
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, Math.round((SIZE - width) / 2), Math.round((SIZE - height) / 2), width, height);
  const rgba = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const area = SIZE * SIZE;
  const pixels = new Float32Array(3 * area);
  for (let i = 0; i < area; i++) {
    pixels[i] = rgba[4 * i] / 127.5 - 1;
    pixels[area + i] = rgba[4 * i + 1] / 127.5 - 1;
    pixels[2 * area + i] = rgba[4 * i + 2] / 127.5 - 1;
  }
  return pixels;
}

function finish(text, error = false) {
  pending = false;
  input.disabled = false;
  button.disabled = false;
  progress.hidden = true;
  progress.removeAttribute('value');
  message(text, error);
}

function createWorker() {
  const nextWorker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  nextWorker.addEventListener('message', ({ data }) => {
    if (data.type === 'download') {
      progress.hidden = false;
      if (Number.isFinite(data.percent)) progress.value = data.percent;
      if (progress.dataset.stage !== 'download') message('평가 모델을 내려받는 중입니다.');
      progress.dataset.stage = 'download';
    } else if (data.type === 'running') {
      progress.hidden = true;
      message('사진을 분석하는 중입니다.');
    } else if (data.type === 'score') {
      score.value = data.value.toFixed(2);
      finish(`디자인 점수는 10점 만점에 ${score.value}점입니다.`);
    } else if (data.type === 'error') {
      finish(data.message, true);
    }
  });
  nextWorker.addEventListener('error', () => {
    nextWorker.terminate();
    worker = undefined;
    finish('이 브라우저에서 모델을 실행하지 못했습니다. 최신 브라우저에서 다시 시도해 주세요.', true);
  });
  return nextWorker;
}

input.addEventListener('change', () => {
  const file = input.files[0];
  input.value = '';
  void selectPhoto(file);
});

dropArea.addEventListener('dragover', event => {
  event.preventDefault();
  if (!pending && event.dataTransfer.types.includes('Files')) dropArea.classList.add('is-dragging');
});
dropArea.addEventListener('dragleave', () => dropArea.classList.remove('is-dragging'));
dropArea.addEventListener('drop', event => {
  event.preventDefault();
  dropArea.classList.remove('is-dragging');
  void selectPhoto(event.dataTransfer.files[0]);
});

button.addEventListener('click', () => {
  if (!photo || pending) return;
  pending = true;
  input.disabled = true;
  button.disabled = true;
  score.value = '—';
  delete progress.dataset.stage;
  message('평가 모델을 준비하는 중입니다.');
  try {
    worker ??= createWorker();
    const pixels = makePixels(photo.image);
    worker.postMessage(pixels, [pixels.buffer]);
  } catch {
    finish('평가를 시작하지 못했습니다. 페이지를 새로고침해 다시 시도해 주세요.', true);
  }
});
