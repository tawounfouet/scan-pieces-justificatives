import { useLocalSearchParams } from 'expo-router';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useDocument, useJourney } from '@/api/hooks';
import { Card, Loading, Pill, Screen, SectionLabel, TopBar } from '@/components/ui';
import { dateTime, day } from '@/format';
import { colors, type Tone } from '@/theme';

const DELIVERY: Record<string, { label: string; tone: Tone }> = {
  delivered: { label: 'Envoyée', tone: 'ok' },
  linked: { label: 'Liée', tone: 'info' },
  pending: { label: 'En cours', tone: 'info' },
  failed: { label: 'Échec', tone: 'warn' },
  waiting_validation: { label: 'Après validation', tone: 'neutral' },
  not_applicable: { label: 'Sans objet', tone: 'neutral' },
};
const SENSITIVITY: Record<string, string> = {
  internal: 'Interne', personal: 'Personnel', confidential: 'Confidentiel', restricted: 'Restreint', highly_sensitive: 'Très sensible',
};
const CHANNEL: Record<string, string> = { mobile_scan: 'Scan mobile', file_import: 'Import de fichier', batch_import: 'Import en lot' };

export default function JourneyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const doc = useDocument(id);
  const j = useJourney(id);
  const data = j.data;

  return (
    <Screen>
      <TopBar title="Parcours de la pièce" subtitle={doc.data?.title} />
      {!data ? (
        <Loading />
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 16 }}
          refreshControl={<RefreshControl refreshing={j.isRefetching} onRefresh={() => { j.refetch(); }} />}>
          <Card style={{ paddingHorizontal: 14, paddingVertical: 4 }}>
            <Info label="Identifiant unique" value={data.document_id} first />
            <Info label="Version" value={`${data.version}`} />
            <Info label="Entrée" value={`${CHANNEL[data.channel]} · ${data.pages} page${data.pages > 1 ? 's' : ''}`} />
            <Info label="Confidentialité" value={SENSITIVITY[data.sensitivity] ?? data.sensitivity} />
            <Info label="Conservation" value={data.retention_until ? `jusqu'au ${day(data.retention_until)}` : '—'} />
          </Card>

          <View>
            <SectionLabel>Utilisée par</SectionLabel>
            <Card>
              {data.deliveries.map((d, i) => {
                const st = DELIVERY[d.status] ?? { label: d.status, tone: 'neutral' as Tone };
                return (
                  <View key={d.target} style={[s.row, i > 0 && s.border]}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={{ fontSize: 15, fontWeight: '600', color: colors.ink }}>{d.label}</Text>
                      <Text style={{ fontSize: 13, color: colors.muted, marginTop: 2 }}>
                        {d.detail}{d.version ? ` · v${d.version}` : ''}
                      </Text>
                    </View>
                    <Pill label={st.label} tone={st.tone} />
                  </View>
                );
              })}
            </Card>
          </View>

          <View>
            <SectionLabel>Historique</SectionLabel>
            {data.history.map((h, i) => (
              <View key={`${h.at}-${i}`} style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ width: 12, alignItems: 'center' }}>
                  <View style={s.dot} />
                  {i < data.history.length - 1 ? <View style={s.line} /> : null}
                </View>
                <View style={{ flex: 1, flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingBottom: 12 }}>
                  <Text style={{ fontSize: 14, color: colors.ink, flexShrink: 1 }}>
                    {h.label}{h.actor !== 'system' ? ` par ${h.actor}` : ''}
                  </Text>
                  <Text style={{ fontSize: 14, color: colors.muted, fontVariant: ['tabular-nums'] }}>{dateTime(h.at)}</Text>
                </View>
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </Screen>
  );
}

function Info({ label, value, first }: { label: string; value: string; first?: boolean }) {
  return (
    <View style={[s.info, !first && s.border]}>
      <Text style={{ fontSize: 14, color: colors.muted }}>{label}</Text>
      <Text style={{ fontSize: 14, fontWeight: '600', color: colors.ink, flexShrink: 1, textAlign: 'right' }} selectable>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, paddingHorizontal: 14 },
  border: { borderTopWidth: 1, borderTopColor: colors.divider },
  info: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 8 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent, marginTop: 4 },
  line: { flex: 1, width: 2, backgroundColor: '#C7D2FE', marginTop: 2 },
});
