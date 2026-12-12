import { router } from 'expo-router';
import { Alert } from 'react-native';

import { Button } from '../../../src/components/ui/Button';
import { signOut } from '../../../src/features/auth/session';
import { PlaceholderScreen } from '../../../src/features/navigation/PlaceholderScreen';

const confirmSignOut = () =>
  Alert.alert('Keluar', 'Keluar dari akun ini?', [
    { text: 'Batal', style: 'cancel' },
    // The route guard in app/_layout.tsx moves to Login.
    { text: 'Keluar', style: 'destructive', onPress: () => void signOut() },
  ]);

export default function ProfileScreen() {
  return (
    <PlaceholderScreen title="Profil" description="Bio, streak, dan utasmu akan tampil di sini.">
      <Button
        label="Akun yang diblokir"
        variant="secondary"
        onPress={() => router.push('/blocked')}
      />
      <Button label="Keluar" variant="secondary" onPress={confirmSignOut} />
    </PlaceholderScreen>
  );
}
