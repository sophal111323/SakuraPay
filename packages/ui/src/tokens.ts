export const SAKURAPAY_COLORS = {
  primaryPurple: '#7C3AED',
  deepPurple: '#5B21B6',
  lavender: '#EDE9FE',
  softPurple: '#F5F0FF',
  white: '#FFFFFF',
  background: '#FAF9FF',
  text: '#211B35',
  mutedText: '#817A95',
  success: '#16A34A',
  warning: '#F59E0B',
  danger: '#EF4444',
} as const;

export type SakuraPayColorToken = keyof typeof SAKURAPAY_COLORS;

export const SAKURAPAY_TYPOGRAPHY = {
  fontSans:
    '"Kantumruy Pro", "Plus Jakarta Sans", "Inter", "Noto Sans Khmer", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  fontMono:
    '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
} as const;

export const SAKURAPAY_SHADOWS = {
  glass: '0 8px 32px -4px rgba(124, 58, 237, 0.07), 0 2px 8px -2px rgba(33, 27, 53, 0.04)',
  glassHover:
    '0 14px 38px -6px rgba(124, 58, 237, 0.12), 0 4px 12px -2px rgba(33, 27, 53, 0.05)',
  soft: '0 2px 12px -2px rgba(33, 27, 53, 0.05)',
  modal: '0 24px 64px -12px rgba(33, 27, 53, 0.18)',
} as const;
