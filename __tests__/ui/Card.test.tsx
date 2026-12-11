import { render, screen, userEvent } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { Card } from '../../src/components/ui/Card';
import { cardGradients, colors } from '../../src/theme';

const tones = Object.keys(cardGradients) as (keyof typeof cardGradients)[];
const rootStyle = () => StyleSheet.flatten(screen.root?.props.style);

it.each(tones)('draws the %s gradient with a solid fallback', async (tone) => {
  await render(
    <Card tone={tone}>
      <Text>isi</Text>
    </Card>,
  );

  const { angle, from, to } = cardGradients[tone];
  expect(rootStyle().backgroundImage).toBe(`linear-gradient(${angle}deg, ${from}, ${to})`);
  expect(rootStyle().backgroundColor).toBe(to);
});

it('uses the surface tone by default, without a button role', async () => {
  await render(
    <Card style={{ marginTop: 8 }}>
      <Text>isi</Text>
    </Card>,
  );

  expect(rootStyle().backgroundColor).toBe(colors.surface);
  expect(rootStyle().backgroundImage).toBeUndefined();
  expect(rootStyle().marginTop).toBe(8);
  expect(screen.queryByRole('button')).toBeNull();
});

it('is a labelled button when pressable', async () => {
  const onPress = jest.fn();
  await render(
    <Card tone="teal" onPress={onPress} accessibilityLabel="Buka profil" accessibilityHint="Profil">
      <Text>isi</Text>
    </Card>,
  );

  const card = screen.getByRole('button', { name: 'Buka profil' });
  expect(card.props.accessibilityHint).toBe('Profil');
  expect(StyleSheet.flatten(card.props.style).backgroundColor).toBe(cardGradients.teal.to);
  await userEvent.press(card);

  expect(onPress).toHaveBeenCalledTimes(1);
});
