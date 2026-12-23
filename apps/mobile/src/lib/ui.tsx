import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import type { ReactNode } from 'react';

/** Composants de base : cibles tactiles de 48 px au moins, contrastes AA (REC-023). */
export const C = {
  primary: '#0B6E4F',
  text: '#1B1F23',
  muted: '#5B6470',
  border: '#D0D7DE',
  danger: '#B42318',
  warn: '#8A5A00',
  bg: '#F6F8FA',
};

export function Button({
  title,
  onPress,
  disabled,
  variant = 'primary',
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'secondary';
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        s.btn,
        variant === 'secondary' && s.btnSecondary,
        (pressed || disabled) && { opacity: 0.6 },
      ]}
    >
      <Text style={[s.btnText, variant === 'secondary' && { color: C.primary }]}>{title}</Text>
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={C.muted} style={s.input} {...props} />
    </View>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'error' | 'ok'; children: ReactNode }) {
  const color = kind === 'error' ? C.danger : kind === 'ok' ? C.primary : C.warn;
  return (
    <View accessibilityRole="alert" style={[s.notice, { borderColor: color }]}>
      <Text style={{ color }}>{children}</Text>
    </View>
  );
}

export const Loading = () => <ActivityIndicator style={{ margin: 24 }} color={C.primary} />;

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff', padding: 16 },
  h1: { fontSize: 22, fontWeight: '700', color: C.text, marginBottom: 8 },
  muted: { color: C.muted },
  label: { fontWeight: '600', color: C.text, marginBottom: 4 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 16,
    color: C.text,
  },
  btn: {
    minHeight: 48,
    borderRadius: 8,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    marginVertical: 6,
  },
  btnSecondary: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.primary },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  notice: { borderWidth: 1, borderRadius: 8, padding: 12, marginVertical: 8, backgroundColor: C.bg },
  card: { borderWidth: 1, borderColor: C.border, borderRadius: 12, padding: 12, marginBottom: 10 },
});
