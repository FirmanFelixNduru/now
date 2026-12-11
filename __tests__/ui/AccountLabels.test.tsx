import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { AccountLabels } from '../../src/components/ui/AccountLabels';
import { colors } from '../../src/theme';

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

const pillStyle = (text: string) =>
  StyleSheet.flatten(screen.getByText(text, hidden).parent?.props.style);

it('renders nothing for an empty list', async () => {
  await render(<AccountLabels labels={[]} />);

  expect(screen.toJSON()).toBeNull();
});

it.each([
  ['coach', 'Coach', 'icon-ribbon'],
  ['partner', 'Partner', 'icon-link'],
] as const)('shows the %s pill with text, icon and one label', async (kind, text, icon) => {
  await render(<AccountLabels labels={[kind]} />);

  expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByRole('text', { name: `Label akun: ${text}` })).toBeTruthy();
  expect(screen.getByTestId(icon, hidden).props).toMatchObject({
    accessible: false,
    importantForAccessibility: 'no',
    color: colors.onPrimary,
    size: 12,
  });
  expect(screen.getByText(text).props.numberOfLines).toBe(1);
});

it('keeps Coach before Partner whatever the input order', async () => {
  await render(<AccountLabels labels={['partner', 'coach']} />);

  const texts = screen.getAllByText(/^(Coach|Partner)$/).map((node) => node.props.children);
  expect(texts).toEqual(['Coach', 'Partner']);
  const group = screen.getByRole('text', { name: 'Label akun: Coach dan Partner' });
  expect(group.props.accessible).toBe(true);
});

it('ignores duplicates', async () => {
  await render(<AccountLabels labels={['coach', 'coach']} />);

  expect(screen.getAllByText('Coach')).toHaveLength(1);
  expect(screen.getAllByTestId('icon-ribbon', hidden)).toHaveLength(1);
});

it('styles both pills identically', async () => {
  await render(<AccountLabels labels={['coach', 'partner']} />);

  expect(pillStyle('Coach').backgroundColor).toBe(colors.primary);
  expect(pillStyle('Partner')).toEqual(pillStyle('Coach'));
});

// F3-2 criterion 9.
it('swaps pill and ink colours when inverse', async () => {
  await render(<AccountLabels labels={['coach', 'partner']} inverse />);

  for (const text of ['Coach', 'Partner']) {
    expect(pillStyle(text).backgroundColor).toBe(colors.onPrimary);
    expect(StyleSheet.flatten(screen.getByText(text).props.style).color).toBe(colors.primary);
  }
  expect(screen.getByTestId('icon-ribbon', hidden).props.color).toBe(colors.primary);
});
