import mermaid from 'mermaid';

mermaid.initialize({
  startOnLoad: false, securityLevel: 'strict', htmlLabels: false, theme: 'base', maxEdges: 500,
  fontFamily: 'Microsoft YaHei UI, Noto Sans CJK SC, sans-serif',
  themeVariables: {
    primaryColor: '#e0f4ed', primaryTextColor: '#193e35', primaryBorderColor: '#318373',
    lineColor: '#50736d', secondaryColor: '#fff4db', tertiaryColor: '#eaf3ff',
  },
});

self.onmessage = async ({ data }) => {
  try {
    const { svg } = await mermaid.render('inkDiagram', data);
    if (svg.length > 2_000_000) throw new Error('图表过大，请拆分为多张图表。');
    const box = /viewBox="([^"]+)"/.exec(svg)?.[1].split(/\s+/).map(Number);
    const output = box?.length === 4 && box[2] > 0 && box[3] > 0
      ? svg.replace('width="100%"', 'width="' + Math.ceil(box[2]) + '" height="' + Math.ceil(box[3]) + '"') : svg;
    self.postMessage({ svg: output });
  } catch (error) {
    self.postMessage({ error: String(error.message || error).slice(0, 320) });
  }
};
