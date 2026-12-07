import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors } from '@/theme';

export const FAMILY_CHOICES = [
  { id: 'auto', label: 'Auto' },
  { id: 'purchase', label: 'Achat' },
  { id: 'sale', label: 'Vente' },
  { id: 'expense', label: 'Note de frais' },
  { id: 'bank', label: 'Banque' },
  { id: 'payroll', label: 'Paie' },
  { id: 'contract', label: 'Contrat' },
  { id: 'legal', label: 'Juridique' },
  { id: 'admin', label: 'Administratif' },
];

export function familyHint(id: string): string | null {
  if (id === 'payroll') return ' · visible RH uniquement';
  if (id === 'contract' || id === 'legal') return ' · accès restreint';
  return null;
}

export function FamilyPicker({ value, onChange, allowed }: { value: string; onChange: (id: string) => void; allowed?: Set<string> }) {
  const choices = FAMILY_CHOICES.filter((c) => c.id === 'auto' || !allowed || allowed.has(c.id));
  return (
    <View style={st.grid}>
      {choices.map((c) => {
        const selected = value === c.id;
        return (
          <Pressable
            key={c.id}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(c.id)}
            style={[st.cell, selected && st.selected]}>
            <Text style={[st.label, selected && { color: colors.accent }]} numberOfLines={1}>{c.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const st = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: {
    width: '31.5%', height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4,
  },
  selected: { borderWidth: 2, borderColor: colors.accent, backgroundColor: colors.accentSoft },
  label: { fontSize: 14, fontWeight: '500', color: colors.ink },
});
