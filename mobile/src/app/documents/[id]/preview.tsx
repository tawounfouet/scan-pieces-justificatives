import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useDocument, usePageUrl } from '@/api/hooks';
import { Button, IconButton, Loading } from '@/components/ui';
import { fieldsOf, flaggedPaths } from '@/format';
import { colors } from '@/theme';

const ZOOMS = [0.75, 1, 1.25, 1.5, 2];
const A4 = 1.414; // height / width of the page frame

export default function Preview() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useDocument(id);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [zones, setZones] = useState(true);
  const [aspect, setAspect] = useState(A4); // real page ratio, so zones line up with the image
  const { width } = useWindowDimensions();
  const url = usePageUrl(id, page);

  const r = data?.result;
  const flagged = r ? flaggedPaths(r) : new Set<string>();
  const boxes = r ? fieldsOf(r).filter((f) => f.bbox && f.bbox.page === page) : [];
  const pageWidth = Math.min(width - 48, 340) * zoom;
  const pageHeight = pageWidth * aspect;
  const pages = Array.from({ length: data?.page_count ?? 1 }, (_, i) => i + 1);

  return (
    <View style={{ flex: 1, backgroundColor: colors.dark }}>
      <SafeAreaView edges={['top']} style={st.top}>
        <IconButton icon="x" label="Fermer l'aperçu" dark filled onPress={() => router.back()} />
        <View style={{ alignItems: 'center', flex: 1 }}>
          <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '600' }}>Page {page} sur {pages.length}</Text>
          <Text style={{ color: '#B4BAC4', fontSize: 12, marginTop: 2 }} numberOfLines={1}>{data?.title}</Text>
        </View>
        <View style={{ width: 44 }} />
      </SafeAreaView>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, alignItems: 'center' }}>
        <ScrollView horizontal contentContainerStyle={{ paddingHorizontal: 12 }} showsHorizontalScrollIndicator={false}>
          <View style={[st.paper, { width: pageWidth, height: pageHeight }]}>
            {url.data ? (
              <Image
                source={{ uri: url.data.url }}
                style={StyleSheet.absoluteFill}
                contentFit="fill"
                onLoad={(e) => e.source.width && setAspect(e.source.height / e.source.width)}
              />
            ) : (
              <Loading />
            )}
            {zones
              ? boxes.map((f) => {
                  const b = f.bbox!;
                  const warn = flagged.has(f.path);
                  return (
                    <View
                      key={f.path}
                      accessibilityLabel={`${f.label} : ${f.display}`}
                      style={{
                        position: 'absolute',
                        left: b.x0 * pageWidth - 2,
                        top: b.y0 * pageHeight - 2,
                        width: (b.x1 - b.x0) * pageWidth + 4,
                        height: (b.y1 - b.y0) * pageHeight + 4,
                        borderWidth: warn ? 2 : 1.5,
                        borderColor: warn ? '#D97706' : '#16A34A',
                        backgroundColor: warn ? 'rgba(217,119,6,0.18)' : 'rgba(22,163,74,0.14)',
                        borderRadius: 2,
                      }}
                    />
                  );
                })
              : null}
          </View>
        </ScrollView>
      </ScrollView>

      <SafeAreaView edges={['bottom']} style={st.sheet}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {pages.map((n) => (
            <Pressable
              key={n}
              accessibilityRole="button"
              accessibilityLabel={`Afficher la page ${n}`}
              onPress={() => setPage(n)}
              style={[st.pageBtn, page === n ? { borderWidth: 2, borderColor: '#5B8CFF' } : { opacity: 0.75 }]}>
              <Text style={{ fontWeight: '600', color: '#1F1D1A' }}>{n}</Text>
            </Pressable>
          ))}
          <View style={{ flex: 1 }} />
          <View style={st.zoom}>
            <Pressable accessibilityRole="button" accessibilityLabel="Dézoomer" style={st.zoomBtn}
              onPress={() => setZoom(ZOOMS[Math.max(0, ZOOMS.indexOf(zoom) - 1)])}>
              <Text style={st.zoomTxt}>−</Text>
            </Pressable>
            <Text style={{ color: '#FFFFFF', fontWeight: '600', minWidth: 48, textAlign: 'center' }}>{Math.round(zoom * 100)} %</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Zoomer" style={st.zoomBtn}
              onPress={() => setZoom(ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(zoom) + 1)])}>
              <Text style={st.zoomTxt}>+</Text>
            </Pressable>
          </View>
        </View>
        <View style={st.toggle}>
          <Text style={{ flex: 1, color: '#FFFFFF', fontSize: 15, fontWeight: '500' }}>Zones extraites</Text>
          <View style={[st.legend, { backgroundColor: '#22C55E' }]} />
          <Text style={st.legendTxt}>sûr</Text>
          <View style={[st.legend, { backgroundColor: '#F59E0B' }]} />
          <Text style={st.legendTxt}>à vérifier</Text>
          <Switch accessibilityLabel="Afficher les zones extraites" value={zones} onValueChange={setZones}
            trackColor={{ true: colors.accent, false: colors.darkBorder }} />
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button label="Reprendre" icon="camera" variant="secondary" onPress={() => router.replace('/scan')}
            style={{ backgroundColor: 'transparent', borderColor: colors.darkBorder }} />
          <Button label="Voir les champs" onPress={() => router.back()} />
        </View>
      </SafeAreaView>
    </View>
  );
}

const st = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 8, gap: 8 },
  paper: { backgroundColor: '#F7F5F0', borderRadius: 3, overflow: 'hidden' },
  sheet: { backgroundColor: colors.darkSurface, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingTop: 16, gap: 14 },
  pageBtn: { width: 44, height: 58, borderRadius: 6, backgroundColor: colors.paper, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.darkBorder },
  zoom: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 12, padding: 2 },
  zoomBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  zoomTxt: { color: '#FFFFFF', fontSize: 20, fontWeight: '600' },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, paddingHorizontal: 14, borderRadius: 12, borderWidth: 1, borderColor: '#2C323C' },
  legend: { width: 10, height: 10, borderRadius: 2 },
  legendTxt: { color: '#B4BAC4', fontSize: 12, marginRight: 4 },
});
