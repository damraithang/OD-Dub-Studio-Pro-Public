export const THEME_STORAGE_KEY = 'od-dub-studio-theme';
export const DEFAULT_THEME_ID = 'smoked-glass';

// To add a new theme, append one entry to THEME_OPTIONS below.
// The [Themes] picker next to the Settings icon reads this array directly.
export const THEME_OPTIONS = [
  {
    id: 'smoked-glass',
    name: 'Smoked Glass',
    description: 'រចនាបថដើម ពណ៌ប្រផេះខ្មៅថ្លា + ខៀវ macOS',
    swatches: ['#141519', '#2c2f38', '#0A84FF'],
    vars: {
      '--mac-bg': '#141519',
      '--mac-bg-gradient':
        'radial-gradient(ellipse 68% 58% at 12% 10%, rgba(255, 255, 255, 0.10), transparent 64%), radial-gradient(ellipse 60% 54% at 88% 12%, rgba(56, 132, 255, 0.13), transparent 60%), radial-gradient(ellipse 56% 50% at 54% 94%, rgba(214, 219, 228, 0.08), transparent 62%), radial-gradient(ellipse 46% 42% at 24% 68%, rgba(255, 159, 10, 0.045), transparent 58%)',
      '--mac-orb-a': 'rgba(255, 255, 255, 0.065)',
      '--mac-orb-b': 'rgba(10, 132, 255, 0.11)',
      '--mac-panel': 'rgba(36, 39, 46, 0.48)',
      '--mac-panel-bg':
        'linear-gradient(155deg, rgba(255, 255, 255, 0.085) 0%, rgba(255, 255, 255, 0.030) 48%, rgba(24, 26, 32, 0.58) 100%)',
      '--mac-toolbar': 'rgba(44, 47, 56, 0.44)',
      '--mac-toolbar-bg':
        'linear-gradient(180deg, rgba(255, 255, 255, 0.075) 0%, rgba(255, 255, 255, 0.025) 100%)',
      '--mac-well': 'rgba(18, 20, 25, 0.56)',
      '--mac-popover-bg':
        'linear-gradient(160deg, rgba(46, 49, 58, 0.86) 0%, rgba(23, 25, 31, 0.92) 100%)',
      '--mac-border': 'rgba(255, 255, 255, 0.14)',
      '--mac-border-strong': 'rgba(255, 255, 255, 0.24)',
      '--mac-toolbar-border': 'rgba(255, 255, 255, 0.11)',
      '--mac-popover-border': 'rgba(255, 255, 255, 0.18)',
      '--mac-text': '#f5f5f7',
      '--mac-select-bg': '#1d1f26',
      '--mac-blue': '#0A84FF',
      '--mac-accent': '#0A84FF',
      '--mac-accent-soft': '#64D2FF',
      '--mac-accent-glow': 'rgba(10, 132, 255, 0.65)',
      '--mac-btn-primary-bg': 'linear-gradient(180deg, #3b9eff 0%, #0A84FF 60%, #0070e0 100%)',
      '--mac-btn-primary-shadow':
        '0 8px 22px rgba(10, 132, 255, 0.36), 0 2px 8px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.44)',
      '--mac-btn-primary-shadow-hover':
        '0 12px 28px rgba(10, 132, 255, 0.48), 0 4px 12px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.52)',
      '--mac-scrollbar-thumb': 'rgba(255, 255, 255, 0.20)',
      '--mac-scrollbar-thumb-hover': 'rgba(255, 255, 255, 0.38)'
    }
  },
  {
    id: 'midnight-ocean',
    name: 'Midnight Ocean',
    description: 'ផ្ទៃទឹកសមុទ្រជ្រៅ ជាមួយពន្លឺខៀវ Cyan',
    swatches: ['#0a1324', '#162847', '#38bdf8'],
    vars: {
      '--mac-bg': '#0a1324',
      '--mac-bg-gradient':
        'radial-gradient(ellipse 70% 60% at 14% 8%, rgba(56, 189, 248, 0.16), transparent 62%), radial-gradient(ellipse 62% 54% at 86% 14%, rgba(14, 165, 233, 0.14), transparent 60%), radial-gradient(ellipse 58% 52% at 52% 96%, rgba(30, 64, 175, 0.18), transparent 64%)',
      '--mac-orb-a': 'rgba(56, 189, 248, 0.10)',
      '--mac-orb-b': 'rgba(14, 116, 144, 0.16)',
      '--mac-panel': 'rgba(18, 34, 60, 0.52)',
      '--mac-panel-bg':
        'linear-gradient(155deg, rgba(125, 211, 252, 0.08) 0%, rgba(20, 39, 69, 0.38) 48%, rgba(8, 17, 34, 0.68) 100%)',
      '--mac-toolbar': 'rgba(18, 36, 66, 0.50)',
      '--mac-toolbar-bg':
        'linear-gradient(180deg, rgba(56, 189, 248, 0.09) 0%, rgba(15, 31, 56, 0.36) 100%)',
      '--mac-well': 'rgba(7, 15, 29, 0.62)',
      '--mac-popover-bg':
        'linear-gradient(160deg, rgba(20, 39, 70, 0.90) 0%, rgba(9, 18, 36, 0.95) 100%)',
      '--mac-border': 'rgba(125, 211, 252, 0.18)',
      '--mac-border-strong': 'rgba(125, 211, 252, 0.30)',
      '--mac-toolbar-border': 'rgba(125, 211, 252, 0.14)',
      '--mac-popover-border': 'rgba(125, 211, 252, 0.24)',
      '--mac-text': '#f0f8ff',
      '--mac-select-bg': '#10203a',
      '--mac-blue': '#0ea5e9',
      '--mac-accent': '#38bdf8',
      '--mac-accent-soft': '#7dd3fc',
      '--mac-accent-glow': 'rgba(56, 189, 248, 0.65)',
      '--mac-btn-primary-bg': 'linear-gradient(180deg, #38bdf8 0%, #0ea5e9 58%, #0284c7 100%)',
      '--mac-btn-primary-shadow':
        '0 8px 22px rgba(14, 165, 233, 0.38), 0 2px 8px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.44)',
      '--mac-btn-primary-shadow-hover':
        '0 12px 28px rgba(56, 189, 248, 0.50), 0 4px 12px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.56)',
      '--mac-scrollbar-thumb': 'rgba(125, 211, 252, 0.24)',
      '--mac-scrollbar-thumb-hover': 'rgba(125, 211, 252, 0.44)'
    }
  },
  {
    id: 'burgundy-noir',
    name: 'Burgundy Noir',
    description: 'កញ្ចក់ពណ៌ក្រហមស្រាក្រមៅ ដូចរចនាបថ Sidebar',
    swatches: ['#180910', '#4a182b', '#f43f5e'],
    vars: {
      '--mac-bg': '#180910',
      '--mac-bg-gradient':
        'radial-gradient(ellipse 68% 58% at 12% 10%, rgba(190, 68, 99, 0.20), transparent 62%), radial-gradient(ellipse 60% 54% at 88% 14%, rgba(244, 63, 94, 0.14), transparent 60%), radial-gradient(ellipse 56% 50% at 52% 96%, rgba(122, 26, 56, 0.22), transparent 64%)',
      '--mac-orb-a': 'rgba(190, 68, 99, 0.14)',
      '--mac-orb-b': 'rgba(244, 63, 94, 0.11)',
      '--mac-panel': 'rgba(64, 18, 36, 0.48)',
      '--mac-panel-bg':
        'linear-gradient(155deg, rgba(255, 214, 224, 0.085) 0%, rgba(92, 24, 48, 0.34) 48%, rgba(28, 8, 16, 0.68) 100%)',
      '--mac-toolbar': 'rgba(72, 20, 39, 0.46)',
      '--mac-toolbar-bg':
        'linear-gradient(180deg, rgba(255, 190, 210, 0.085) 0%, rgba(44, 12, 24, 0.36) 100%)',
      '--mac-well': 'rgba(22, 6, 12, 0.62)',
      '--mac-popover-bg':
        'linear-gradient(160deg, rgba(84, 22, 44, 0.90) 0%, rgba(28, 8, 16, 0.96) 100%)',
      '--mac-border': 'rgba(255, 210, 224, 0.16)',
      '--mac-border-strong': 'rgba(255, 210, 224, 0.28)',
      '--mac-toolbar-border': 'rgba(255, 210, 224, 0.13)',
      '--mac-popover-border': 'rgba(255, 210, 224, 0.24)',
      '--mac-text': '#fff5f7',
      '--mac-select-bg': '#2b0d19',
      '--mac-blue': '#f43f5e',
      '--mac-accent': '#f43f5e',
      '--mac-accent-soft': '#fda4af',
      '--mac-accent-glow': 'rgba(244, 63, 94, 0.62)',
      '--mac-btn-primary-bg': 'linear-gradient(180deg, #fb7185 0%, #e11d48 60%, #be123c 100%)',
      '--mac-btn-primary-shadow':
        '0 8px 22px rgba(225, 29, 72, 0.38), 0 2px 8px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.42)',
      '--mac-btn-primary-shadow-hover':
        '0 12px 28px rgba(244, 63, 94, 0.50), 0 4px 12px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.54)',
      '--mac-scrollbar-thumb': 'rgba(255, 200, 218, 0.24)',
      '--mac-scrollbar-thumb-hover': 'rgba(255, 200, 218, 0.44)'
    }
  },
  {
    id: 'emerald-carbon',
    name: 'Emerald Carbon',
    description: 'ខ្មៅស្រាលលាយបៃតង Emerald ងាយស្រួលមើលភ្នែក',
    swatches: ['#0c1612', '#173026', '#30D158'],
    vars: {
      '--mac-bg': '#0c1612',
      '--mac-bg-gradient':
        'radial-gradient(ellipse 68% 58% at 14% 10%, rgba(48, 209, 88, 0.14), transparent 62%), radial-gradient(ellipse 60% 54% at 88% 12%, rgba(16, 185, 129, 0.12), transparent 60%), radial-gradient(ellipse 56% 50% at 54% 96%, rgba(6, 78, 59, 0.20), transparent 64%)',
      '--mac-orb-a': 'rgba(48, 209, 88, 0.09)',
      '--mac-orb-b': 'rgba(16, 185, 129, 0.11)',
      '--mac-panel': 'rgba(19, 41, 33, 0.50)',
      '--mac-panel-bg':
        'linear-gradient(155deg, rgba(167, 243, 208, 0.075) 0%, rgba(20, 44, 35, 0.38) 48%, rgba(10, 20, 16, 0.68) 100%)',
      '--mac-toolbar': 'rgba(20, 44, 35, 0.48)',
      '--mac-toolbar-bg':
        'linear-gradient(180deg, rgba(110, 231, 183, 0.08) 0%, rgba(14, 30, 24, 0.36) 100%)',
      '--mac-well': 'rgba(8, 17, 13, 0.62)',
      '--mac-popover-bg':
        'linear-gradient(160deg, rgba(22, 48, 38, 0.90) 0%, rgba(10, 21, 17, 0.95) 100%)',
      '--mac-border': 'rgba(167, 243, 208, 0.15)',
      '--mac-border-strong': 'rgba(167, 243, 208, 0.26)',
      '--mac-toolbar-border': 'rgba(167, 243, 208, 0.12)',
      '--mac-popover-border': 'rgba(167, 243, 208, 0.22)',
      '--mac-text': '#f2fbf6',
      '--mac-select-bg': '#10241c',
      '--mac-blue': '#10b981',
      '--mac-accent': '#30D158',
      '--mac-accent-soft': '#6ee7b7',
      '--mac-accent-glow': 'rgba(48, 209, 88, 0.62)',
      '--mac-btn-primary-bg': 'linear-gradient(180deg, #34d399 0%, #10b981 60%, #059669 100%)',
      '--mac-btn-primary-shadow':
        '0 8px 22px rgba(16, 185, 129, 0.36), 0 2px 8px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.42)',
      '--mac-btn-primary-shadow-hover':
        '0 12px 28px rgba(48, 209, 88, 0.46), 0 4px 12px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.54)',
      '--mac-scrollbar-thumb': 'rgba(167, 243, 208, 0.22)',
      '--mac-scrollbar-thumb-hover': 'rgba(167, 243, 208, 0.42)'
    }
  }
];

export function resolveTheme(themeId) {
  const id = String(themeId || '').trim();
  return THEME_OPTIONS.find((t) => t.id === id) || THEME_OPTIONS[0];
}

export function getStoredThemeId() {
  try {
    const raw = window.localStorage?.getItem(THEME_STORAGE_KEY);
    return resolveTheme(raw).id;
  } catch {
    return DEFAULT_THEME_ID;
  }
}

export function applyTheme(themeId) {
  const theme = resolveTheme(themeId);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = theme.id;
    Object.entries(theme.vars).forEach(([prop, value]) => {
      root.style.setProperty(prop, value);
    });
  }
  try {
    window.localStorage?.setItem(THEME_STORAGE_KEY, theme.id);
  } catch {
    // ignore storage errors
  }
  return theme;
}
