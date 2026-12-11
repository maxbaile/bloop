import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { caps, PanelButton } from '@/components/panel';
import { Tile } from '@/components/ui';
import { tanakaMaxHr } from '@/lib/analytics/strain';
import type { Profile } from '@/lib/analytics/types';
import { updateProfile } from '@/lib/data/repo';
import { useApp } from '@/lib/store';
import { C, R, S } from '@/theme';

/** One line of a profile tile: label on the left, the value (and its unit) on the right. */
function Line({ label, last, children }: { label: string; last?: boolean; children: ReactNode }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: S.sm,
        minHeight: 56,
        paddingVertical: S.sm,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: C.divider,
      }}>
      <Text style={{ color: C.text, fontSize: 15, flex: 1 }}>{label}</Text>
      {children}
    </View>
  );
}

function Field({ label, value, onChange, suffix, numeric = true, placeholder, last }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  suffix?: string;
  numeric?: boolean;
  placeholder?: string;
  last?: boolean;
}) {
  return (
    <Line label={label} last={last}>
      <TextInput
        value={value}
        onChangeText={onChange}
        keyboardType={numeric ? 'decimal-pad' : 'default'}
        placeholder={placeholder}
        placeholderTextColor={C.text3}
        accessibilityLabel={label}
        style={{ color: C.text, fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'], minWidth: 80, maxWidth: 160, textAlign: 'right' }}
      />
      {suffix && <Text style={{ color: C.text2, fontSize: 13, fontWeight: '600', width: 32 }}>{suffix}</Text>}
    </Line>
  );
}

export default function ProfileScreen() {
  const profile = useApp((s) => s.profile);
  const [p, setP] = useState({
    name: profile.name,
    age: String(profile.age),
    weightKg: String(profile.weightKg),
    heightCm: String(profile.heightCm),
    sleepNeedHours: String(profile.sleepNeedHours),
    maxHrOverride: profile.maxHrOverride ? String(profile.maxHrOverride) : '',
    sex: profile.sex,
  });
  const [saving, setSaving] = useState(false);
  /** Parsed value inside [min, max], else the previous one (calories and zones depend on it). */
  const num = (s: string, fallback: number, min: number, max: number) => {
    const v = parseFloat(s.replace(',', '.'));
    return Number.isFinite(v) && v >= min && v <= max ? v : fallback;
  };

  const save = async () => {
    setSaving(true);
    const next: Profile = {
      name: p.name.trim(),
      age: Math.round(num(p.age, profile.age, 10, 100)),
      sex: p.sex,
      weightKg: num(p.weightKg, profile.weightKg, 25, 300),
      heightCm: num(p.heightCm, profile.heightCm, 100, 250),
      sleepNeedHours: num(p.sleepNeedHours, profile.sleepNeedHours, 5, 11),
      maxHrOverride: p.maxHrOverride ? Math.round(num(p.maxHrOverride, 0, 120, 230)) || undefined : undefined,
    };
    router.back();
    await updateProfile(next);
    setSaving(false);
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: C.page }}
      contentContainerStyle={{ padding: S.lg, gap: S.lg }}
      keyboardDismissMode="interactive"
      automaticallyAdjustKeyboardInsets>
      <Tile style={{ paddingVertical: 0 }}>
        <Field label="Prénom" value={p.name} onChange={(name) => setP({ ...p, name })} numeric={false} placeholder="—" />
        <Field label="Âge" value={p.age} onChange={(age) => setP({ ...p, age })} suffix="ans" />
        <Line label="Sexe (calcul des calories)">
          <View style={{ flexDirection: 'row', backgroundColor: C.tileFill, borderRadius: R.pill, padding: 3 }}>
            {(['male', 'female'] as const).map((s) => (
              <Pressable
                key={s}
                onPress={() => setP({ ...p, sex: s })}
                accessibilityRole="radio"
                accessibilityState={{ selected: p.sex === s }}
                style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: R.pill, backgroundColor: p.sex === s ? C.text : 'transparent' }}>
                <Text style={[caps(11), { color: p.sex === s ? C.page : C.text2 }]}>{s === 'male' ? 'Homme' : 'Femme'}</Text>
              </Pressable>
            ))}
          </View>
        </Line>
        <Field label="Poids" value={p.weightKg} onChange={(weightKg) => setP({ ...p, weightKg })} suffix="kg" />
        <Field label="Taille" value={p.heightCm} onChange={(heightCm) => setP({ ...p, heightCm })} suffix="cm" last />
      </Tile>

      <Tile style={{ paddingVertical: 0 }}>
        <Field label="Besoin de sommeil de base" value={p.sleepNeedHours} onChange={(sleepNeedHours) => setP({ ...p, sleepNeedHours })} suffix="h" />
        <Field
          label="FC max (optionnel)"
          value={p.maxHrOverride}
          onChange={(maxHrOverride) => setP({ ...p, maxHrOverride })}
          suffix="bpm"
          placeholder={String(tanakaMaxHr(num(p.age, profile.age, 10, 100)))}
          last
        />
      </Tile>
      <Text style={{ color: C.text3, fontSize: 12, lineHeight: 17 }}>
        Sans valeur, la FC max est estimée (208 − 0,7 × âge) puis relevée si tu dépasses cette valeur à l’effort. Modifier le
        profil recalcule les 30 derniers jours.
      </Text>

      <PanelButton title={saving ? 'Enregistrement…' : 'Enregistrer'} onPress={save} disabled={saving} />
    </ScrollView>
  );
}
