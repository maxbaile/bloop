/** What the recovery screen says about the morning's contributors vs. their 30-day usual. */
import type { RecoveryBand } from '@/lib/analytics/recovery';

export type Deviation = 'high' | 'low' | 'usual';

/** Above, below or within `tol` of the usual; null without both values. */
export function deviation(now: number | null, usual: number | null | undefined, tol: number): Deviation | null {
  if (now === null || usual == null) return null;
  return Math.abs(now - usual) <= tol ? 'usual' : now > usual ? 'high' : 'low';
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} et ${xs[xs.length - 1]}`);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * "Ta VFC est élevée tandis que ta FCR, ta fréquence respiratoire et ta performance sommeil sont
 * dans leurs plages habituelles, il en résulte une récupération plus élevée."
 * Contributor names are feminine nouns with their article ("ta VFC").
 */
export function recoveryInsight(contribs: { name: string; dev: Deviation | null }[], band: RecoveryBand): string {
  const known = contribs.filter((c): c is { name: string; dev: Deviation } => c.dev !== null);
  // Same direction together: "ta fréquence respiratoire et ta performance sommeil sont basses".
  const group = (dev: Deviation, word: string) => {
    const names = known.filter((c) => c.dev === dev).map((c) => c.name);
    return names.length ? [`${list(names)} ${names.length > 1 ? `sont ${word}s` : `est ${word}`}`] : [];
  };
  const off = [...group('high', 'élevée'), ...group('low', 'basse')];
  const usual = known.filter((c) => c.dev === 'usual').map((c) => c.name);
  const result = { green: 'plus élevée', yellow: 'moyenne', red: 'plus basse' }[band];
  const inRange = (n: number) => (n > 1 ? 'sont dans leurs plages habituelles' : 'est dans sa plage habituelle');
  if (!known.length) return `Il en résulte une récupération ${result}.`;
  if (!off.length) return `${cap(list(usual))} ${inRange(usual.length)}, il en résulte une récupération ${result}.`;
  if (!usual.length) return `${cap(list(off))}, il en résulte une récupération ${result}.`;
  return `${cap(list(off))} tandis que ${list(usual)} ${inRange(usual.length)}, il en résulte une récupération ${result}.`;
}
