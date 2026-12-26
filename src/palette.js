import presets from '../electron/palettes.json' with { type: 'json' };

export { presets };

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

// A custom theme stores only the colors the user chose. Changing the
// appearance never mutates those colors or consumes a second theme slot.
export function colorsFor(palette, theme) {
  if (palette[theme]) return palette[theme];
  const dark = theme === 'dark';
  if (dark === (lightness(palette.paper) < .18)) return palette;

  // Older saved copies of a starter should get its hand-tuned counterpart.
  const original = presets.find((preset) => {
    const colors = preset[dark ? 'light' : 'dark'];
    return ['paper', 'ink', 'accent'].every((key) => palette[key].toLowerCase() === colors[key]);
  });
  if (original) return original[theme];
  const { accent } = palette;
  return dark ? {
    paper: mix('#171717', accent, .11),
    ink: mix('#ffffff', accent, .10),
    accent: mix(accent, '#ffffff', .44),
  } : {
    paper: mix('#ffffff', accent, .045),
    ink: mix('#181818', accent, .13),
    accent: mix(accent, '#000000', .29),
  };
}

export function paletteStyle({ paper, ink, accent, panel, code }) {
  const dark = lightness(paper) < .18;
  const extreme = dark ? '#ffffff' : '#000000';
  code ??= mix(paper, dark ? '#000000' : accent, dark ? .17 : .055);
  // Match the stock code palette, then enforce contrast on both the
  // source surface (paper) and the shaded rich-text code background.
  const syntax = (light, night) => legible(legible(dark ? night : light, paper, extreme), code, extreme);
  panel ??= dark ? mix(paper, '#000000', .18) : mix(paper, accent, .06);
  const readable = (value) => legible(legible(value, paper, extreme), panel, extreme);
  const foreground = readable(ink);
  const accentSoft = mix(paper, accent, dark ? .19 : .13);
  const tone = legible(readable(accent), accentSoft, extreme);
  return {
    theme: dark ? 'dark' : 'light',
    vars: {
      '--canvas': paper, '--paper': paper, '--paper-raised': mix(paper, dark ? ink : '#ffffff', dark ? .04 : .45),
      '--panel': panel, '--panel-raised': mix(panel, ink, .07),
      '--ink': foreground, '--muted': readable(mix(paper, foreground, .73)),
      '--subtle': readable(mix(paper, foreground, .62)),
      '--accent': tone, '--accent-soft': accentSoft, '--button': legible(accent, '#ffffff', '#000000'),
      '--line': mix(panel, foreground, .13), '--line-strong': mix(panel, foreground, .25),
      '--code': code,
      '--syntax-key': syntax('#7745a0', '#d8afff'),
      '--syntax-name': syntax('#20599b', '#8ac7ff'),
      '--syntax-string': syntax('#156950', '#92deb2'),
      '--syntax-number': syntax('#a34519', '#ffba8c'),
      '--syntax-comment': syntax('#627369', '#9cafac'),
    },
  };
}
