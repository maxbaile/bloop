import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';

import { Body, Label } from '@/components/text';
import { Button, Card } from '@/components/ui';
import { tanakaMaxHr } from '@/lib/analytics/strain';
import type { Profile } from '@/lib/analytics/types';
import { updateProfile } from '@/lib/data/repo';
import { useApp } from '@/lib/store';
import { C, F, S } from '@/theme';

function Field({ label, value, onChange, suffix, numeric = true, placeholder }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  suffix?: string;
  numeric?: boolean;
  placeholder?: string;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.line }}>
      <Body style={{ flex: 1 }}>{label}</Body>
      <TextInput
        value={value}
        onChangeText={onChange}
        keyboardType={numeric ? 'decimal-pad' : 'default'}
        placeholder={placeholder}
        placeholderTextColor={C.text3}
        style={{ color: C.text, fontFamily: F.num, fontSize: 20, minWidth: 80, textAlign: 'right' }}
      />
      {suffix && (
        <Label size={12} style={{ marginLeft: 6, width: 36 }}>
          {suffix}
        </Label>
      )}
    </View>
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
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ padding: S.lg, gap: S.lg }} keyboardDismissMode="interactive">
      <Card style={{ paddingVertical: 0 }}>
        <Field label="Prénom" value={p.name} onChange={(name) => setP({ ...p, name })} numeric={false} placeholder="—" />
        <Field label="Âge" value={p.age} onChange={(age) => setP({ ...p, age })} suffix="ans" />
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.line }}>
          <Body style={{ flex: 1 }}>Sexe (calcul des calories)</Body>
          <View style={{ flexDirection: 'row', backgroundColor: C.cardHigh, borderRadius: 999, padding: 3 }}>
            {(['male', 'female'] as const).map((s) => (
              <Pressable
                key={s}
                onPress={() => setP({ ...p, sex: s })}
                style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999, backgroundColor: p.sex === s ? C.text : 'transparent' }}>
                <Label size={12} color={p.sex === s ? C.bg : C.text2}>
                  {s === 'male' ? 'Homme' : 'Femme'}
                </Label>
              </Pressable>
            ))}
          </View>
        </View>
        <Field label="Poids" value={p.weightKg} onChange={(weightKg) => setP({ ...p, weightKg })} suffix="kg" />
        <Field label="Taille" value={p.heightCm} onChange={(heightCm) => setP({ ...p, heightCm })} suffix="cm" />
      </Card>

      <Card style={{ paddingVertical: 0 }}>
        <Field label="Besoin de sommeil de base" value={p.sleepNeedHours} onChange={(sleepNeedHours) => setP({ ...p, sleepNeedHours })} suffix="h" />
        <Field
          label="FC max (optionnel)"
          value={p.maxHrOverride}
          onChange={(maxHrOverride) => setP({ ...p, maxHrOverride })}
          suffix="bpm"
          placeholder={String(tanakaMaxHr(num(p.age, profile.age, 10, 100)))}
        />
      </Card>
      <Body size={12} color={C.text3}>
        Sans valeur, la FC max est estimée (208 − 0,7 × âge) puis relevée si tu dépasses cette valeur à l’effort. Modifier le
        profil recalcule les 30 derniers jours.
      </Body>

      <Button title={saving ? 'Enregistrement…' : 'Enregistrer'} onPress={save} disabled={saving} />
    </ScrollView>
  );
}
