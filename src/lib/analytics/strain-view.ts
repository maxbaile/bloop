/** What the strain screen says about a day's strain (WHOOP's four bands of the 0–21 scale). */

export type StrainBand = { name: string; from: number; to: number; text: string };

export const STRAIN_BANDS: StrainBand[] = [
  { name: "léger", from: 0, to: 9.9, text: "Ton corps a peu travaillé : de quoi récupérer." },
  { name: "modéré", from: 10, to: 13.9, text: "Ton système cardiovasculaire a été sollicité sans excès." },
  { name: "intense", from: 14, to: 17.9, text: "Ton système cardiovasculaire a travaillé dur." },
  { name: "maximal", from: 18, to: 21, text: "Une charge très élevée : prévois de bien récupérer." },
];

export const strainBand = (v: number) =>
  STRAIN_BANDS.find((b) => v < b.to + 0.05) ?? STRAIN_BANDS[STRAIN_BANDS.length - 1];

const fr = (v: number) => v.toFixed(1).replace(".", ",");

/** "Un effort compris entre 14,0 et 17,9 est considéré comme intense. …" plus the target, if any. */
export function strainInsight(v: number, target: [number, number] | null, past = false): string {
  const b = strainBand(v);
  const base = `Un effort compris entre ${fr(b.from)} et ${fr(b.to)} est considéré comme ${b.name}. ${b.text}`;
  if (!target) return base;
  const where = v < target[0] ? "en dessous de" : v > target[1] ? "au-dessus de" : "dans";
  return `${base} Tu ${past ? "étais" : "es"} ${where} ton objectif du jour (${fr(target[0])} à ${fr(target[1])}), calé sur ta Recovery.`;
}

/** Seconds in zones 1–3 and 4–5 from the five zone totals. */
export const zoneGroups = (z: number[]) => ({
  low: (z[0] ?? 0) + (z[1] ?? 0) + (z[2] ?? 0),
  high: (z[3] ?? 0) + (z[4] ?? 0),
});
