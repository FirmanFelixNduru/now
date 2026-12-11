import { render, screen, userEvent } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { Chip } from '../../src/components/ui/Chip';

jest.mock('@expo/vector-icons/Ionicons', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: { name: string }) =>
      createElement(View, { ...props, testID: `icon-${props.name}` }),
  };
});

const hidden = { includeHiddenElements: true };

it.each([true, false])('calls onPress when pressed (selected=%s)', async (selected) => {
  const onPress = jest.fn();
  await render(<Chip label="Lari" selected={selected} onPress={onPress} />);

  await userEvent.press(screen.getByRole('button', { name: 'Lari' }));

  expect(onPress).toHaveBeenCalledTimes(1);
});

it('announces the selected state and shows a hidden checkmark', async () => {
  await render(<Chip label="Lari" selected onPress={() => {}} />);

  const chip = screen.getByRole('button', { name: 'Lari' });
  expect(chip).toBeSelected();
  expect(chip.props.accessibilityState.selected).toBe(true);
  expect(screen.getByTestId('icon-checkmark', hidden).props.accessible).toBe(false);
});

it('has no checkmark when not selected and is at least 44 high', async () => {
  await render(<Chip label="Lari" selected={false} onPress={() => {}} />);

  const chip = screen.getByRole('button', { name: 'Lari' });
  expect(chip).not.toBeSelected();
  expect(chip.props.accessibilityState.selected).toBe(false);
  expect(screen.queryByTestId('icon-checkmark', hidden)).toBeNull();
  expect(StyleSheet.flatten(chip.props.style).minHeight).toBeGreaterThanOrEqual(44);
});
