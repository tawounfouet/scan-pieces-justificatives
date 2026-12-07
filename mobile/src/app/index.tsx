import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import type { DocumentSummary } from '@/api/client';
import { useDocuments, useFamilies, usePending } from '@/api/hooks';
import { useAuth } from '@/auth/AuthContext';
import { Button, Chip, Icon, Loading, Pill, Screen, StatusPill } from '@/components/ui';
import { flush, type PendingItem } from '@/offline/queue';
import { colors } from '@/theme';

type Row = { kind: 'doc'; doc: DocumentSummary } | { kind: 'pending'; item: PendingItem };

export default function Home() {
  const { session, signOut } = useAuth();
  const [filter, setFilter] = useState<string>('all');
  const [q, setQ] = useState('');
  const families = useFamilies();
  const params = filter === 'all' ? {} : filter === 'review' ? { status: 'needs_review' } : { family: filter };
  const docs = useDocuments({ ...params, q: q.trim() || undefined });
  const pending = usePending();

  const items = docs.data?.items ?? [];
  const toReview = items.filter((d) => d.status === 'needs_review').length;
  const rows: Row[] = [
    ...(filter === 'all' ? pending.map((item) => ({ kind: 'pending' as const, item })) : []),
    ...items.map((doc) => ({ kind: 'doc' as const, doc })),
  ];
  const chips = [
    { id: 'all', label: 'Toutes' },
    { id: 'review', label: toReview ? `À valider · ${toReview}` : 'À valider' },
    ...(families.data ?? []).filter((f) => f.id !== 'other' && f.accessible).map((f) => ({ id: f.id, label: f.label })),
  ];

  return (
    <Screen>
      <View style={st.header}>
        <View style={{ flex: 1 }}>
          <Text style={st.h1} accessibilityRole="header">Mes pièces</Text>
          <Text style={st.sub}>
            {docs.data ? `${docs.data.total} pièce${docs.data.total > 1 ? 's' : ''}` : 'Chargement…'}
            {pending.length ? ` · ${pending.length} en attente d'envoi` : ''}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Profil et déconnexion"
          onPress={() => Alert.alert(session?.name ?? 'Profil', undefined, [
            { text: 'Annuler', style: 'cancel' },
            { text: 'Se déconnecter', style: 'destructive', onPress: signOut },
          ])}
          style={st.avatar}>
          <Text style={{ fontWeight: '600', color: colors.ink }}>{(session?.name ?? '?').slice(0, 2).toUpperCase()}</Text>
        </Pressable>
      </View>

      <View style={st.search}>
        <Icon name="search" size={18} color={colors.muted} />
        <TextInput
          accessibilityLabel="Rechercher une pièce"
          placeholder="Tiers, n° de pièce, montant"
          placeholderTextColor={colors.muted}
          value={q}
          onChangeText={setQ}
          style={{ flex: 1, fontSize: 15, color: colors.ink }}
        />
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.chips} style={{ flexGrow: 0 }}>
        {chips.map((c) => (
          <Chip key={c.id} label={c.label} selected={filter === c.id} onPress={() => setFilter(c.id)} />
        ))}
      </ScrollView>

      <FlatList
        data={rows}
        keyExtractor={(r) => (r.kind === 'doc' ? r.doc.id : r.item.id)}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 120, gap: 8 }}
        refreshControl={<RefreshControl refreshing={docs.isRefetching} onRefresh={() => { flush(); docs.refetch(); }} />}
        ListEmptyComponent={
          docs.isLoading ? <Loading /> : docs.error ? (
            <Text style={st.empty}>{(docs.error as Error).message}</Text>
          ) : (
            <Text style={st.empty}>Aucune pièce. Scannez ou importez votre première pièce.</Text>
          )
        }
        renderItem={({ item: row }) => (row.kind === 'pending' ? <PendingRow item={row.item} /> : <DocRow doc={row.doc} />)}
      />

      <View style={st.actions}>
        <Button icon="maximize" label="Scanner" onPress={() => router.push('/scan')} style={{ flex: 3, minHeight: 56 }} />
        <Button icon="upload" label="Importer" variant="secondary" onPress={() => router.push('/import')} style={{ flex: 2, minHeight: 56 }} />
      </View>
    </Screen>
  );
}

function DocRow({ doc }: { doc: DocumentSummary }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/documents/${doc.id}`)}
      style={({ pressed }) => [st.row, pressed && { opacity: 0.7 }]}>
      <View style={st.rowIcon}>
        <Icon name="file-text" size={20} color={colors.accent} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {doc.restricted ? <Icon name="lock" size={14} color={colors.restricted} /> : null}
          <Text style={st.rowTitle} numberOfLines={1}>{doc.title}</Text>
        </View>
        <Text style={st.rowSub} numberOfLines={1}>{doc.subtitle}</Text>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 6 }}>
        {doc.amount ? <Text style={st.amount}>{doc.amount}</Text> : null}
        <StatusPill status={doc.status} />
      </View>
    </Pressable>
  );
}

function PendingRow({ item }: { item: PendingItem }) {
  return (
    <View style={st.row}>
      <View style={st.rowIcon}>
        <Icon name="upload-cloud" size={20} color={colors.neutral} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={st.rowTitle} numberOfLines={1}>{item.filename ?? `Scan de ${item.files.length} page${item.files.length > 1 ? 's' : ''}`}</Text>
        <Text style={st.rowSub} numberOfLines={1}>
          {item.state === 'error' ? item.error : item.state === 'sending' ? 'Envoi en cours…' : 'Sera envoyée dès que le réseau le permet'}
        </Text>
      </View>
      <Pill label={item.state === 'error' ? 'Erreur' : 'En attente'} tone={item.state === 'error' ? 'warn' : 'neutral'} />
    </View>
  );
}

const st = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12 },
  h1: { fontSize: 28, fontWeight: '700', color: colors.ink, letterSpacing: -0.5 },
  sub: { fontSize: 14, color: colors.muted, marginTop: 4 },
  avatar: {
    width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface,
    alignItems: 'center', justifyContent: 'center',
  },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, marginHorizontal: 20, marginBottom: 12, paddingHorizontal: 14,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 12,
  },
  chips: { gap: 8, paddingHorizontal: 20, paddingBottom: 12 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, paddingHorizontal: 14, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.border, borderRadius: 14,
  },
  rowIcon: { width: 40, height: 40, borderRadius: 10, backgroundColor: '#EEF2FB', alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: 15, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  rowSub: { fontSize: 13, color: colors.muted, marginTop: 2 },
  amount: { fontSize: 15, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
  empty: { textAlign: 'center', color: colors.muted, padding: 32, fontSize: 15 },
  actions: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: 10, padding: 20, paddingBottom: 28, backgroundColor: 'rgba(245,246,248,0.96)' },
});
