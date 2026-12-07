import Feather from '@expo/vector-icons/Feather';
import { router } from 'expo-router';
import type { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, radius, STATUS, type Tone, tones } from '@/theme';

export type IconName = ComponentProps<typeof Feather>['name'];

export function Icon({ name, size = 20, color = colors.ink }: { name: IconName; size?: number; color?: string }) {
  return <Feather name={name} size={size} color={color} />;
}

export function Screen({ children, dark, edges }: { children: ReactNode; dark?: boolean; edges?: ('top' | 'bottom')[] }) {
  return (
    <SafeAreaView edges={edges ?? ['top']} style={{ flex: 1, backgroundColor: dark ? colors.dark : colors.ground }}>
      {children}
    </SafeAreaView>
  );
}

export function TopBar(props: { title: string; subtitle?: string | null; back?: boolean; right?: ReactNode; dark?: boolean }) {
  const ink = props.dark ? '#FFFFFF' : colors.ink;
  return (
    <View style={s.topBar}>
      {props.back !== false && (
        <IconButton icon={props.dark ? 'x' : 'chevron-left'} label="Retour" onPress={() => router.back()} dark={props.dark} />
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.topTitle, { color: ink }]} numberOfLines={1} accessibilityRole="header">
          {props.title}
        </Text>
        {props.subtitle ? (
          <Text style={[s.topSubtitle, props.dark && { color: '#B4BAC4' }]} numberOfLines={1}>
            {props.subtitle}
          </Text>
        ) : null}
      </View>
      {props.right}
    </View>
  );
}

export function IconButton(props: { icon: IconName; label: string; onPress: () => void; dark?: boolean; filled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hitSlop={6}
      style={({ pressed }) => [
        s.iconButton,
        props.filled && { backgroundColor: props.dark ? 'rgba(255,255,255,0.12)' : colors.surface, borderColor: colors.borderStrong, borderWidth: props.dark ? 0 : 1 },
        pressed && { opacity: 0.6 },
      ]}>
      <Icon name={props.icon} size={22} color={props.dark ? '#FFFFFF' : colors.ink} />
    </Pressable>
  );
}

export function Pill({ label, tone }: { label: string; tone: Tone }) {
  return (
    <View style={[s.pill, { backgroundColor: tones[tone].bg }]}>
      <Text style={[s.pillText, { color: tones[tone].fg }]}>{label}</Text>
    </View>
  );
}

export function StatusPill({ status }: { status: string }) {
  const st = STATUS[status] ?? { label: status, tone: 'neutral' as Tone };
  return <Pill label={st.label} tone={st.tone} />;
}

type ButtonProps = {
  label: string;
  onPress: () => void;
  icon?: IconName;
  variant?: 'primary' | 'secondary' | 'ghost' | 'dark';
  disabled?: boolean;
  loading?: boolean;
  style?: ViewStyle;
};

export function Button({ label, onPress, icon, variant = 'primary', disabled, loading, style }: ButtonProps) {
  const v = {
    primary: { bg: colors.accent, fg: '#FFFFFF', border: colors.accent },
    secondary: { bg: colors.surface, fg: colors.ink, border: colors.borderStrong },
    ghost: { bg: 'transparent', fg: colors.accent, border: 'transparent' },
    dark: { bg: colors.ink, fg: '#FFFFFF', border: colors.ink },
  }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled || !!loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        { backgroundColor: v.bg, borderColor: v.border, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
        style,
      ]}>
      {loading ? <ActivityIndicator color={v.fg} /> : icon ? <Icon name={icon} size={20} color={v.fg} /> : null}
      <Text style={[s.buttonText, { color: v.fg }]}>{label}</Text>
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function SectionLabel({ children, extra }: { children: string; extra?: string | null }) {
  return (
    <Text style={s.section}>
      <Text style={{ textTransform: 'uppercase', letterSpacing: 0.5 }}>{children}</Text>
      {extra ? <Text style={{ fontWeight: '400', textTransform: 'none' }}>{extra}</Text> : null}
    </Text>
  );
}

export function Banner({ tone, icon, title, text }: { tone: Tone; icon: IconName; title?: string; text: string }) {
  const t = tones[tone];
  return (
    <View style={[s.banner, { backgroundColor: t.bg }]}>
      <Icon name={icon} size={18} color={t.fg} />
      <Text style={[s.bannerText, { color: tone === 'warn' ? colors.warnInk : t.fg }]}>
        {title ? <Text style={{ fontWeight: '700' }}>{title} </Text> : null}
        {text}
      </Text>
    </View>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[s.chip, selected ? { backgroundColor: colors.ink, borderColor: colors.ink } : null]}>
      <Text style={[s.chipText, selected && { color: '#FFFFFF' }]}>{label}</Text>
    </Pressable>
  );
}

export function Loading({ label }: { label?: string }) {
  return (
    <View style={{ padding: 32, alignItems: 'center', gap: 12 }}>
      <ActivityIndicator color={colors.accent} />
      {label ? <Text style={{ color: colors.muted, fontSize: 14 }}>{label}</Text> : null}
    </View>
  );
}

export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView edges={['bottom']} style={s.bottomBar}>
      <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 }}>{children}</View>
    </SafeAreaView>
  );
}

export const s = StyleSheet.create({
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8 },
  topTitle: { fontSize: 18, fontWeight: '700' },
  topSubtitle: { fontSize: 13, color: colors.muted, marginTop: 2 },
  iconButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, alignSelf: 'flex-start' },
  pillText: { fontSize: 12, fontWeight: '600' },
  button: {
    flex: 1, minHeight: 52, borderRadius: radius.lg, borderWidth: 1, flexDirection: 'row', gap: 8,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12,
  },
  buttonText: { fontSize: 15, fontWeight: '600' },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, overflow: 'hidden' },
  section: { fontSize: 13, fontWeight: '600', color: colors.muted, marginBottom: 8 },
  banner: { flexDirection: 'row', gap: 10, padding: 12, borderRadius: radius.md, alignItems: 'flex-start' },
  bannerText: { flex: 1, fontSize: 14, lineHeight: 20 },
  chip: {
    height: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: colors.borderStrong,
    backgroundColor: colors.surface, justifyContent: 'center',
  },
  chipText: { fontSize: 14, fontWeight: '500', color: colors.ink },
  bottomBar: { backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
});
