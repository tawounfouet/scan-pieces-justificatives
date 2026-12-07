import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DEMO_PROFILES, ENTRA_ENABLED, useAuth } from '@/auth/AuthContext';
import { Button, Icon, Screen } from '@/components/ui';
import { colors } from '@/theme';

const STEPS = ['Filmez ou importez la pièce', 'Vérifiez les champs extraits', 'Elle part vers les bons outils'];

export default function Login() {
  const { signInDemo, signInEntra, entraReady } = useAuth();
  const [busy, setBusy] = useState(false);

  return (
    <Screen edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={st.container}>
        <View style={{ gap: 20, flex: 1, justifyContent: 'center' }}>
          <View style={st.logo}>
            <Icon name="maximize" size={32} color="#FFFFFF" />
          </View>
          <Text style={st.title} accessibilityRole="header">Pièces justificatives</Text>
          <Text style={st.lead}>
            Scannez ou importez vos factures, notes de frais, relevés, contrats et bulletins. Chaque pièce n’entre
            qu’une fois et sert ensuite à tous les outils de l’entreprise.
          </Text>
          <View style={{ gap: 12, marginTop: 4 }}>
            {STEPS.map((step, i) => (
              <View key={step} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                <View style={st.stepDot}>
                  <Text style={{ color: colors.accent, fontWeight: '600', fontSize: 13 }}>{i + 1}</Text>
                </View>
                <Text style={{ fontSize: 15, color: colors.ink }}>{step}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={{ gap: 12, marginTop: 32 }}>
          {ENTRA_ENABLED ? (
            <>
              <Button
                variant="dark"
                icon="lock"
                label="Connexion entreprise (SSO)"
                disabled={!entraReady}
                loading={busy}
                onPress={async () => {
                  setBusy(true);
                  try {
                    await signInEntra();
                  } finally {
                    setBusy(false);
                  }
                }}
                style={{ flex: 0, minHeight: 56 }}
              />
              <Text style={st.note}>Authentification unique Entra ID. Vos pièces restent hébergées dans l’Union européenne.</Text>
            </>
          ) : (
            <>
              <Text style={st.demoTitle}>Mode démonstration : choisissez un profil</Text>
              {DEMO_PROFILES.map((p) => (
                <Pressable
                  key={p.id}
                  accessibilityRole="button"
                  onPress={() => signInDemo(p)}
                  style={({ pressed }) => [st.profile, pressed && { opacity: 0.7 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 15, fontWeight: '600', color: colors.ink }}>{p.name}</Text>
                    <Text style={{ fontSize: 13, color: colors.muted, marginTop: 2 }}>{p.description}</Text>
                  </View>
                  <Icon name="chevron-right" color={colors.muted} />
                </Pressable>
              ))}
              <Text style={st.note}>
                Pour la connexion Entra ID, renseignez EXPO_PUBLIC_ENTRA_TENANT_ID, EXPO_PUBLIC_ENTRA_CLIENT_ID et
                EXPO_PUBLIC_API_SCOPE.
              </Text>
            </>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

const st = StyleSheet.create({
  container: { flexGrow: 1, padding: 24, paddingBottom: 32 },
  logo: { width: 64, height: 64, borderRadius: 18, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 32, fontWeight: '700', color: colors.ink, letterSpacing: -0.5 },
  lead: { fontSize: 17, lineHeight: 25, color: '#4B5563' },
  stepDot: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' },
  note: { textAlign: 'center', fontSize: 13, lineHeight: 19, color: colors.muted },
  demoTitle: { fontSize: 13, fontWeight: '600', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  profile: {
    flexDirection: 'row', alignItems: 'center', padding: 14, minHeight: 56, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.border, borderRadius: 14,
  },
});
