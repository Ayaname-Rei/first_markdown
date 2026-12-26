// Render serially off the UI thread. Never mount SVG markup or bind events
// from a document in the application. Consumers receive an inert image URL.
let worker;
let idle;
let queue = Promise.resolve();
const cache = new Map();

function releaseWorker() {
  worker?.terminate();
  worker = null;
}

function render(source) {
  return new Promise((resolve, reject) => {
    clearTimeout(idle);
    worker ??= new Worker(new URL('./diagram-worker.js', import.meta.url), { type: 'module' });
    function stop(reason) {
      clearTimeout(timeout);
      releaseWorker();
      reject(new Error(reason));
    }
    const timeout = setTimeout(() => stop('渲染超时，请简化图表。'), 8000);
    worker.onerror = () => stop('无法加载本地图表引擎。');
    worker.onmessage = ({ data }) => {
      clearTimeout(timeout);
      worker.onerror = worker.onmessage = null;
      idle = setTimeout(releaseWorker, 15_000);
      if (data.error) reject(new Error(data.error));
      else resolve('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(data.svg));
    };
    worker.postMessage(source);
  });
}

export function diagramImage(text) {
  const source = text.trim();
  if (!source) return Promise.reject(new Error('请输入 Mermaid 图表代码。'));
  if (source.length > 30000) return Promise.reject(new Error('单张图表不能超过 30,000 个字符。'));
  if (/^---|%%\s*\{|\n\s*(?:`{3,}|~{3,})/m.test(source)) {
    return Promise.reject(new Error('请只填写图表代码，省略配置指令和 Markdown 围栏。'));
  }
  if (!cache.has(source)) {
    if (cache.size >= 16) cache.delete(cache.keys().next().value);
    const result = queue.then(() => render(source));
    queue = result.catch(() => cache.delete(source));
    cache.set(source, result);
  }
  return cache.get(source);
}

export async function displayDiagram(element, text) {
  try {
    const image = new Image();
    image.alt = 'Mermaid 图表';
    image.src = await diagramImage(text);
    await image.decode();
    element.replaceChildren(image);
    element.className = 'diagram-output';
    return true;
  } catch (error) {
    element.className = 'diagram-error';
    element.textContent = '图表未生成 · ' + error.message;
    return false;
  }
}

export async function fillDiagrams(container) {
  for (const code of container.querySelectorAll('pre > code.language-mermaid')) {
    const pre = code.parentElement;
    const output = document.createElement('div');
    output.className = 'diagram-loading';
    output.textContent = '正在绘制图表…';
    pre.before(output);
    if (await displayDiagram(output, code.textContent)) pre.remove();
  }
}
