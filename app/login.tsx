import { router } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../src/components/ui/Button';
import { TextField } from '../src/components/ui/TextField';
import { FormError } from '../src/features/auth/FormError';
import { signIn, type AuthResult } from '../src/features/auth/session';
import {
  AUTH_ERROR_MESSAGES,
  validateLogin,
  type FieldErrors,
} from '../src/features/auth/validation';
import { colors, pressedOpacity, space, typography } from '../src/theme';

// TEMPORARY: owner has not chosen the slogan (Figma shows "(Slogan)").
const SLOGAN = 'Bagikan olahragamu hari ini.';

const forgotPassword = () =>
  Alert.alert('Lupa kata sandi', 'Atur ulang kata sandi belum tersedia.');

export default function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors<'email' | 'password' | 'form'>>({});
  const [loading, setLoading] = useState(false);
  const emailRef = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);

  const edit = (field: 'email' | 'password', set: (value: string) => void) => (value: string) => {
    // Inputs are never disabled while waiting: on Android a disabled input hands focus to the next
    // button, which then stays highlighted. Typing is ignored instead.
    if (loading) return;
    set(value);
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined }));
  };

  const submit = async () => {
    if (loading) return;
    const invalid = validateLogin({ email, password });
    setErrors(invalid);
    if (invalid.email) return emailRef.current?.focus();
    if (invalid.password) return passwordRef.current?.focus();

    setLoading(true);
    let result: AuthResult;
    try {
      result = await signIn({ email: email.trim(), password });
    } catch {
      result = { error: 'network' };
    } finally {
      setLoading(false);
    }
    // On success the route guard in app/_layout.tsx moves to Beranda.
    if (result.error) setErrors({ form: AUTH_ERROR_MESSAGES[result.error] });
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Text accessibilityRole="header" style={styles.wordmark}>
            now
          </Text>
          <Text style={styles.slogan}>{SLOGAN}</Text>
          <View style={styles.fields}>
            <TextField
              ref={emailRef}
              label="Email"
              placeholder="nama@email.com"
              value={email}
              onChangeText={edit('email', setEmail)}
              error={errors.email}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="username"
              maxLength={254}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => passwordRef.current?.focus()}
            />
            <TextField
              ref={passwordRef}
              label="Kata sandi"
              placeholder="Minimal 8 karakter"
              value={password}
              onChangeText={edit('password', setPassword)}
              error={errors.password}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              textContentType="password"
              returnKeyType="done"
              // Keep focus here; blurring makes Android move it to another element.
              submitBehavior="submit"
              onSubmitEditing={() => void submit()}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={forgotPassword}
            // 44 high plus the slop meets Android's 48dp touch target.
            hitSlop={space.xs}
            style={({ pressed }) => [styles.forgot, pressed && styles.pressed]}
          >
            <Text style={styles.forgotText}>Lupa kata sandi?</Text>
          </Pressable>
          <FormError message={errors.form} />
          <View style={styles.submit}>
            <Button label="Masuk" onPress={() => void submit()} loading={loading} />
          </View>
          <View style={styles.filler} />
          <Text style={styles.prompt}>Belum punya akun?</Text>
          <Button label="Daftar" variant="secondary" onPress={() => router.navigate('/register')} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kebijakan privasi"
            onPress={() => router.push('/privacy')}
            style={({ pressed }) => [styles.privacyLink, pressed && styles.pressed]}
          >
            <Text style={styles.privacyText}>Kebijakan privasi</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: {
    flexGrow: 1,
    paddingTop: space.huge,
    paddingHorizontal: space.xl,
    paddingBottom: space.xxl,
  },
  wordmark: { ...typography.wordmark, color: colors.text },
  slogan: {
    ...typography.body,
    color: colors.textMuted,
    marginTop: space.md,
    marginBottom: space.huge,
  },
  fields: { gap: space.lg },
  forgot: { alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center' },
  forgotText: { ...typography.label, color: colors.textMuted },
  pressed: { opacity: pressedOpacity },
  submit: { marginTop: space.md },
  filler: { flexGrow: 1, marginTop: space.xxl },
  prompt: {
    ...typography.label,
    fontWeight: '400',
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: space.md,
  },
  privacyLink: {
    alignSelf: 'center',
    minHeight: 48,
    minWidth: 48,
    paddingHorizontal: space.md,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: space.sm,
  },
  privacyText: {
    ...typography.caption,
    color: colors.textMuted,
    textDecorationLine: 'underline',
  },
});
