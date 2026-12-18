/**
 * Tema dell'interfaccia: automatico (segue il sistema), chiaro o scuro.
 * La scelta è salvata nel browser; `<html data-theme>` forza il tema, la sua assenza lascia decidere
 * a prefers-color-scheme. `version` cambia a ogni cambio effettivo, così i grafici disegnati su canvas
 * rileggono i colori.
 */
export type ThemeMode = 'auto' | 'light' | 'dark';

const KEY = 'kilowatto.theme';
const mq = window.matchMedia('(prefers-color-scheme: dark)');

function stored(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export const theme = $state({ mode: stored(), version: 0 });

function apply(): void {
  const root = document.documentElement;
  if (theme.mode === 'auto') delete root.dataset.theme;
  else root.dataset.theme = theme.mode;
  // Barra del browser su mobile: stesso colore della pagina.
  const page = getComputedStyle(root).getPropertyValue('--page').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', page);
}

export function setTheme(mode: ThemeMode): void {
  theme.mode = mode;
  try {
    if (mode === 'auto') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, mode);
  } catch {
    /* storage non disponibile: la scelta vale solo per questa sessione */
  }
  apply();
  theme.version++;
}

mq.addEventListener('change', () => {
  if (theme.mode !== 'auto') return;
  apply();
  theme.version++;
});

apply();
