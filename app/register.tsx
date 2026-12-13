import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import {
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
import { signUp, type AuthResult } from '../src/features/auth/session';
import {
  AUTH_ERROR_MESSAGES,
  validateRegister,
  type FieldErrors,
} from '../src/features/auth/validation';
import { colors, pressedOpacity, space, typography } from '../src/theme';

// A direct deep link has no history to go back to.
const back = () => (router.canGoBack() ? router.back() : router.replace('/login'));

type Field = 'name' | 'username' | 'email' | 'password';

export default function RegisterScreen() {
  const [values, setValues] = useState({ name: '', username: '', email: '', password: '' });
  const [errors, setErrors] = useState<FieldErrors<Field | 'form'>>({});
  const [loading, setLoading] = useState(false);
  const nameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const usernameRef = useRef<ComponentRef<typeof TextInput>>(null);
  const emailRef = useRef<ComponentRef<typeof TextInput>>(null);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);

  const edit = (field: Field) => (value: string) => {
    // Inputs are never disabled while waiting: on Android a disabled input hands focus to the next
    // button, which then stays highlighted. Typing is ignored instead.
    if (loading) return;
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined }));
  };

  const submit = async () => {
    if (loading) return;
    const invalid = validateRegister(values);
    setErrors(invalid);
    if (invalid.name) return nameRef.current?.focus();
    if (invalid.username) return usernameRef.current?.focus();
    if (invalid.email) return emailRef.current?.focus();
    if (invalid.password) return passwordRef.current?.focus();

    setLoading(true);
    let result: AuthResult;
    try {
      result = await signUp({
        name: values.name.trim(),
        username: values.username.trim(),
        email: values.email.trim(),
        password: values.password,
      });
    } catch {
      result = { error: 'network' };
    } finally {
      setLoading(false);
    }
    // On success the route guard in app/_layout.tsx moves to onboarding.
    if (!result.error) return;
    const target =
      result.error === 'email_taken'
        ? 'email'
        : result.error === 'username_taken'
          ? 'username'
          : 'form';
    setErrors({ [target]: AUTH_ERROR_MESSAGES[result.error] });
    // Bring the field at fault into view above the keyboard.
    if (target === 'email') emailRef.current?.focus();
    if (target === 'username') usernameRef.current?.focus();
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kembali"
            onPress={back}
            // 44 square plus the slop meets Android's 48dp touch target.
            hitSlop={space.xs}
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}
          >
            <Ionicons
              name="chevron-back"
              size={24}
              color={colors.text}
              accessible={false}
              importantForAccessibility="no"
            />
          </Pressable>
          <Text accessibilityRole="header" style={styles.title}>
            Buat akun
          </Text>
          <Text style={styles.subtitle}>Gabung dengan now.</Text>
          <View style={styles.fields}>
            <TextField
              ref={nameRef}
              label="Nama"
              placeholder="Nama lengkap"
              value={values.name}
              onChangeText={edit('name')}
              error={errors.name}
              autoCapitalize="words"
              autoComplete="name"
              textContentType="name"
              maxLength={50}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => usernameRef.current?.focus()}
            />
            <TextField
              ref={usernameRef}
              label="Username"
              placeholder="contoh: dina.run"
              value={values.username}
              onChangeText={(value) => edit('username')(value.toLowerCase())}
              error={errors.username}
              autoCapitalize="none"
              autoCorrect={false}
              // Not a login identifier, so password managers must not save it as one.
              autoComplete="off"
              textContentType="none"
              importantForAutofill="no"
              maxLength={30}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => emailRef.current?.focus()}
            />
            <TextField
              ref={emailRef}
              label="Email"
              placeholder="nama@email.com"
              value={values.email}
              onChangeText={edit('email')}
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
            {/* No maxLength: a pasted password must not be cut off silently. */}
            <TextField
              ref={passwordRef}
              label="Kata sandi"
              placeholder="Minimal 8 karakter"
              value={values.password}
              onChangeText={edit('password')}
              error={errors.password}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              textContentType="newPassword"
              passwordRules="minlength: 8; maxlength: 72;"
              returnKeyType="done"
              // Keep focus here; blurring makes Android move it to another element.
              submitBehavior="submit"
              onSubmitEditing={() => void submit()}
            />
          </View>
          <FormError message={errors.form} />
          <View style={styles.filler} />
          <Button label="Daftar" onPress={() => void submit()} loading={loading} />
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
    paddingTop: space.sm,
    paddingHorizontal: space.xl,
    paddingBottom: space.xxl,
  },
  back: {
    width: 44,
    height: 44,
    marginLeft: -space.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: pressedOpacity },
  title: {
    ...typography.display,
    color: colors.text,
    marginTop: space.lg,
    marginBottom: space.sm,
  },
  subtitle: { ...typography.body, color: colors.textMuted, marginBottom: space.xxxl },
  fields: { gap: space.lg },
  filler: { flexGrow: 1, marginTop: space.xxl },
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
