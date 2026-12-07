import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useCorrect, useDocument, useMe, usePageUrl, useReprocess, useValidate } from '@/api/hooks';
import { Banner, BottomBar, Button, Card, Icon, IconButton, Loading, Pill, Screen, StatusPill, TopBar } from '@/components/ui';
import { type FieldView, fieldsOf, flaggedPaths } from '@/format';
import { colors } from '@/theme';

export default function Detail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const doc = useDocument(id);
  const me = useMe();
  const page = usePageUrl(id, 1, !!doc.data && doc.data.status !== 'uploaded');
  const correct = useCorrect(id);
  const validate = useValidate(id);
  const reprocess = useReprocess(id);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);

  if (!doc.data) {
    return (
      <Screen>
        <TopBar title="Pièce" />
        {doc.error ? <Text style={st.error}>{(doc.error as Error).message}</Text> : <Loading />}
      </Screen>
    );
  }
  const d = doc.data;
  const r = d.result;
  const processing = d.status === 'uploaded' || d.status === 'processing';
  const fields = r ? fieldsOf(r) : [];
  const flagged = r ? flaggedPaths(r) : new Set<string>();
  const issues = r?.checks.filter((c) => c.status !== 'pass') ?? [];
  const dirty = Object.keys(edits).length > 0;

  async function save() {
    try {
      await correct.mutateAsync(edits);
      setEdits({});
      setEditing(null);
    } catch (e) {
      Alert.alert('Correction refusée', e instanceof Error ? e.message : String(e));
    }
  }

  async function onValidate() {
    try {
      if (dirty) await correct.mutateAsync(edits);
      setEdits({});
      await validate.mutateAsync();
      router.push(`/documents/${id}/export`);
    } catch (e) {
      Alert.alert('Validation impossible', e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <Screen>
      <TopBar
        title={d.title}
        subtitle={d.subtitle}
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <StatusPill status={d.status} />
            <IconButton icon="share-2" label="Parcours de la pièce" onPress={() => router.push(`/documents/${id}/journey`)} />
          </View>
        }
      />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 12 }} keyboardShouldPersistTaps="handled">
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Agrandir la pièce"
              disabled={processing}
              onPress={() => router.push(`/documents/${id}/preview`)}
              style={st.thumb}>
              {page.data ? <Image source={{ uri: page.data.url }} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition="top" /> : null}
              <View style={st.thumbBadge}>
                <Icon name="maximize-2" size={14} color="#FFFFFF" />
                <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '600' }}>
                  Agrandir · {d.page_count} page{d.page_count > 1 ? 's' : ''}
                </Text>
              </View>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={() => router.push('/scan')} style={st.retake}>
              <Icon name="camera" color={colors.accent} />
              <Text style={{ fontSize: 13, fontWeight: '500', color: colors.accent, textAlign: 'center' }}>Reprendre la photo</Text>
            </Pressable>
          </View>

          {processing ? <Loading label="Extraction en cours…" /> : null}
          {d.status === 'failed' ? (
            <View style={{ gap: 8 }}>
              <Banner tone="warn" icon="alert-triangle" title="Échec du traitement." text={d.error ?? 'Erreur inconnue'} />
              {me.data?.roles.includes('Tech') ? (
                <Button label="Relancer le traitement" variant="secondary" onPress={() => reprocess.mutate()} style={{ flex: 0 }} />
              ) : null}
            </View>
          ) : null}
          {d.status === 'duplicate' ? (
            <Pressable onPress={() => d.duplicate_of && router.replace(`/documents/${d.duplicate_of}`)}>
              <Banner tone="warn" icon="copy" title="Doublon." text="Cette pièce a déjà été reçue. Touchez pour ouvrir l'originale." />
            </Pressable>
          ) : null}
          {issues.length && d.status !== 'ready' ? (
            <Banner
              tone="warn"
              icon="alert-triangle"
              title={`${issues.length} point${issues.length > 1 ? 's' : ''} à vérifier :`}
              text={issues.map((c) => c.detail ?? c.rule).join(' ; ')}
            />
          ) : null}
          {r && !r.source.structured && d.status !== 'ready' && d.family && !['purchase', 'expense', 'bank'].includes(d.family) ? (
            <Banner tone="info" icon="info" text="Famille en mode simulé : relisez chaque valeur avant de valider." />
          ) : null}

          {fields.length ? (
            <Card>
              {fields.map((f, i) => (
                <FieldRow
                  key={f.path}
                  field={f}
                  first={i === 0}
                  flagged={flagged.has(f.path)}
                  editing={editing === f.path || (flagged.has(f.path) && d.status === 'needs_review')}
                  editable={d.status === 'needs_review' || d.status === 'ready'}
                  draft={edits[f.path]}
                  onEdit={() => setEditing(f.path)}
                  onChange={(v) => setEdits((e) => ({ ...e, [f.path]: v }))}
                />
              ))}
            </Card>
          ) : null}
          {dirty ? <Button label="Enregistrer les corrections" variant="secondary" onPress={save} loading={correct.isPending} style={{ flex: 0 }} /> : null}
        </ScrollView>
      </KeyboardAvoidingView>
      {r ? (
        <BottomBar>
          <Button label="Voir les données" variant="secondary" onPress={() => router.push(`/documents/${id}/data`)} />
          {d.status === 'ready' ? (
            <Button label="Exporter" onPress={() => router.push(`/documents/${id}/export`)} />
          ) : d.status === 'needs_review' ? (
            <Button label="Valider" onPress={onValidate} loading={validate.isPending || correct.isPending} />
          ) : null}
        </BottomBar>
      ) : null}
    </Screen>
  );
}

function toIso(kind: FieldView['kind'], text: string): string {
  if (kind === 'date') {
    const m = text.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : text.trim();
  }
  if (kind === 'amount') return text.replace(/[\s €]/g, '').replace(',', '.');
  return text;
}

function fromIso(f: FieldView): string {
  if (!f.value) return '';
  if (f.kind === 'date') return f.display;
  if (f.kind === 'amount') return f.value.replace('.', ',');
  return f.value;
}

function FieldRow(props: {
  field: FieldView; first: boolean; flagged: boolean; editing: boolean; editable: boolean; draft?: string;
  onEdit: () => void; onChange: (v: string) => void;
}) {
  const { field: f } = props;
  const [text, setText] = useState(fromIso(f));
  const conf = f.source === 'user' ? 'Corrigé' : f.confidence !== null ? `${Math.round(f.confidence * 100)} %` : null;
  return (
    <Pressable
      disabled={!props.editable || props.editing}
      onPress={props.onEdit}
      accessibilityHint={props.editable ? 'Touchez pour corriger' : undefined}
      style={[st.row, !props.first && st.divider, props.flagged && { backgroundColor: colors.warnRow }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={st.label}>{f.label}</Text>
        {props.editing && props.editable ? (
          <TextInput
            accessibilityLabel={f.label}
            value={text}
            placeholder={f.kind === 'date' ? 'JJ/MM/AAAA' : f.kind === 'amount' ? '0,00' : ''}
            keyboardType={f.kind === 'amount' ? 'decimal-pad' : f.kind === 'date' ? 'numbers-and-punctuation' : 'default'}
            onChangeText={(v) => {
              setText(v);
              props.onChange(toIso(f.kind, v));
            }}
            style={[st.input, props.flagged && { borderColor: colors.warnLine }]}
          />
        ) : (
          <Text style={st.value} selectable>{props.draft !== undefined ? props.draft : f.display}</Text>
        )}
      </View>
      {props.flagged && f.source !== 'user' ? <Pill label="À vérifier" tone="warn" /> : conf ? <Pill label={conf} tone="ok" /> : null}
    </Pressable>
  );
}

const st = StyleSheet.create({
  error: { padding: 20, color: colors.warn },
  thumb: { flex: 1, height: 96, borderRadius: 12, backgroundColor: colors.paper, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  thumbBadge: {
    position: 'absolute', left: 10, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10,
    paddingVertical: 5, borderRadius: 999, backgroundColor: 'rgba(17,24,39,0.82)',
  },
  retake: {
    width: 92, height: 96, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    alignItems: 'center', justifyContent: 'center', gap: 6, padding: 6,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 14, minHeight: 48 },
  divider: { borderTopWidth: 1, borderTopColor: colors.divider },
  label: { fontSize: 12, color: colors.muted },
  value: { fontSize: 15, fontWeight: '600', color: colors.ink, marginTop: 1, fontVariant: ['tabular-nums'] },
  input: {
    marginTop: 4, height: 40, paddingHorizontal: 10, borderWidth: 2, borderColor: colors.accent, borderRadius: 8,
    fontSize: 15, fontWeight: '600', color: colors.ink, backgroundColor: colors.surface,
  },
});
