// Criterion 16, as far as Jest can show it. Jest does no layout, so clipping at the largest
// system font size still has to be checked on a phone.
import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import Index from '../../app/index';
import { Avatar } from '../../src/components/ui/Avatar';

jest.mock('@expo/vector-icons/Ionicons', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: { name: string }) =>
      createElement(View, { ...props, testID: `icon-${props.name}` }),
  };
});

// The project has no Node type definitions, so declare only what this scan needs.
declare const __dirname: string;
const { readdirSync, readFileSync, statSync } = jest.requireActual<{
  readdirSync: (path: string) => string[];
  readFileSync: (path: string, encoding: 'utf8') => string;
  statSync: (path: string) => { isDirectory: () => boolean };
}>('fs');
const { join } = jest.requireActual<{ join: (...parts: string[]) => string }>('path');

const root = join(__dirname, '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : [path];
  });
}

const hidden = { includeHiddenElements: true };
type Node = (typeof screen.container);

const hasText = (node: Node) =>
  node.queryAll((child) => child.type === 'Text' || child.type === 'TextInput').length > 0;

it('never turns font scaling off in app or src', () => {
  const files = [...sources(join(root, 'app')), ...sources(join(root, 'src'))];
  expect(files.length).toBeGreaterThan(0);
  const offenders = files.filter((file) =>
    /allowFontScaling\s*[=:]\s*\{?\s*false/.test(readFileSync(file, 'utf8')),
  );

  expect(offenders).toEqual([]);
});

it('gives no text, or container of text, a fixed or maximum height', async () => {
  // The preview gallery renders every component and state except the avatar circle below.
  await render(<Index />);

  const nodes = screen.container.queryAll(
    (node) => node.type === 'Text' || node.type === 'TextInput' || hasText(node),
  );
  expect(nodes.length).toBeGreaterThan(20);

  const offenders = nodes
    // Avatar circles are fixed squares; they are covered by the next test.
    .filter((node) => node.props.importantForAccessibility !== 'no-hide-descendants')
    .map((node) => ({ type: node.type, style: StyleSheet.flatten(node.props.style) ?? {} }))
    .filter(({ style }) => style.height !== undefined || style.maxHeight !== undefined);

  expect(offenders).toEqual([]);
  expect(
    screen.container.queryAll((node) => node.props.allowFontScaling === false),
  ).toHaveLength(0);
}, 30000); // first render of the whole gallery is slow

it.each([32, 40, 48, 64, 80] as const)(
  'keeps the avatar initial inside the %s circle at the capped font scale',
  async (size) => {
    await render(<Avatar name="raka" size={size} />);

    const initial = screen.getByText('R', hidden);
    const { fontSize } = StyleSheet.flatten(initial.props.style);
    expect(initial.props.maxFontSizeMultiplier).toBeDefined();
    // 1.2 approximates the system font's natural line height.
    expect(fontSize * initial.props.maxFontSizeMultiplier * 1.2).toBeLessThanOrEqual(size);
  },
);
