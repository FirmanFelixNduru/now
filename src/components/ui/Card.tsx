import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { cardGradients, colors, pressedOpacity, radius, space } from '../../theme';

type CardTone = 'surface' | keyof typeof cardGradients;

type CardProps = {
  tone?: CardTone;
  children: ReactNode;
  /** Layout only: size, flex, margin. Poster cards may also override padding and borderRadius. */
  style?: StyleProp<ViewStyle>;
} & (
  | { onPress?: undefined }
  | { onPress: () => void; accessibilityLabel: string; accessibilityHint?: string }
);

// Text colour is the screen's job: use `cardGradients[tone].text` and `.textMuted`.
function toneStyle(tone: CardTone): ViewStyle {
  if (tone === 'surface') return { backgroundColor: colors.surface };
  const { angle, from, to } = cardGradients[tone];
  return {
    backgroundImage: `linear-gradient(${angle}deg, ${from}, ${to})`,
    backgroundColor: to, // readable fallback if the gradient is not drawn
  };
}

export function Card(props: CardProps) {
  const { tone = 'surface', children, style } = props;
  const cardStyle = [styles.card, toneStyle(tone), style];

  if (!props.onPress) return <View style={cardStyle}>{children}</View>;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      onPress={props.onPress}
      style={({ pressed }) => [cardStyle, pressed && styles.pressed]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.md, padding: space.lg, overflow: 'hidden' },
  pressed: { opacity: pressedOpacity },
});
