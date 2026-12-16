/**
 * Bloop design tokens. Dark-only, high-contrast, three signature colors:
 * recovery (green / yellow / red band), strain (blue) and sleep (cool steel blue).
 */
import type { RecoveryBand } from '@/lib/analytics/recovery';
import { recoveryBand } from '@/lib/analytics/recovery';

export const C = {
  bg: '#000000',
  bgTop: '#0E1A22',
  card: '#101418',
  cardHigh: '#171C21',
  line: '#1F262D',
  text: '#FFFFFF',
  text2: '#9BA6B0',
  text3: '#5E6974',
  green: '#1FE07C',
  yellow: '#FFD23F',
  red: '#FF3B4E',
  strain: '#0093E7',
  sleep: '#8FB0CE',
  deep: '#F08CEB',
  rem: '#A54EEA',
  light: '#A39BF2',
  wake: '#D6D9DC',
  /** WHOOP page (home, live, health, more): warm grey under a lighter top glow. */
  page: '#131719',
  pageTop: '#212A31',
  /** Flat tile on the page; `tileFill` for chips and buttons inside one. */
  tile: '#292D30',
  tileFill: 'rgba(255,255,255,0.08)',
  divider: 'rgba(255,255,255,0.07)',
  avatar: '#4A5258',
} as const;

/** HR zones 1–5 (50/60/70/80/90 % of max HR): Live tab, zone bars, the Lock Screen Live Activity. */
export const ZONE_COLORS = ['#8A96A1', '#3C8BFF', '#16C79A', '#E8913A', '#F2554C'];

export const bandColor: Record<RecoveryBand, string> = { green: C.green, yellow: C.yellow, red: C.red };
export const recoveryColor = (v: number | null) => (v === null ? C.text3 : bandColor[recoveryBand(v)]);

export const F = {
  /** Condensed display face for numbers and labels. */
  num: 'BarlowCondensed_700Bold',
  numMedium: 'BarlowCondensed_600SemiBold',
  label: 'BarlowCondensed_600SemiBold',
} as const;

export const S = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const R = { card: 14, pill: 999 } as const;
