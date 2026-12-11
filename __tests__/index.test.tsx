import { render, screen } from '@testing-library/react-native';

import Index from '../app/index';

it('shows the app name', async () => {
  await render(<Index />);

  expect(screen.getByRole('header', { name: 'now' })).toBeTruthy();
}, 30_000); // the first render of the whole gallery can be slow on a cold cache
