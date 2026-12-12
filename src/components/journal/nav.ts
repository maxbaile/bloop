/** Navigation between the journal screens. */
import { router } from 'expo-router';

/** The daily entry for `day` (today by default); with `key`, straight to that question. */
export const openJournalEntry = (day?: string, key?: string) =>
  router.push({ pathname: '/journal/log', params: { ...(day ? { day } : {}), ...(key ? { key } : {}) } });

/** A past day's answers. */
export const openJournalDay = (day: string) => router.push({ pathname: '/journal/day', params: { day } });

/** A behaviour's impact, with the numbers behind it. */
export const openBehavior = (key: string) => router.push({ pathname: '/journal/behavior', params: { key } });
