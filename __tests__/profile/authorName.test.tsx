// F5-1 criterion 16: the author name in the thread detail opens the profile.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet } from 'react-native';

import PostScreen from '../../app/(app)/post/[id]';
import { PostCard } from '../../src/features/community/PostCard';
import * as community from '../helpers/fakeCommunity';
import { fake } from '../helpers/fakeSupabase';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() },
  useLocalSearchParams: jest.fn(),
}));
jest.mock('../../src/features/community/data', () =>
  jest.requireActual('../helpers/fakeCommunity'),
);

beforeEach(() => {
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: 'author-name' } });
  jest.mocked(router.push).mockReset();
});

it('opens the profile of the author from the thread detail', async () => {
  const { post } = await community.fetchPost('p2');
  const author = post!.authorUsername;
  jest.mocked(useLocalSearchParams).mockReturnValue({ id: 'p2' });
  await render(<PostScreen />);
  await act(async () => {});

  const name = screen.getByRole('button', { name: `Buka profil ${author}` });
  expect(StyleSheet.flatten(name.props.style).minHeight).toBeGreaterThanOrEqual(44);
  await fireEvent.press(name);

  expect(router.push).toHaveBeenCalledWith(`/user/${author}`);
});

it('is not a button on a card that opens the thread', async () => {
  const { post } = await community.fetchPost('p2');

  await render(
    <PostCard post={post!} onOpen={() => {}} onLikeChange={() => {}} onAuthorPress={() => {}} />,
  );

  expect(screen.queryByRole('button', { name: /^Buka profil / })).toBeNull();
});
