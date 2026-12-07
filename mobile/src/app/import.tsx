import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useDocument } from '@/api/hooks';
import { Banner, BottomBar, Button, Card, Icon, Loading, Pill, Screen, SectionLabel, TopBar } from '@/components/ui';
import { enqueue, listPending, sendOne } from '@/offline/queue';
import { colors } from '@/theme';

type Picked = { uri: string; name: string; mimeType: string; size?: number };
type Sent = { name: string; documentId: string | null; error?: string };

export default function Import() {
  const [picked, setPicked] = useState<Picked[]>([]);
  const [sent, setSent] = useState<Sent[] | null>(null);
  const [busy, setBusy] = useState(false);

  async function pick() {
    const res = await DocumentPicker.getDocumentAsync({
      type: ['application/pdf', 'image/jpeg', 'image/png'],
      multiple: true,
      copyToCacheDirectory: true,
    });
    if (res.canceled) return;
    setPicked((p) => [
      ...p,
      ...res.assets.map((a) => ({ uri: a.uri, name: a.name, mimeType: a.mimeType ?? 'application/pdf', size: a.size ?? undefined })),
    ]);
  }

  async function send() {
    setBusy(true);
    const out: Sent[] = [];
    for (const file of picked) {
      const isPdf = file.mimeType === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      const localId = await enqueue({
        uris: [file.uri],
        familyHint: 'auto',
        channel: 'file_import',
        contentType: isPdf ? 'application/pdf' : 'image/jpeg',
        filename: file.name,
      });
      const item = (await listPending()).find((p) => p.id === localId)!;
      try {
        out.push({ name: file.name, documentId: await sendOne(item) });
      } catch (e) {
        out.push({ name: file.name, documentId: null, error: e instanceof Error ? e.message : String(e) });
      }
    }
    setSent(out);
    setPicked([]);
    setBusy(false);
  }

  return (
    <Screen>
      <TopBar title="Importer des fichiers" subtitle="PDF, images · chaque pièce n'entre qu'une fois" />
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 8, gap: 16 }}>
        {sent === null ? (
          <>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <SourceButton icon="folder" label="Fichiers du téléphone" onPress={pick} />
              <SourceButton icon="mail" label="Pièce jointe d'un e-mail" onPress={pick} />
            </View>
            <Text style={{ fontSize: 13, color: colors.muted }}>
              Depuis un e-mail : enregistrez la pièce jointe dans Fichiers, ou partagez-la vers cette app.
            </Text>
            {picked.length ? (
              <View>
                <SectionLabel>{`${picked.length} fichier${picked.length > 1 ? 's' : ''} sélectionné${picked.length > 1 ? 's' : ''}`}</SectionLabel>
                <Card>
                  {picked.map((f, i) => (
                    <View key={f.uri} style={[st.fileRow, i > 0 && st.divider]}>
                      <Icon name={f.mimeType === 'application/pdf' ? 'file-text' : 'image'} color={colors.accent} />
                      <Text style={{ flex: 1, fontSize: 15, color: colors.ink }} numberOfLines={1}>{f.name}</Text>
                      <Pressable accessibilityRole="button" accessibilityLabel={`Retirer ${f.name}`} hitSlop={10}
                        onPress={() => setPicked((p) => p.filter((x) => x.uri !== f.uri))}>
                        <Icon name="x" size={18} color={colors.muted} />
                      </Pressable>
                    </View>
                  ))}
                </Card>
              </View>
            ) : null}
          </>
        ) : (
          <View>
            <SectionLabel>{`${sent.length} fichier${sent.length > 1 ? 's' : ''} analysé${sent.length > 1 ? 's' : ''}`}</SectionLabel>
            <View style={{ gap: 8 }}>
              {sent.map((s) => (s.documentId ? <ImportResult key={s.documentId} id={s.documentId} name={s.name} /> : (
                <Card key={s.name} style={{ padding: 14 }}>
                  <Text style={st.fileName} numberOfLines={1}>{s.name}</Text>
                  <Text style={st.note}>Envoi reporté : {s.error}. La pièce reste dans la file et partira automatiquement.</Text>
                </Card>
              )))}
            </View>
          </View>
        )}
        <Banner
          tone="info"
          icon="info"
          text="Les bulletins produits par le logiciel de paie arrivent automatiquement en lot : inutile de les importer ici."
        />
      </ScrollView>
      <BottomBar>
        {sent === null ? (
          <Button
            label={picked.length ? `Envoyer ${picked.length} fichier${picked.length > 1 ? 's' : ''}` : 'Choisir des fichiers'}
            onPress={picked.length ? send : pick}
            loading={busy}
          />
        ) : (
          <Button label="Retour à mes pièces" onPress={() => router.back()} />
        )}
      </BottomBar>
    </Screen>
  );
}

function SourceButton({ icon, label, onPress }: { icon: 'folder' | 'mail'; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [st.source, pressed && { opacity: 0.7 }]}>
      <Icon name={icon} size={22} color={colors.accent} />
      <Text style={{ fontSize: 15, fontWeight: '600', color: colors.ink }}>{label}</Text>
    </Pressable>
  );
}

function ImportResult({ id, name }: { id: string; name: string }) {
  const { data } = useDocument(id);
  if (!data || data.status === 'uploaded' || data.status === 'processing') {
    return (
      <Card style={{ padding: 14 }}>
        <Text style={st.fileName} numberOfLines={1}>{name}</Text>
        <Loading label="Analyse en cours…" />
      </Card>
    );
  }
  const r = data.result;
  const duplicate = data.status === 'duplicate';
  const structured = r?.source.structured;
  return (
    <Card style={{ padding: 14, ...(duplicate ? { backgroundColor: colors.warnRow, borderColor: '#F3D9B5' } : {}) }}>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={st.fileName} numberOfLines={1}>{name}</Text>
          <Text style={{ fontSize: 13, color: colors.muted, marginTop: 2 }}>
            {data.page_count} page{data.page_count > 1 ? 's' : ''} · {data.family_label ?? 'Famille inconnue'}
          </Text>
        </View>
        {duplicate ? <Pill label="Doublon" tone="warn" /> : structured ? <Pill label="Factur-X" tone="ok" /> :
          data.restricted ? <Pill label="Restreint" tone="restricted" /> : <Pill label={data.family_label ?? '—'} tone="info" />}
      </View>
      <Text style={[st.note, duplicate && { color: colors.warnInk }]}>
        {duplicate
          ? 'Déjà importée (même empreinte) : elle ne sera pas ajoutée une seconde fois.'
          : structured
            ? 'Données structurées trouvées dans le PDF : lues directement, sans OCR.'
            : `Famille détectée : ${data.family_label}. Vérifiez les champs avant de valider.`}
      </Text>
      <Pressable accessibilityRole="link" onPress={() => router.push(`/documents/${duplicate && data.duplicate_of ? data.duplicate_of : id}`)}>
        <Text style={st.link}>{duplicate ? 'Voir la pièce existante' : 'Ouvrir la pièce'}</Text>
      </Pressable>
    </Card>
  );
}

const st = StyleSheet.create({
  source: {
    flex: 1, gap: 8, padding: 14, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderStrong,
  },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
  divider: { borderTopWidth: 1, borderTopColor: colors.divider },
  fileName: { fontSize: 15, fontWeight: '600', color: colors.ink },
  note: { fontSize: 13, lineHeight: 19, color: colors.inkSoft, marginTop: 8 },
  link: { fontSize: 13, fontWeight: '600', color: colors.accent, paddingVertical: 8 },
});
