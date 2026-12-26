const rgb = (hex) => hex.slice(1).match(/../g).map((v) => parseInt(v, 16));
function mix(a, b, fraction) {
  const target = rgb(b);
  return '#' + rgb(a).map((v, i) => Math.round(v + (target[i] - v) * fraction).toString(16).padStart(2, '0')).join('');
}
function lightness(hex) {
  const [r, g, b] = rgb(hex).map((c) => c / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return r * .2126 + g * .7152 + b * .0722;
}
export function contrast(a, b) {
  const x = lightness(a), y = lightness(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
}
export function paletteIssue(palette) {
  if (!palette.name.trim()) return '请为主题取一个名字。';
  const luminance = lightness(palette.paper);
  if (luminance > .13 && luminance < .62) return '请让纸张颜色再亮或再暗一些，以便阅读代码和批注。';
  if (contrast(palette.ink, palette.paper) < 4.5) return '文字和纸张对比不足，请调整至 4.5:1 以上。';
  return '';
}

function legible(value, base, target, minimum = 4.5) {
  for (let i = 0; i <= 20; i++) {
    const next = mix(value, target, i / 20);
    if (contrast(next, base) >= minimum) return next;
  }
  return target;
}

export function paletteStyle({ paper, ink, accent }) {
  const dark = lightness(paper) < .18;
  const extreme = dark ? '#ffffff' : '#000000';
  const code = mix(paper, dark ? '#000000' : accent, dark ? .17 : .055);
  // Match the stock code palette, then enforce contrast on both the
  // source surface (paper) and the shaded rich-text code background.
  const syntax = (light, night) => legible(legible(dark ? night : light, paper, extreme), code, extreme);
  const panel = mix(paper, accent, .07);
  const foreground = legible(ink, panel, extreme);
  const accentSoft = mix(paper, accent, dark ? .19 : .13);
  const tone = legible(legible(accent, panel, extreme), accentSoft, extreme);
  return {
    theme: dark ? 'dark' : 'light',
    vars: {
      '--canvas': paper, '--paper': paper, '--paper-raised': mix(paper, dark ? ink : '#ffffff', dark ? .04 : .45),
      '--panel': panel, '--panel-raised': mix(panel, ink, .07),
      '--ink': foreground, '--muted': legible(mix(paper, foreground, .73), panel, extreme),
      '--subtle': legible(mix(paper, foreground, .62), panel, extreme),
      '--accent': tone, '--accent-soft': accentSoft, '--button': legible(accent, '#ffffff', '#000000'),
      '--green': tone, '--line': mix(panel, foreground, .13), '--line-strong': mix(panel, foreground, .25),
      '--code': code,
      '--syntax-key': syntax('#7745a0', '#d8afff'),
      '--syntax-name': syntax('#20599b', '#8ac7ff'),
      '--syntax-string': syntax('#156950', '#92deb2'),
      '--syntax-number': syntax('#a34519', '#ffba8c'),
      '--syntax-comment': syntax('#627369', '#9cafac'),
    },
  };
}
