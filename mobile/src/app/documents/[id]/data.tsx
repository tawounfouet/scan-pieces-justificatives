import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { api } from '@/api/client';
import { useDocument } from '@/api/hooks';
import { Banner, BottomBar, Button, Card, Loading, Screen, TopBar } from '@/components/ui';
import { amount, day } from '@/format';
import { colors } from '@/theme';

type Tab = 'table' | 'json' | 'lines';
const TABS: { id: Tab; label: string }[] = [
  { id: 'table', label: 'Tableau' },
  { id: 'json', label: 'JSON' },
  { id: 'lines', label: 'Lignes' },
];

function parseCsv(text: string): string[][] {
  // Server CSV (French dialect): ";" separator, quoted fields, BOM.
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ';') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

export default function Data() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useDocument(id);
  const [tab, setTab] = useState<Tab>('table');
  const csv = useQuery({ queryKey: ['csv', id, data?.version], queryFn: () => api.exportCsv(id, 'documents', 'fr'), enabled: !!data?.result });
  const r = data?.result;

  const table = csv.data ? parseCsv(csv.data) : [];
  const header = table[0] ?? [];
  const values = table[1] ?? [];

  return (
    <Screen>
      <TopBar title="Données extraites" subtitle={data ? `${data.title}${r?.document_number.value ? ` · ${r.document_number.value}` : ''}` : null} />
      <View style={st.tabs} accessibilityRole="tablist">
        {TABS.map((t) => (
          <Pressable key={t.id} accessibilityRole="tab" accessibilityState={{ selected: tab === t.id }}
            onPress={() => setTab(t.id)} style={[st.tab, tab === t.id && st.tabOn]}>
            <Text style={[st.tabTxt, tab === t.id && { color: colors.ink }]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}>
        {!r ? <Loading /> : null}
        {r && tab === 'table' ? (
          <>
            <Text style={st.caption}>documents.csv · 1 ligne, {header.length} colonnes</Text>
            {csv.isLoading ? <Loading /> : (
              <Card>
                <View style={[st.tr, { backgroundColor: '#F0F2F5' }]}>
                  <Text style={[st.th, { flex: 1 }]}>Colonne</Text>
                  <Text style={[st.th, { textAlign: 'right' }]}>Valeur</Text>
                </View>
                {header.map((h, i) => (
                  <View key={h} style={[st.tr, st.border]}>
                    <Text style={st.key}>{h}</Text>
                    <Text style={st.val} selectable>{values[i] || '—'}</Text>
                  </View>
                ))}
              </Card>
            )}
          </>
        ) : null}
        {r && tab === 'json' ? (
          <>
            <Text style={st.caption}>export.json · schéma {r.schema_version}</Text>
            <ScrollView horizontal style={st.code}>
              <Text style={st.codeTxt} selectable>{JSON.stringify(r, null, 2)}</Text>
            </ScrollView>
          </>
        ) : null}
        {r && tab === 'lines' ? <Lines result={r} /> : null}
      </ScrollView>
      <BottomBar>
        <Button icon="download" label="Exporter JSON / CSV" onPress={() => router.push(`/documents/${id}/export`)} />
      </BottomBar>
    </Screen>
  );
}

function Lines({ result: r }: { result: NonNullable<ReturnType<typeof useDocument>['data']>['result'] & object }) {
  const p = r.payload;
  if (p.kind === 'invoice') {
    return (
      <>
        <Text style={st.caption}>lines.csv · {p.lines?.length ?? 0} ligne{(p.lines?.length ?? 0) > 1 ? 's' : ''} de facture</Text>
        <View style={{ gap: 8 }}>
          {(p.lines ?? []).map((l, i) => (
            <Card key={i} style={{ padding: 14 }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: colors.ink }}>{l.description ?? `Ligne ${i + 1}`}</Text>
              <View style={{ flexDirection: 'row', marginTop: 12 }}>
                <Metric label="Quantité" value={l.quantity ? String(l.quantity).replace('.', ',') : '—'} />
                <Metric label="Prix unitaire" value={amount(l.unit_price)} />
                <Metric label="Total HT" value={amount(l.net)} />
              </View>
            </Card>
          ))}
        </View>
        {r.checks.some((c) => c.rule === 'lines_sum_to_net' && c.status === 'pass') ? (
          <View style={{ marginTop: 12 }}><Banner tone="ok" icon="check" text="Somme des lignes = total HT" /></View>
        ) : null}
      </>
    );
  }
  if (p.kind === 'statement') {
    return (
      <>
        <Text style={st.caption}>lines.csv · {p.operations?.length ?? 0} opérations</Text>
        <Card>
          {(p.operations ?? []).map((o, i) => (
            <View key={i} style={[st.tr, i > 0 && st.border]}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, color: colors.ink }} numberOfLines={1}>{o.label}</Text>
                <Text style={{ fontSize: 12, color: colors.muted }}>{day(o.date)}</Text>
              </View>
              <Text style={[st.val, { color: Number(o.amount) < 0 ? colors.warn : colors.ok }]}>{amount(o.amount)}</Text>
            </View>
          ))}
        </Card>
      </>
    );
  }
  return <Text style={st.caption}>Pas de lignes détaillées pour ce type de pièce.</Text>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={{ fontSize: 12, color: colors.muted }}>{label}</Text>
      <Text style={{ fontSize: 15, fontWeight: '600', color: colors.ink, marginTop: 2 }}>{value}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  tabs: { flexDirection: 'row', gap: 4, padding: 4, marginHorizontal: 20, marginBottom: 12, backgroundColor: '#E6E9EE', borderRadius: 12 },
  tab: { flex: 1, height: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  tabOn: { backgroundColor: colors.surface, shadowColor: '#111827', shadowOpacity: 0.12, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  tabTxt: { fontSize: 14, fontWeight: '600', color: '#4B5563' },
  caption: { fontSize: 13, color: colors.muted, marginBottom: 8 },
  tr: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, paddingHorizontal: 14, gap: 12 },
  border: { borderTopWidth: 1, borderTopColor: colors.divider },
  th: { fontSize: 12, fontWeight: '600', color: '#4B5563' },
  key: { flex: 1, fontSize: 12, color: '#4B5563', fontFamily: 'Courier' },
  val: { fontSize: 14, fontWeight: '500', color: colors.ink, textAlign: 'right', fontVariant: ['tabular-nums'], flexShrink: 1 },
  code: { backgroundColor: colors.ink, borderRadius: 14, padding: 16 },
  codeTxt: { color: '#E5E7EB', fontFamily: 'Courier', fontSize: 12, lineHeight: 19 },
});
