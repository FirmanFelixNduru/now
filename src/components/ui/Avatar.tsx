import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { colors, radius } from '../../theme';

type AvatarProps = {
  name: string;
  uri?: string;
  size?: 32 | 40 | 44 | 48 | 64 | 80;
};

export function Avatar({ name, uri, size = 48 }: AvatarProps) {
  // Remember which address failed, so a new `uri` is tried again.
  const [failedUri, setFailedUri] = useState<string>();
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? '?';

  return (
    // Decorative: the name is always shown next to the avatar.
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.circle, { width: size, height: size }]}
    >
      {uri && uri !== failedUri ? (
        <Image
          source={{ uri }}
          onError={() => setFailedUri(uri)}
          resizeMethod="resize"
          style={{ width: size, height: size }}
        />
      ) : (
        // Capped so a large system font cannot push the letter out of the circle.
        <Text maxFontSizeMultiplier={1.5} style={[styles.initial, { fontSize: size * 0.4 }]}>
          {initial}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderRadius: radius.full,
    backgroundColor: colors.border,
  },
  initial: { fontWeight: '700', color: colors.text },
});
