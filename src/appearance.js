import { useLayoutEffect, useSyncExternalStore } from 'react';
import { colorsFor, paletteStyle, presets } from './palette';

const media = window.matchMedia('(prefers-color-scheme: dark)');
function subscribe(listener) {
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

export function useResolvedTheme(theme) {
  const systemDark = useSyncExternalStore(subscribe, () => media.matches);
  return theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
}

export function useAppearance({ theme, paletteId, palettes }) {
  const mode = useResolvedTheme(theme);
  const palette = presets.find(p => p.id === paletteId) || palettes?.find(p => p.id === paletteId) || presets[0];
  useLayoutEffect(() => {
    const el = document.documentElement;
    const { vars } = paletteStyle(colorsFor(palette, mode));
    el.dataset.theme = mode;
    if (palette.id) el.dataset.palette = palette.id;
    else delete el.dataset.palette;
    for (const [key, value] of Object.entries(vars)) el.style.setProperty(key, value);
  }, [mode, palette]);
}
