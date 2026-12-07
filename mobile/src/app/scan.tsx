import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import DocumentScanner, { ResponseType, ScanDocumentResponseStatus } from 'react-native-document-scanner-plugin';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useFamilies } from '@/api/hooks';
import { FamilyPicker, familyHint } from '@/components/FamilyPicker';
import { Button, Icon, IconButton, SectionLabel } from '@/components/ui';
import { enqueue, flush } from '@/offline/queue';
import { colors } from '@/theme';

export default function Scan() {
  const [pages, setPages] = useState<string[]>([]);
  const [family, setFamily] = useState('auto');
  const [preview, setPreview] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const families = useFamilies();
  const allowed = families.data ? new Set(families.data.filter((f) => f.accessible).map((f) => f.id)) : undefined;

  async function capture() {
    try {
      // Native scanner: VisionKit on iOS, ML Kit on Android (edge detection, perspective correction).
      const res = await DocumentScanner.scanDocument({ croppedImageQuality: 85, responseType: ResponseType.ImageFilePath });
      if (res.status === ScanDocumentResponseStatus.Success && res.scannedImages?.length) {
        setPages((p) => [...p, ...res.scannedImages!]);
      } else if (pages.length === 0) {
        router.back();
      }
    } catch (e) {
      Alert.alert('Scanner indisponible', e instanceof Error ? e.message : String(e));
      if (pages.length === 0) router.back();
    }
  }

  useEffect(() => {
    // Open the native scanner as soon as the screen is shown.
    const timer = setTimeout(capture, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function send() {
    setSaving(true);
    try {
      await enqueue({ uris: pages, familyHint: family, channel: 'mobile_scan', contentType: 'image/jpeg' });
      flush();
      router.back();
    } catch (e) {
      Alert.alert("Impossible d'enregistrer la pièce", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.dark }}>
      <SafeAreaView edges={['top']} style={st.top}>
        <IconButton icon="x" label="Annuler" dark filled onPress={() => router.back()} />
        <Text style={st.topTitle}>{pages.length ? `${pages.length} page${pages.length > 1 ? 's' : ''}` : 'Scan'}</Text>
        <View style={{ width: 44 }} />
      </SafeAreaView>

      <View style={st.viewer}>
        {pages.length ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Agrandir la dernière page" onPress={() => setPreview(pages.length - 1)}>
            <Image source={{ uri: pages[pages.length - 1] }} style={st.lastPage} contentFit="contain" />
          </Pressable>
        ) : (
          <Text style={{ color: '#B4BAC4' }}>Ouverture du scanner…</Text>
        )}
        {pages.length ? (
          <View style={st.hint}>
            <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '500' }}>Bords détectés et redressés</Text>
          </View>
        ) : null}
      </View>

      <SafeAreaView edges={['bottom']} style={st.sheet}>
        <ScrollView contentContainerStyle={{ gap: 12, padding: 20, paddingTop: 16 }}>
          <View>
            <SectionLabel extra=" · touchez pour prévisualiser">Pages</SectionLabel>
            <ScrollView horizontal contentContainerStyle={{ gap: 10 }} showsHorizontalScrollIndicator={false}>
              {pages.map((uri, i) => (
                <Pressable key={uri} accessibilityRole="button" accessibilityLabel={`Prévisualiser la page ${i + 1}`} onPress={() => setPreview(i)}>
                  <Image source={{ uri }} style={st.thumb} contentFit="cover" />
                  <Text style={st.thumbNo}>{i + 1}</Text>
                </Pressable>
              ))}
              <Pressable accessibilityRole="button" accessibilityLabel="Ajouter une page" onPress={capture} style={st.addPage}>
                <Icon name="plus" size={22} color={colors.neutral} />
              </Pressable>
            </ScrollView>
          </View>
          <View>
            <SectionLabel extra={familyHint(family)}>Famille de pièce</SectionLabel>
            <FamilyPicker value={family} onChange={setFamily} allowed={allowed} />
          </View>
          <Button
            label={pages.length ? `Envoyer ${pages.length} page${pages.length > 1 ? 's' : ''}` : 'Envoyer'}
            disabled={!pages.length}
            loading={saving}
            onPress={send}
            style={{ flex: 0, minHeight: 56 }}
          />
        </ScrollView>
      </SafeAreaView>

      <Modal visible={preview !== null} animationType="fade" onRequestClose={() => setPreview(null)}>
        <View style={{ flex: 1, backgroundColor: colors.dark }}>
          <SafeAreaView edges={['top']} style={st.top}>
            <IconButton icon="x" label="Fermer l'aperçu" dark filled onPress={() => setPreview(null)} />
            <Text style={st.topTitle}>Page {(preview ?? 0) + 1} sur {pages.length}</Text>
            <IconButton
              icon="trash-2"
              label="Supprimer cette page"
              dark
              filled
              onPress={() => {
                setPages((p) => p.filter((_, i) => i !== preview));
                setPreview(null);
              }}
            />
          </SafeAreaView>
          <ScrollView maximumZoomScale={4} minimumZoomScale={1} contentContainerStyle={{ flexGrow: 1 }} centerContent>
            {preview !== null && pages[preview] ? (
              <Image source={{ uri: pages[preview] }} style={{ flex: 1, minHeight: 500 }} contentFit="contain" />
            ) : null}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const st = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 8 },
  topTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  viewer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  lastPage: { width: 220, height: 290, borderRadius: 4 },
  hint: { position: 'absolute', bottom: 8, backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '62%' },
  thumb: { width: 50, height: 64, borderRadius: 8, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.paper },
  thumbNo: { position: 'absolute', bottom: 3, alignSelf: 'center', fontSize: 12, fontWeight: '700', color: colors.ink, backgroundColor: 'rgba(255,255,255,0.8)', paddingHorizontal: 4, borderRadius: 4 },
  addPage: { width: 50, height: 64, borderRadius: 8, borderWidth: 1, borderStyle: 'dashed', borderColor: '#9AA3AF', alignItems: 'center', justifyContent: 'center' },
});
