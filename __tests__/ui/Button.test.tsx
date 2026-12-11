import { render, screen, userEvent } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { Button } from '../../src/components/ui/Button';
import { colors, space } from '../../src/theme';

const style = () => StyleSheet.flatten(screen.getByRole('button').props.style);

describe.each(['primary', 'secondary'] as const)('%s button', (variant) => {
  it('is found by role and name, fires onPress and is at least 44 high', async () => {
    const onPress = jest.fn();
    await render(<Button label="Masuk" variant={variant} onPress={onPress} />);

    const button = screen.getByRole('button', { name: 'Masuk' });
    await userEvent.press(button);

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(button.props.accessibilityState).toMatchObject({ disabled: false, busy: false });
    expect(style().minHeight).toBeGreaterThanOrEqual(44);
    expect(style().backgroundColor).toBe(
      variant === 'primary' ? colors.primary : colors.background,
    );
    // F1-1: the secondary edge is the text colour, as in the mockup.
    expect(style().borderColor).toBe(variant === 'primary' ? colors.primary : colors.text);
  });
});

it('does not fire when disabled and is announced as disabled', async () => {
  const onPress = jest.fn();
  await render(<Button label="Masuk" disabled onPress={onPress} />);

  const button = screen.getByRole('button', { name: 'Masuk' });
  await userEvent.press(button);

  expect(onPress).not.toHaveBeenCalled();
  expect(button).toBeDisabled();
  expect(button.props.accessibilityState).toMatchObject({ disabled: true, busy: false });
  expect(style().backgroundColor).toBe(colors.border);
  expect(style().borderColor).toBe(colors.border);
});

it('keeps a disabled secondary button grey', async () => {
  await render(<Button label="Daftar" variant="secondary" disabled onPress={() => {}} />);

  expect(style().borderColor).toBe(colors.border);
});

it('does not fire while loading, is busy and keeps its name', async () => {
  const onPress = jest.fn();
  await render(<Button label="Masuk" loading onPress={onPress} />);

  const button = screen.getByRole('button', { name: 'Masuk' });
  await userEvent.press(button);

  expect(onPress).not.toHaveBeenCalled();
  expect(button.props.accessibilityState).toMatchObject({ disabled: false, busy: true });
  expect(
    screen.container.queryAll((node) => node.type === 'ActivityIndicator'),
  ).toHaveLength(1);
  // The label is only hidden visually.
  expect(StyleSheet.flatten(screen.getByText('Masuk').props.style).opacity).toBe(0);
});

it('passes the accessibility hint through', async () => {
  await render(<Button label="Masuk" accessibilityHint="Membuka akun" onPress={() => {}} />);

  expect(screen.getByRole('button').props.accessibilityHint).toBe('Membuka akun');
});

// F2-2 acceptance criterion 8.
it('is 44 high with 14 point text in the small size', async () => {
  await render(<Button label="Ikuti balik" size="sm" onPress={() => {}} />);

  expect(style()).toMatchObject({ minHeight: 44, paddingHorizontal: space.lg });
  expect(StyleSheet.flatten(screen.getByText('Ikuti balik').props.style)).toMatchObject({
    fontSize: 14,
    fontWeight: '600',
    color: colors.onPrimary,
  });
});

it('draws the outline variant with the border colour', async () => {
  const onPress = jest.fn();
  await render(<Button label="Mengikuti" variant="outline" onPress={onPress} />);

  await userEvent.press(screen.getByRole('button'));

  expect(onPress).toHaveBeenCalledTimes(1);
  expect(style()).toMatchObject({
    backgroundColor: colors.background,
    borderColor: colors.border,
    minHeight: 52,
  });
  expect(StyleSheet.flatten(screen.getByText('Mengikuti').props.style).color).toBe(colors.text);
});

it('lets accessibilityLabel replace the name', async () => {
  await render(
    <Button label="Mengikuti" accessibilityLabel="Mengikuti sari.yoga" onPress={() => {}} />,
  );

  expect(screen.getByRole('button', { name: 'Mengikuti sari.yoga' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Mengikuti' })).toBeNull();
  expect(screen.getByText('Mengikuti')).toBeTruthy();
});
