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
 * "Ta VFC est élevée tandis que ta FCR est dans sa plage habituelle, il en résulte une récupération
 * plus élevée, malgré ta performance de sommeil basse."
 * Only what Recovery is computed from is named: a contributor without a `good` direction (breathing
 * rate) is left out. On a green or red morning, one that pulled the other way is a "malgré", never a
 * cause. Contributor names are feminine nouns with their article ("ta VFC").
 */
export function recoveryInsight(
  contribs: { name: string; dev: Deviation | null; good: 'up' | 'down' | null }[],
  band: RecoveryBand,
): string {
  type Known = { name: string; dev: Deviation; good: 'up' | 'down' };
  const known = contribs.filter((c): c is Known => c.dev !== null && c.good !== null);
  const helps = (c: Known) => (c.dev === 'high') === (c.good === 'up');
  const against = (c: Known) => c.dev !== 'usual' && band !== 'yellow' && helps(c) !== (band === 'green');
  const causes = known.filter((c) => c.dev !== 'usual' && !against(c));
  // Same direction together: "ta VFC et ta performance de sommeil sont basses".
  const group = (dev: Deviation, word: string) => {
    const names = causes.filter((c) => c.dev === dev).map((c) => c.name);
    return names.length ? [`${list(names)} ${names.length > 1 ? `sont ${word}s` : `est ${word}`}`] : [];
  };
  const off = [...group('high', 'élevée'), ...group('low', 'basse')];
  const usual = known.filter((c) => c.dev === 'usual').map((c) => c.name);
  const inRange = `${list(usual)} ${usual.length > 1 ? 'sont dans leurs plages habituelles' : 'est dans sa plage habituelle'}`;
  const despite = known.filter(against).map((c) => `${c.name} ${c.dev === 'high' ? 'élevée' : 'basse'}`);
  const result = { green: 'plus élevée', yellow: 'moyenne', red: 'plus basse' }[band];
  const end = `l en résulte une récupération ${result}${despite.length ? `, malgré ${list(despite)}` : ''}.`;
  if (!off.length && !usual.length) return `I${end}`;
  const facts = !off.length ? inRange : !usual.length ? list(off) : `${list(off)} tandis que ${inRange}`;
  return `${cap(facts)}, i${end}`;
}
