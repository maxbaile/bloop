/** Local-time day helpers. Day keys are YYYY-MM-DD in the device timezone. */

const pad = (n: number) => String(n).padStart(2, '0');

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const dayKeyOfTs = (ts: number) => dayKey(new Date(ts * 1000));

export function parseDayKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** [start, end) unix seconds of a local day (DST-safe: built from calendar fields). */
export function dayBounds(key: string): [number, number] {
  const d = parseDayKey(key);
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return [Math.floor(d.getTime() / 1000), Math.floor(next.getTime() / 1000)];
}

export function addDays(key: string, n: number): string {
  const d = parseDayKey(key);
  return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
}

export const todayKey = () => dayKey(new Date());

export function daysBetween(fromKey: string, toKey: string): string[] {
  const out: string[] = [];
  for (let k = fromKey; k <= toKey; k = addDays(k, 1)) out.push(k);
  return out;
}

const DAYS_FR = ['DIM.', 'LUN.', 'MAR.', 'MER.', 'JEU.', 'VEN.', 'SAM.'];
const MONTHS_FR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

/** "AUJOURD'HUI", "HIER", or "LUN. 7 DÉC." */
export function dayTitle(key: string): string {
  const t = todayKey();
  if (key === t) return "AUJOURD'HUI";
  if (key === addDays(t, -1)) return 'HIER';
  const d = parseDayKey(key);
  return `${DAYS_FR[d.getDay()]} ${d.getDate()} ${MONTHS_FR[d.getMonth()].toUpperCase()}`;
}

/** "MAR. 9 DÉC." whatever the day (dayTitle says "AUJOURD'HUI" for today). */
export function dayLabel(key: string): string {
  const d = parseDayKey(key);
  return `${DAYS_FR[d.getDay()]} ${d.getDate()} ${MONTHS_FR[d.getMonth()].toUpperCase()}`;
}

const WEEKDAYS_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
/** "mardi" */
export const weekdayName = (key: string) => WEEKDAYS_FR[parseDayKey(key).getDay()];

export const weekdayLetter = (key: string) => DAYS_FR[parseDayKey(key).getDay()][0];

export function clock(ts: number): string {
  const d = new Date(ts * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 452 → "7:32" (hours:minutes). */
export function hhmm(minutes: number): string {
  const m = Math.round(minutes);
  return `${Math.floor(m / 60)}:${pad(m % 60)}`;
}

/** 452 → "7 h 32" */
export function hm(minutes: number): string {
  const m = Math.round(minutes);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h} h ${pad(m % 60)}` : `${m} min`;
}

export function ago(ts: number, now = Date.now() / 1000): string {
  const s = Math.max(0, now - ts);
  if (s < 60) return "à l'instant";
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  return `il y a ${Math.floor(s / 86400)} j`;
}

/** "Mer. 9" (sep " ") or "Mer.\n9" for chart axes. */
export function shortDay(key: string, sep = ' '): string {
  const w = weekdayName(key);
  return `${w.charAt(0).toUpperCase()}${w.slice(1, 3)}.${sep}${parseDayKey(key).getDate()}`;
}
