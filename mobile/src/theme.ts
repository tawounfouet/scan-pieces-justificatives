// Design tokens from the Claude Design mock-ups (Inter-like system font, one blue accent).
export const colors = {
  ground: '#F5F6F8',
  surface: '#FFFFFF',
  border: '#E3E6EB',
  borderStrong: '#D9DDE3',
  divider: '#EEF0F3',
  ink: '#111827',
  inkSoft: '#374151',
  muted: '#5B6472',
  accent: '#1F4FD1',
  accentSoft: '#E8EEFB',
  dark: '#0E1116',
  darkSurface: '#171B22',
  darkBorder: '#3A414D',
  ok: '#0B6B4F',
  okSoft: '#E6F4EE',
  warn: '#9A4A06',
  warnInk: '#7A3A05',
  warnSoft: '#FDF0E1',
  warnRow: '#FFF8EF',
  warnLine: '#D97706',
  restricted: '#5B21B6',
  restrictedSoft: '#F1ECFB',
  neutralSoft: '#EEF0F3',
  neutral: '#4B5563',
  paper: '#F3F1EC',
};

export const radius = { sm: 8, md: 12, lg: 14, xl: 16 };

export type Tone = 'ok' | 'warn' | 'info' | 'neutral' | 'restricted';

export const tones: Record<Tone, { bg: string; fg: string }> = {
  ok: { bg: colors.okSoft, fg: colors.ok },
  warn: { bg: colors.warnSoft, fg: colors.warn },
  info: { bg: colors.accentSoft, fg: colors.accent },
  neutral: { bg: colors.neutralSoft, fg: colors.neutral },
  restricted: { bg: colors.restrictedSoft, fg: colors.restricted },
};

export const STATUS: Record<string, { label: string; tone: Tone }> = {
  queued: { label: 'En attente', tone: 'neutral' },
  draft: { label: 'Brouillon', tone: 'neutral' },
  uploaded: { label: 'En cours', tone: 'info' },
  processing: { label: 'En cours', tone: 'info' },
  needs_review: { label: 'À valider', tone: 'warn' },
  ready: { label: 'Prête', tone: 'ok' },
  duplicate: { label: 'Doublon', tone: 'warn' },
  failed: { label: 'Échec', tone: 'warn' },
};
