/**
 * The journal's behaviour catalogue, grouped by WHOOP's categories. The user picks which ones to
 * track (about ten at a time, as WHOOP recommends) and can add their own yes/no behaviours.
 *
 * Questions are asked each morning about the previous day and evening; the answer is saved under
 * the day whose Recovery it affects (see journal.ts). Keys are stored with the answers: never
 * rename one.
 */
import type { SFSymbol } from 'expo-symbols';

export type CategoryKey =
  | 'sleep'
  | 'nutrition'
  | 'recovery'
  | 'mental'
  | 'hormonal'
  | 'supplements'
  | 'substances'
  | 'lifestyle'
  | 'custom';

export const CATEGORIES: { key: CategoryKey; label: string }[] = [
  { key: 'sleep', label: 'Sommeil' },
  { key: 'nutrition', label: 'Nutrition' },
  { key: 'recovery', label: 'Récupération' },
  { key: 'mental', label: 'Bien-être mental' },
  { key: 'hormonal', label: 'Santé hormonale' },
  { key: 'supplements', label: 'Compléments' },
  { key: 'substances', label: 'Médicaments & substances' },
  { key: 'lifestyle', label: 'Mode de vie' },
  { key: 'custom', label: 'Mes comportements' },
];

/** Asked after "Oui" (optional): how many, and for some the time of the last one. */
export type FollowUp = {
  amount: { question: string; unit: [singular: string, plural: string]; max: number; initial: number };
  /** Time of the last one, in minutes after midnight. */
  time?: { question: string; initial: number };
};

export type Behavior = {
  key: string;
  /** Short name, in lists. */
  label: string;
  /** The daily question. */
  question: string;
  icon: SFSymbol;
  category: CategoryKey;
  followUp?: FollowUp;
  /** Created by the user. */
  custom?: boolean;
};

/** A behaviour the user created: a name and its daily yes/no question. */
export type CustomBehavior = { key: string; label: string; question: string; icon: SFSymbol };

const CAFFEINE_FOLLOW_UP: FollowUp = {
  amount: { question: 'Portions', unit: ['portion', 'portions'], max: 10, initial: 1 },
  time: { question: 'Dernière à', initial: 15 * 60 },
};

type Entry = Omit<Behavior, 'category'>;

const BY_CATEGORY: Record<Exclude<CategoryKey, 'custom'>, Entry[]> = {
  sleep: [
    { key: 'screens', label: 'Écrans au lit', question: 'As-tu regardé un écran une fois au lit ?', icon: 'iphone' },
    { key: 'reading', label: 'Lecture avant de dormir', question: 'As-tu lu avant de dormir ?', icon: 'book.fill' },
    { key: 'shared_bed', label: 'Lit partagé', question: 'As-tu partagé ton lit ?', icon: 'bed.double.fill' },
    { key: 'sleep_mask', label: 'Masque de nuit', question: 'As-tu dormi avec un masque de nuit ?', icon: 'eye.slash.fill' },
    { key: 'earplugs', label: 'Bouchons d’oreilles', question: 'As-tu dormi avec des bouchons d’oreilles ?', icon: 'ear.fill' },
    { key: 'cool_room', label: 'Chambre fraîche', question: 'Ta chambre était-elle fraîche (19 °C ou moins) ?', icon: 'thermometer.snowflake' },
    { key: 'white_noise', label: 'Bruit blanc', question: 'As-tu dormi avec un bruit blanc ou un ventilateur ?', icon: 'waveform' },
    { key: 'regular_bedtime', label: 'Coucher à heure fixe', question: 'T’es-tu couché à ton heure habituelle (à 30 min près) ?', icon: 'clock.fill' },
    { key: 'nap', label: 'Sieste', question: 'As-tu fait une sieste hier ?', icon: 'zzz' },
    { key: 'away_from_home', label: 'Nuit hors de chez toi', question: 'As-tu dormi ailleurs que chez toi ?', icon: 'suitcase.fill' },
    { key: 'pet_in_bed', label: 'Animal dans le lit', question: 'Un animal a-t-il dormi dans ton lit ?', icon: 'pawprint.fill' },
    { key: 'bright_light_evening', label: 'Lumière vive le soir', question: 'Es-tu resté sous une lumière vive dans l’heure avant le coucher ?', icon: 'lightbulb.fill' },
    { key: 'blue_light_glasses', label: 'Lunettes anti-lumière bleue', question: 'As-tu porté des lunettes anti-lumière bleue le soir ?', icon: 'eyeglasses' },
  ],
  nutrition: [
    { key: 'caffeine', label: 'Caféine', question: 'As-tu consommé de la caféine hier ?', icon: 'cup.and.saucer.fill', followUp: CAFFEINE_FOLLOW_UP },
    { key: 'caffeine_late', label: 'Caféine après 14 h', question: 'As-tu pris de la caféine après 14 h ?', icon: 'cup.and.saucer.fill', followUp: CAFFEINE_FOLLOW_UP },
    { key: 'late_meal', label: 'Repas moins de 2 h avant le coucher', question: 'As-tu mangé moins de 2 h avant de te coucher ?', icon: 'fork.knife' },
    { key: 'hydrated', label: 'Bien hydraté', question: 'As-tu bu assez d’eau hier ?', icon: 'drop.fill' },
    { key: 'big_dinner', label: 'Dîner copieux', question: 'As-tu fait un dîner copieux ?', icon: 'takeoutbag.and.cup.and.straw.fill' },
    { key: 'sugar', label: 'Sucre le soir', question: 'As-tu mangé sucré dans la soirée ?', icon: 'birthday.cake.fill' },
    { key: 'processed_food', label: 'Aliments ultra-transformés', question: 'As-tu mangé des plats ultra-transformés hier ?', icon: 'bag.fill' },
    { key: 'fasting', label: 'Jeûne intermittent', question: 'As-tu pratiqué un jeûne intermittent hier ?', icon: 'timer' },
    { key: 'vegetables', label: 'Fruits et légumes', question: 'As-tu mangé au moins cinq fruits et légumes ?', icon: 'carrot.fill' },
    { key: 'protein', label: 'Assez de protéines', question: 'As-tu mangé assez de protéines hier ?', icon: 'fish.fill' },
    { key: 'spicy_food', label: 'Repas épicé', question: 'As-tu mangé épicé le soir ?', icon: 'flame.fill' },
    { key: 'energy_drink', label: 'Boisson énergisante', question: 'As-tu bu une boisson énergisante ?', icon: 'bolt.fill' },
    { key: 'plant_based', label: 'Journée végétarienne', question: 'As-tu mangé végétarien toute la journée ?', icon: 'leaf.fill' },
  ],
  recovery: [
    { key: 'sauna', label: 'Sauna', question: 'As-tu fait un sauna ?', icon: 'thermometer.sun.fill' },
    { key: 'cold_exposure', label: 'Bain froid', question: 'As-tu pris un bain ou une douche froide ?', icon: 'snowflake' },
    { key: 'stretching', label: 'Étirements', question: 'T’es-tu étiré ?', icon: 'figure.flexibility' },
    { key: 'yoga', label: 'Yoga', question: 'As-tu fait du yoga ?', icon: 'figure.yoga' },
    { key: 'massage', label: 'Massage', question: 'As-tu reçu un massage ou utilisé un rouleau ?', icon: 'hand.raised.fill' },
    { key: 'compression', label: 'Vêtements de compression', question: 'As-tu porté des vêtements de compression ?', icon: 'figure.walk' },
    { key: 'rest_day', label: 'Jour de repos', question: 'Était-ce un jour de repos, sans entraînement ?', icon: 'sofa.fill' },
    { key: 'soreness', label: 'Courbatures', question: 'Avais-tu des courbatures ?', icon: 'figure.strengthtraining.traditional' },
    { key: 'injury', label: 'Blessure ou douleur', question: 'Avais-tu une blessure ou une douleur ?', icon: 'bandage.fill' },
    { key: 'sick', label: 'Malade', question: 'Étais-tu malade ?', icon: 'facemask.fill' },
  ],
  mental: [
    { key: 'stressful_day', label: 'Journée stressante', question: 'As-tu eu une journée stressante ?', icon: 'bolt.heart.fill' },
    { key: 'meditation', label: 'Méditation ou respiration', question: 'As-tu médité ou fait un exercice de respiration ?', icon: 'wind' },
    { key: 'gratitude', label: 'Gratitude', question: 'As-tu noté ce pour quoi tu es reconnaissant ?', icon: 'heart.text.square.fill' },
    { key: 'journaling', label: 'Écriture', question: 'As-tu écrit dans un carnet ?', icon: 'square.and.pencil' },
    { key: 'socialized', label: 'Moment entre amis', question: 'As-tu passé du temps avec des amis ou ta famille ?', icon: 'person.3.fill' },
    { key: 'nature', label: 'Temps dans la nature', question: 'As-tu passé du temps dans la nature ?', icon: 'tree.fill' },
    { key: 'anxiety', label: 'Anxiété', question: 'T’es-tu senti anxieux ?', icon: 'cloud.rain.fill' },
    { key: 'therapy', label: 'Séance de thérapie', question: 'As-tu eu une séance de thérapie ?', icon: 'bubble.left.and.bubble.right.fill' },
    { key: 'good_mood', label: 'Bonne humeur', question: 'Étais-tu de bonne humeur hier ?', icon: 'face.smiling' },
  ],
  hormonal: [
    { key: 'period', label: 'Règles', question: 'Avais-tu tes règles ?', icon: 'drop.circle.fill' },
    { key: 'pms', label: 'Syndrome prémenstruel', question: 'Avais-tu des symptômes prémenstruels ?', icon: 'waveform.path' },
    { key: 'hormonal_contraception', label: 'Contraception hormonale', question: 'As-tu pris une contraception hormonale ?', icon: 'pills.circle.fill' },
    { key: 'hrt', label: 'Traitement hormonal', question: 'As-tu pris ton traitement hormonal ?', icon: 'cross.vial.fill' },
    { key: 'hot_flashes', label: 'Bouffées de chaleur', question: 'As-tu eu des bouffées de chaleur ?', icon: 'thermometer.high' },
    { key: 'sex', label: 'Relations sexuelles', question: 'As-tu eu des relations sexuelles ?', icon: 'heart.fill' },
  ],
  supplements: [
    { key: 'magnesium', label: 'Magnésium', question: 'As-tu pris du magnésium ?', icon: 'capsule.fill' },
    { key: 'melatonin', label: 'Mélatonine', question: 'As-tu pris de la mélatonine ?', icon: 'moon.fill' },
    { key: 'vitamin_d', label: 'Vitamine D', question: 'As-tu pris de la vitamine D ?', icon: 'sun.min.fill' },
    { key: 'omega3', label: 'Oméga-3', question: 'As-tu pris des oméga-3 ?', icon: 'drop.halffull' },
    { key: 'creatine', label: 'Créatine', question: 'As-tu pris de la créatine ?', icon: 'bolt.circle.fill' },
    { key: 'ashwagandha', label: 'Ashwagandha', question: 'As-tu pris de l’ashwagandha ?', icon: 'leaf.circle.fill' },
    { key: 'electrolytes', label: 'Électrolytes', question: 'As-tu pris des électrolytes ?', icon: 'drop.triangle.fill' },
    { key: 'multivitamin', label: 'Multivitamines', question: 'As-tu pris des multivitamines ?', icon: 'pills.fill' },
    { key: 'probiotics', label: 'Probiotiques', question: 'As-tu pris des probiotiques ?', icon: 'allergens' },
    { key: 'protein_shake', label: 'Shake protéiné', question: 'As-tu pris un shake protéiné ?', icon: 'waterbottle.fill' },
  ],
  substances: [
    {
      key: 'alcohol',
      label: 'Alcool',
      question: 'As-tu bu de l’alcool ?',
      icon: 'wineglass.fill',
      followUp: { amount: { question: 'Verres', unit: ['verre', 'verres'], max: 15, initial: 2 } },
    },
    { key: 'cannabis', label: 'Cannabis', question: 'As-tu consommé du cannabis ?', icon: 'leaf.arrow.triangle.circlepath' },
    { key: 'nicotine', label: 'Nicotine', question: 'As-tu consommé de la nicotine ?', icon: 'smoke.fill' },
    { key: 'sleep_medication', label: 'Somnifère sur ordonnance', question: 'As-tu pris un somnifère sur ordonnance ?', icon: 'pills.fill' },
    { key: 'adhd_medication', label: 'Traitement TDAH', question: 'As-tu pris ton traitement TDAH ?', icon: 'brain.head.profile' },
    { key: 'bp_medication', label: 'Traitement de la tension', question: 'As-tu pris ton traitement contre l’hypertension ?', icon: 'heart.text.square' },
    { key: 'antihistamine', label: 'Antihistaminique', question: 'As-tu pris un antihistaminique ?', icon: 'allergens.fill' },
    { key: 'painkillers', label: 'Antidouleurs', question: 'As-tu pris des antidouleurs ?', icon: 'cross.case.fill' },
  ],
  lifestyle: [
    { key: 'evening_workout', label: 'Sport en soirée', question: 'As-tu fait du sport en soirée ?', icon: 'figure.run' },
    { key: 'morning_light', label: 'Lumière du matin', question: 'As-tu pris la lumière du jour dans l’heure après le réveil ?', icon: 'sunrise.fill' },
    { key: 'outdoor_time', label: 'Temps dehors en journée', question: 'As-tu passé du temps dehors en journée ?', icon: 'sun.max.fill' },
    { key: 'steps_10k', label: '10 000 pas', question: 'As-tu fait au moins 10 000 pas ?', icon: 'figure.walk.motion' },
    { key: 'sedentary', label: 'Journée assise', question: 'As-tu passé la journée principalement assis ?', icon: 'chair.fill' },
    { key: 'worked_late', label: 'Travail tard', question: 'As-tu travaillé tard le soir ?', icon: 'laptopcomputer' },
    { key: 'travel', label: 'Voyage', question: 'As-tu voyagé hier ?', icon: 'airplane' },
    { key: 'long_drive', label: 'Long trajet en voiture', question: 'As-tu conduit plus d’une heure ?', icon: 'car.fill' },
    { key: 'woken_by_child', label: 'Réveillé par un enfant', question: 'Un enfant t’a-t-il réveillé cette nuit ?', icon: 'figure.and.child.holdinghands' },
  ],
};

export const CATALOG: Behavior[] = (Object.keys(BY_CATEGORY) as (keyof typeof BY_CATEGORY)[]).flatMap((category) =>
  BY_CATEGORY[category].map((b) => ({ ...b, category })),
);

/** The ten questions Bloop asked before the journal became customisable: tracked by default. */
export const DEFAULT_TRACKED = [
  'alcohol',
  'caffeine_late',
  'late_meal',
  'screens',
  'evening_workout',
  'stressful_day',
  'reading',
  'meditation',
  'hydrated',
  'shared_bed',
];

/** WHOOP's advice: about ten behaviours at a time give clear results (not a hard cap). */
export const RECOMMENDED_TRACKED = 10;

/** Icons offered for a custom behaviour. */
export const CUSTOM_ICONS: SFSymbol[] = [
  'star.fill',
  'heart.fill',
  'bolt.fill',
  'leaf.fill',
  'drop.fill',
  'moon.fill',
  'sun.max.fill',
  'flame.fill',
  'figure.walk',
  'fork.knife',
  'pills.fill',
  'book.fill',
];

const BY_KEY = new Map(CATALOG.map((b) => [b.key, b]));

export const customToBehavior = (c: CustomBehavior): Behavior => ({ ...c, category: 'custom', custom: true });

/** The behaviour behind a stored key: catalogue, then the user's own; null once deleted. */
export function behaviorOf(key: string, custom: CustomBehavior[]): Behavior | null {
  const b = BY_KEY.get(key);
  if (b) return b;
  const c = custom.find((x) => x.key === key);
  return c ? customToBehavior(c) : null;
}

/** Case- and accent-insensitive match on the name, the question or the category. */
export function matchesSearch(b: Behavior, query: string): boolean {
  const fold = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();
  const q = fold(query.trim());
  if (!q) return true;
  const category = CATEGORIES.find((c) => c.key === b.category)?.label ?? '';
  return [b.label, b.question, category].some((s) => fold(s).includes(q));
}

/** A fresh key for a custom behaviour (never reused: answers are stored by key). */
export const customKey = (now = Date.now()) => `custom_${now.toString(36)}`;

/** The question suggested for a custom behaviour: "Marche après le dîner" → "Hier : marche après le dîner ?" */
export function suggestQuestion(name: string): string {
  const n = name.trim();
  return n ? `Hier : ${n.charAt(0).toLowerCase()}${n.slice(1)} ?` : '';
}
