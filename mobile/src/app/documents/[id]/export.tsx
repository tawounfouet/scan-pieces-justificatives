import { File, Paths } from 'expo-file-system';
import { router, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { api } from '@/api/client';
import { useDocument } from '@/api/hooks';
import { BottomBar, Button, Card, Icon, Screen, SectionLabel, TopBar } from '@/components/ui';
import { amount } from '@/format';
import { colors } from '@/theme';

type FileKey = 'json' | 'documents' | 'lines';
const FILES: { key: FileKey; name: string; description: string }[] = [
  { key: 'json', name: 'export.json', description: 'Données complètes, confiances et contrôles' },
  { key: 'documents', name: 'documents.csv', description: 'Une ligne par pièce' },
  { key: 'lines', name: 'lines.csv', description: 'Lignes de facture ou opérations' },
];

export default function Export() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useDocument(id);
  const [selected, setSelected] = useState<Set<FileKey>>(new Set(['json', 'documents']));
  const [dialect, setDialect] = useState<'fr' | 'rfc4180'>('fr');
  const [busy, setBusy] = useState(false);

  async function share() {
    setBusy(true);
    try {
      for (const f of FILES.filter((x) => selected.has(x.key))) {
        const content = f.key === 'json' ? await api.exportJson(id) : await api.exportCsv(id, f.key, dialect);
        const file = new File(Paths.cache, `${id}_${f.name}`);
        file.create({ overwrite: true });
        file.write(content);
        // One share sheet per file: both iOS and Android share a single file reliably.
        await Sharing.shareAsync(file.uri, {
          mimeType: f.key === 'json' ? 'application/json' : 'text/csv',
          dialogTitle: f.name,
          UTI: f.key === 'json' ? 'public.json' : 'public.comma-separated-values-text',
        });
      }
    } catch (e) {
      Alert.alert('Export impossible', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const toggle = (k: FileKey) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  return (
    <Screen>
      <TopBar title="Exporter" />
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 20 }}>
        {data?.status === 'ready' ? (
          <View style={st.success}>
            <View style={st.successDot}><Icon name="check" size={18} color="#FFFFFF" /></View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: '#0B3F30' }}>Pièce validée</Text>
              <Text style={{ fontSize: 13, color: '#0B5A43', marginTop: 2 }} numberOfLines={1}>
                {data.title}{data.result?.totals.gross.value ? ` · ${amount(data.result.totals.gross.value)} TTC` : ''}
              </Text>
            </View>
          </View>
        ) : null}

        <Pressable accessibilityRole="button" onPress={() => router.push(`/documents/${id}/journey`)} style={st.distribution}>
          <Icon name="share-2" size={22} color={colors.accent} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors.ink }}>
              {data?.status === 'ready' ? 'Déjà distribuée automatiquement' : 'Distribuée automatiquement après validation'}
            </Text>
            <Text style={{ fontSize: 14, color: colors.muted }}>Voir où la pièce est utilisée</Text>
          </View>
          <Text style={{ fontSize: 14, fontWeight: '600', color: colors.accent }}>Voir</Text>
        </Pressable>

        <View>
          <SectionLabel>Export manuel</SectionLabel>
          <Card>
            {FILES.map((f, i) => (
              <Option key={f.key} first={i === 0} checked={selected.has(f.key)} kind="checkbox" title={f.name}
                description={f.description} onPress={() => toggle(f.key)} />
            ))}
          </Card>
        </View>
        <View>
          <SectionLabel>Format CSV</SectionLabel>
          <Card>
            <Option first checked={dialect === 'fr'} kind="radio" title="Excel français" description="Séparateur ; et décimale ,"
              onPress={() => setDialect('fr')} />
            <Option checked={dialect === 'rfc4180'} kind="radio" title="Standard technique"
              description="Séparateur , et décimale . (RFC 4180)" onPress={() => setDialect('rfc4180')} />
          </Card>
        </View>
      </ScrollView>
      <BottomBar>
        <View style={{ flex: 1, gap: 4 }}>
          <Button icon="share" label={`Partager ${selected.size} fichier${selected.size > 1 ? 's' : ''}`} onPress={share}
            disabled={!selected.size || !data?.result} loading={busy} style={{ flex: 0 }} />
          <Button label="Retour à mes pièces" variant="ghost" onPress={() => router.dismissTo('/')} style={{ flex: 0, minHeight: 44 }} />
        </View>
      </BottomBar>
    </Screen>
  );
}

function Option(props: {
  first?: boolean; checked: boolean; kind: 'checkbox' | 'radio'; title: string; description: string; onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={props.kind}
      accessibilityState={{ checked: props.checked }}
      onPress={props.onPress}
      style={[st.option, !props.first && { borderTopWidth: 1, borderTopColor: colors.divider }]}>
      <View style={[props.kind === 'radio' ? st.radio : st.checkbox, props.checked && st.checked]}>
        {props.checked ? (props.kind === 'radio' ? <View style={st.radioDot} /> : <Icon name="check" size={14} color="#FFFFFF" />) : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 15, fontWeight: '600', color: colors.ink }}>{props.title}</Text>
        <Text style={{ fontSize: 13, color: colors.muted, marginTop: 2 }}>{props.description}</Text>
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  success: { flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14, backgroundColor: colors.okSoft, borderRadius: 14 },
  successDot: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.ok, alignItems: 'center', justifyContent: 'center' },
  distribution: {
    flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14, backgroundColor: colors.surface, borderWidth: 1,
    borderColor: colors.border, borderRadius: 14,
  },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: '#9AA3AF', alignItems: 'center', justifyContent: 'center' },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: '#9AA3AF', alignItems: 'center', justifyContent: 'center' },
  checked: { borderColor: colors.accent, backgroundColor: colors.accent },
  radioDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FFFFFF' },
});
