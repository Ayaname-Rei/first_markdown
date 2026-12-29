import { mediaCache } from './media-cache.js';

// Render serially off the UI thread. Never mount SVG markup or bind events
// from a document in the application. Consumers receive an inert image URL.
let worker;
// The last successful small rendering can still be alive during a rapid
// reopen. A weak reference cannot keep a closed document or worker alive.
let recent;
let idle;
let cancel;
let generation = 0;
let queue = Promise.resolve();
const cache = mediaCache(16, 4 * 1024 * 1024);

function releaseWorker() {
  clearTimeout(idle);
  if (!worker) return;
  worker.onmessage = worker.onerror = null;
  worker.terminate();
  worker = null;
}

// Terminating a Worker doesn't settle its promise. Reject the active job,
// invalidate queued work and let a new document start immediately.
export function clearDiagrams() {
  generation++;
  cache.clear();
  queue = Promise.resolve();
  if (cancel) cancel('文档已关闭。');
  else releaseWorker();
}

function render(source) {
  return new Promise((resolve, reject) => {
    clearTimeout(idle);
    worker ??= new Worker(new URL('./diagram-worker.js', import.meta.url), { type: 'module' });
    function stop(reason) {
      if (cancel !== stop) return;
      cancel = null;
      clearTimeout(timeout);
      releaseWorker();
      reject(new Error(reason));
    }
    cancel = stop;
    const timeout = setTimeout(() => stop('渲染超时，请简化图表。'), 8000);
    worker.onerror = () => stop('无法加载本地图表引擎。');
    worker.onmessage = ({ data }) => {
      if (cancel !== stop) return;
      cancel = null;
      clearTimeout(timeout);
      worker.onerror = worker.onmessage = null;
      idle = setTimeout(releaseWorker, 15_000);
      if (data.error) reject(new Error(data.error));
      else {
        const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(data.svg);
        if (source.length <= 4096 && url.length <= 65536) {
          recent = new WeakRef({ source, url, until: Date.now() + 8000 });
        }
        resolve(url);
      }
    };
    try { worker.postMessage(source); }
    catch { stop('无法发送图表渲染任务。'); }
  });
}

export function diagramImage(text) {
  const source = text.trim();
  if (!source) return Promise.reject(new Error('请输入 Mermaid 图表代码。'));
  if (source.length > 30000) return Promise.reject(new Error('单张图表不能超过 30,000 个字符。'));
  if (/^---|%%\s*\{|\n\s*(?:`{3,}|~{3,})/m.test(source)) {
    return Promise.reject(new Error('请只填写图表代码，省略配置指令和 Markdown 围栏。'));
  }
  return cache.get(source, () => {
    const previous = recent?.deref();
    if (previous && previous.until > Date.now() && previous.source === source) return Promise.resolve(previous.url);
    const session = generation;
    const result = queue.then(() => {
      if (generation !== session) throw new Error('文档已关闭。');
      return render(source);
    });
    // Only retain completion, never the last rendered URL after expiry.
    queue = result.then(() => undefined, () => undefined);
    return result;
  });
}

export async function displayDiagram(element, text) {
  const session = generation;
  try {
    const src = await diagramImage(text);
    if (generation !== session) return false;
    const image = new Image();
    image.alt = 'Mermaid 图表';
    image.src = src;
    await image.decode();
    if (generation !== session) return false;
    element.replaceChildren(image);
    element.className = 'diagram-output';
    return true;
  } catch (error) {
    if (generation !== session) return false;
    element.className = 'diagram-error';
    element.textContent = '图表未生成 · ' + error.message;
    return false;
  }
}

export async function fillDiagrams(container) {
  const session = generation;
  for (const code of container.querySelectorAll('pre > code.language-mermaid')) {
    if (generation !== session || !container.contains(code)) return;
    const pre = code.parentElement;
    const output = document.createElement('div');
    output.className = 'diagram-loading';
    output.textContent = '正在绘制图表…';
    pre.before(output);
    if (await displayDiagram(output, code.textContent)) pre.remove();
  }
}
