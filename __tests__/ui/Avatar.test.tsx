import { fireEvent, render, screen } from '@testing-library/react-native';

import { Avatar } from '../../src/components/ui/Avatar';

// The avatar is decorative, so it is hidden from accessibility queries.
const hidden = { includeHiddenElements: true };
const images = () => screen.container.queryAll((node) => node.type === 'Image');

it.each([
  ['raka', 'R'],
  ['  sari', 'S'],
  ['', '?'],
  ['   ', '?'],
  ['𝒶di', '𝒶'.toUpperCase()],
])('shows the initial for name %j', async (name, initial) => {
  await render(<Avatar name={name} />);

  expect(screen.getByText(initial, hidden)).toBeTruthy();
  expect(images()).toHaveLength(0);
});

it('is hidden from screen readers', async () => {
  await render(<Avatar name="raka" />);

  expect(screen.queryByText('R')).toBeNull();
});

it('falls back to the initial when the image fails, and retries a new uri', async () => {
  const view = await render(<Avatar name="raka" uri="https://invalid.invalid/a.jpg" />);
  expect(images()).toHaveLength(1);
  expect(screen.queryByText('R', hidden)).toBeNull();

  await fireEvent(images()[0], 'error');
  expect(images()).toHaveLength(0);
  expect(screen.getByText('R', hidden)).toBeTruthy();

  await view.rerender(<Avatar name="raka" uri="https://invalid.invalid/b.jpg" />);
  expect(images()).toHaveLength(1);
  expect(screen.queryByText('R', hidden)).toBeNull();
});
