export const defaults = {
  打开文件: 'Ctrl+O', 打开文件夹: 'Ctrl+Shift+O', 新建文档: 'Ctrl+N', 新建文件夹: 'Ctrl+Shift+N',
  保存: 'Ctrl+S', 另存为: 'Ctrl+Shift+S', '导出 Markdown': 'Ctrl+Shift+E', 搜索文件: 'Ctrl+Shift+F',
  后退: 'Alt+←', 前进: 'Alt+→',
  切换标签: 'Ctrl+Tab', 上一标签: 'Ctrl+Shift+Tab', 关闭标签: 'Ctrl+F4',
  文内查找: 'Ctrl+F', 查找和替换: 'Ctrl+H', 专注写作: 'F8', 命令面板: 'Ctrl+P',
  插入链接: 'Ctrl+K', 加粗: 'Ctrl+B', 斜体: 'Ctrl+I', 下划线: 'Ctrl+U',
  知识图谱: 'Ctrl+Alt+G', 插入双链: 'Ctrl+Alt+K',
  插入图表: 'Ctrl+Alt+M', 历史版本: 'Ctrl+Alt+H', 设置: 'Ctrl+,',
};

const reserved = new Set([
  'Ctrl+A', 'Ctrl+C', 'Ctrl+X', 'Ctrl+V', 'Ctrl+Z', 'Ctrl+Shift+Z', 'Ctrl+Y', 'Ctrl+W',
  'Ctrl+R', 'Ctrl+Shift+R', 'Ctrl+Shift+I', 'Ctrl+Shift+V', 'Ctrl+Alt+Delete',
  'F1', 'F3', 'Shift+F3', 'F5', 'F10', 'F11', 'F12', 'Alt+F4', 'Alt+Tab',
]);

export function keyCombo(event) {
  if (event.isComposing || event.getModifierState?.('AltGraph')) return '';
  let key = event.key;
  if (['Control', 'Alt', 'Meta', 'Shift'].includes(key)) return '';
  if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3);
  else if (/^Digit[0-9]$/.test(event.code)) key = event.code.slice(5);
  else if (event.code === 'Comma') key = ',';
  else if (key === 'ArrowLeft') key = '←';
  else if (key === 'ArrowRight') key = '→';
  return [event.ctrlKey || event.metaKey ? 'Ctrl' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '',
    key.length === 1 ? key.toUpperCase() : key].filter(Boolean).join('+');
}

export function keyIssue(combo, action, bindings) {
  if (reserved.has(combo)) return '此组合由系统或文本编辑功能使用。';
  if (!/^(?:Alt\+[←→]|(?:Ctrl\+)(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9,]|Tab|F(?:[1-9]|1[0-2]))|F(?:[1-9]|1[0-2]))$/.test(combo)) {
    return '请使用 Ctrl 加字母、数字或功能键，Alt 加左右方向键，或直接使用 F2、F6 至 F9。';
  }
  const duplicate = Object.keys(bindings).find((name) => name !== action && bindings[name] === combo);
  return duplicate ? '已用于「' + duplicate + '」，请换一组按键。' : '';
}

export function bindingsFor(overrides) {
  const result = { ...defaults };
  for (const name of Object.keys(defaults)) {
    if (typeof overrides?.[name] === 'string') result[name] = overrides[name];
  }
  return Object.keys(result).some((name) => keyIssue(result[name], name, result)) ? { ...defaults } : result;
}
