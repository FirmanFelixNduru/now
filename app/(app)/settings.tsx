// Settings. Contracts: docs/contracts/F5-1.md §4.3, docs/contracts/F6-2.md §5, docs/contracts/F7-1.md §5.1.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import type { ComponentProps } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../src/components/ui/Button';
import { Card } from '../../src/components/ui/Card';
import { AppUpdateSection } from '../../src/features/appUpdate/AppUpdateSection';
import { signOut, useSessionVersion } from '../../src/features/auth/session';
import { HealthSettingsSection } from '../../src/features/health/HealthCard';
import type { NotificationCategory } from '../../src/features/notifications/settings';
import {
  useNotificationSettings,
  type CategoryStatus,
} from '../../src/features/notifications/useNotificationSettings';
import {
  usePushNotifications,
  type PushDeliveryState,
} from '../../src/features/notifications/usePushNotifications';
import { ScreenHeader } from '../../src/features/profile/ScreenHeader';
import { decorative } from '../../src/features/search/parts';
import { colors, pressedOpacity, space, typography } from '../../src/theme';

const CATEGORIES: readonly {
  key: NotificationCategory;
  label: string;
  subtitle?: string;
}[] = [
  { key: 'like', label: 'Suka' },
  { key: 'follow', label: 'Pengikut baru' },
  { key: 'reply', label: 'Balasan', subtitle: 'Balasan utas dan story' },
];

type IconName = ComponentProps<typeof Ionicons>['name'];

const PUSH_COPY: Record<
  Exclude<PushDeliveryState, 'loading'>,
  { icon: IconName; title: string; note: string }
> = {
  undetermined: {
    icon: 'notifications-outline',
    title: 'Izin notifikasi HP belum diberikan.',
    note: 'Aktifkan izin agar perangkat ini siap menerima pemberitahuan. Aktivitas tetap muncul di lonceng Beranda.',
  },
  denied: {
    icon: 'notifications-off-outline',
    title: 'Notifikasi HP dinonaktifkan di pengaturan perangkat.',
    note: 'Aktifkan izin di Pengaturan perangkat jika ingin menerima pemberitahuan. Aktivitas tetap muncul di lonceng Beranda.',
  },
  granted_unconfigured: {
    icon: 'information-circle-outline',
    title: 'Izin notifikasi di perangkat ini aktif.',
    note: 'Pengiriman pemberitahuan HP menunggu konfigurasi proyek Firebase gratis. Aktivitas tetap muncul di lonceng Beranda.',
  },
  granted_registered: {
    icon: 'checkmark-circle-outline',
    title: 'Pemberitahuan HP aktif di perangkat ini.',
    note: 'Aktivitas tetap muncul di lonceng Beranda.',
  },
  granted_sync_failed: {
    icon: 'alert-circle-outline',
    title: 'Perangkat belum bisa didaftarkan.',
    note: 'Coba lagi beberapa saat lagi. Aktivitas tetap muncul di lonceng Beranda.',
  },
  expo_go: {
    icon: 'information-circle-outline',
    title: 'Pemberitahuan HP memerlukan build Android terpasang.',
    note: 'Pilihan kategori tetap tersimpan untuk akunmu. Aktivitas tetap muncul di lonceng Beranda.',
  },
  unsupported: {
    icon: 'information-circle-outline',
    title: 'Pemberitahuan HP memerlukan build Android terpasang.',
    note: 'Pilihan kategori tetap tersimpan untuk akunmu. Aktivitas tetap muncul di lonceng Beranda.',
  },
};

const confirmSignOut = () =>
  Alert.alert('Keluar', 'Keluar dari akun ini?', [
    { text: 'Batal', style: 'cancel' },
    // The route guard in app/_layout.tsx moves to Login.
    { text: 'Keluar', style: 'destructive', onPress: () => void signOut() },
  ]);

export default function SettingsScreen() {
  const session = useSessionVersion();
  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <ScreenHeader title="Pengaturan" />
      <ScrollView contentContainerStyle={styles.list}>
        <NotificationSettingsSection key={session} />
        <View style={styles.divider} />
        <View style={styles.healthSection}>
          <HealthSettingsSection key={`health-${session}`} />
        </View>
        <View style={styles.divider} />
        <AppUpdateSection key={`update-${session}`} />
        <View style={styles.divider} />
        <Row icon="ban-outline" label="Akun yang diblokir" onPress={() => router.push('/blocked')} />
        <Row
          icon="document-text-outline"
          label="Kebijakan privasi"
          onPress={() => router.push('/privacy')}
        />
        <Row icon="log-out-outline" label="Keluar" onPress={confirmSignOut} />
        <View style={styles.divider} />
        <Row
          icon="trash-outline"
          label="Hapus akun"
          onPress={() => router.push('/delete-account')}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

function PushStatusCard() {
  const {
    state,
    canAskAgain,
    busy,
    testMessage,
    requestPermission,
    openSettings,
    retrySync,
    sendLocalTest,
  } = usePushNotifications();

  if (state === 'loading') {
    return (
      <View style={styles.pushWrap}>
        <Card tone="surface" style={styles.pushCard}>
          <View style={styles.pushHeading}>
            <ActivityIndicator size="small" color={colors.text} {...decorative} />
            <Text accessibilityLiveRegion="polite" style={styles.pushNote}>
              Memeriksa status notifikasi perangkat…
            </Text>
          </View>
        </Card>
      </View>
    );
  }

  const copy = PUSH_COPY[state];

  return (
    <View style={styles.pushWrap}>
      <Card tone="surface" style={styles.pushCard}>
        <View style={styles.pushHeading}>
          <Ionicons name={copy.icon} size={20} color={colors.text} {...decorative} />
          <Text accessibilityLiveRegion="polite" style={styles.pushTitle}>
            {copy.title}
          </Text>
        </View>
        <Text style={styles.pushNote}>{copy.note}</Text>

        {state === 'undetermined' ? (
          <Button
            label="Izinkan notifikasi"
            variant="primary"
            loading={busy}
            onPress={requestPermission}
          />
        ) : state === 'denied' ? (
          canAskAgain ? (
            <Button
              label="Izinkan notifikasi"
              variant="secondary"
              loading={busy}
              onPress={requestPermission}
            />
          ) : (
            <Button
              label="Buka pengaturan perangkat"
              variant="secondary"
              disabled={busy}
              onPress={openSettings}
            />
          )
        ) : state === 'granted_sync_failed' ? (
          <Button
            label="Coba lagi"
            accessibilityLabel="Coba lagi daftar notifikasi"
            variant="secondary"
            loading={busy}
            onPress={retrySync}
          />
        ) : state === 'granted_unconfigured' && __DEV__ ? (
          <View style={styles.devTestWrap}>
            <Button
              label="Uji notifikasi lokal"
              variant="secondary"
              loading={busy}
              onPress={sendLocalTest}
            />
            {testMessage ? (
              <Text accessibilityLiveRegion="polite" style={styles.pushNote}>
                {testMessage}
              </Text>
            ) : null}
          </View>
        ) : null}
      </Card>
    </View>
  );
}

function NotificationSettingsSection() {
  const { settings, loading, loadError, statusByCategory, reload, toggle, retry } =
    useNotificationSettings();

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        Notifikasi di HP
      </Text>
      <PushStatusCard />

      {loading && !settings ? (
        <View style={styles.stateRow}>
          <ActivityIndicator color={colors.text} {...decorative} />
          <Text accessibilityLiveRegion="polite" style={styles.stateText}>
            Memuat pengaturan notifikasi
          </Text>
        </View>
      ) : loadError && !settings ? (
        <View style={styles.errorBox}>
          <View style={styles.errorHeading}>
            <Ionicons
              name="alert-circle-outline"
              size={20}
              color={colors.text}
              {...decorative}
            />
            <Text accessibilityLiveRegion="polite" style={styles.errorText}>
              Pengaturan notifikasi belum bisa dimuat.
            </Text>
          </View>
          <View style={styles.retryAction}>
            <Button label="Coba lagi" variant="secondary" onPress={reload} />
          </View>
        </View>
      ) : settings ? (
        <View style={styles.toggleGroup}>
          {CATEGORIES.map((item) => (
            <ToggleRow
              key={item.key}
              label={item.label}
              subtitle={item.subtitle}
              checked={settings[item.key]}
              status={statusByCategory[item.key]}
              onToggle={() => toggle(item.key)}
              onRetry={() => retry(item.key)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ToggleRow({
  label,
  subtitle,
  checked,
  status,
  onToggle,
  onRetry,
}: {
  label: string;
  subtitle?: string;
  checked: boolean;
  status: CategoryStatus;
  onToggle: () => void;
  onRetry: () => void;
}) {
  const saving = status.kind === 'saving';
  const failed = status.kind === 'error' || status.kind === 'uncertain';
  const a11yLabel = subtitle ? `${label}, ${subtitle}` : label;

  return (
    <View style={styles.toggleItem}>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={a11yLabel}
        accessibilityState={{ checked, disabled: saving }}
        disabled={saving}
        onPress={onToggle}
        style={({ pressed }) => [
          styles.toggleRow,
          saving && styles.pendingRow,
          pressed && !saving && styles.pressed,
        ]}
      >
        <View style={styles.toggleCopy}>
          <Text style={styles.toggleLabel}>{label}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          {saving ? (
            <Text accessibilityLiveRegion="polite" style={styles.savingText}>
              Menyimpan…
            </Text>
          ) : null}
        </View>
        <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants">
          <Switch
            value={checked}
            disabled={saving}
            trackColor={{ false: colors.borderStrong, true: colors.primary }}
            thumbColor={colors.onPrimary}
            ios_backgroundColor={colors.borderStrong}
          />
        </View>
      </Pressable>

      {failed ? (
        <View style={styles.inlineError}>
          <Ionicons
            name="alert-circle-outline"
            size={18}
            color={colors.text}
            {...decorative}
          />
          <Text accessibilityLiveRegion="polite" style={styles.inlineErrorText}>
            {status.message}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Coba lagi ${label}`}
            onPress={onRetry}
            style={({ pressed }) => [styles.inlineRetry, pressed && styles.pressed]}
          >
            <Text style={styles.inlineRetryText}>Coba lagi</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function Row({
  icon,
  label,
  onPress,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={24} color={colors.text} {...decorative} />
      <Text style={styles.label}>{label}</Text>
      <Ionicons name="chevron-forward" size={20} color={colors.textMuted} {...decorative} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { paddingBottom: space.xl },
  section: {
    paddingTop: space.lg,
    paddingBottom: space.md,
  },
  sectionTitle: {
    ...typography.sectionTitle,
    color: colors.text,
    paddingHorizontal: space.xl,
  },
  pushWrap: {
    paddingHorizontal: space.xl,
    paddingTop: space.sm,
    paddingBottom: space.xs,
  },
  pushCard: {
    gap: space.sm,
  },
  pushHeading: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  pushTitle: {
    ...typography.label,
    fontWeight: '700',
    color: colors.text,
    flex: 1,
  },
  pushNote: {
    ...typography.caption,
    color: colors.textMuted,
    flexShrink: 1,
  },
  devTestWrap: {
    gap: space.sm,
  },
  healthSection: {
    paddingHorizontal: space.xl,
    paddingVertical: space.md,
  },
  stateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.xl,
    paddingVertical: space.lg,
  },
  stateText: {
    ...typography.body,
    color: colors.textMuted,
    flex: 1,
  },
  errorBox: {
    gap: space.md,
    paddingHorizontal: space.xl,
    paddingVertical: space.md,
  },
  errorHeading: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  errorText: {
    ...typography.body,
    color: colors.text,
    flex: 1,
  },
  retryAction: {
    alignSelf: 'flex-start',
  },
  toggleGroup: {
    paddingTop: space.xs,
  },
  toggleItem: {
    paddingHorizontal: space.xl,
  },
  toggleRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    paddingVertical: space.sm,
  },
  pendingRow: {
    opacity: pressedOpacity,
  },
  toggleCopy: {
    flex: 1,
    gap: 2,
  },
  toggleLabel: {
    ...typography.body,
    color: colors.text,
  },
  subtitle: {
    ...typography.caption,
    color: colors.textMuted,
  },
  savingText: {
    ...typography.caption,
    color: colors.textMuted,
    paddingTop: 2,
  },
  inlineError: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
    paddingBottom: space.sm,
  },
  inlineErrorText: {
    ...typography.caption,
    color: colors.text,
    flexShrink: 1,
  },
  inlineRetry: {
    minWidth: 48,
    minHeight: 48,
    paddingHorizontal: space.sm,
    justifyContent: 'center',
  },
  inlineRetryText: {
    ...typography.label,
    color: colors.text,
    textDecorationLine: 'underline',
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: space.sm,
  },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
  },
  pressed: { opacity: pressedOpacity },
  label: { ...typography.body, color: colors.text, flex: 1 },
});
