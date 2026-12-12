// Local video player with native controls. Contract: docs/contracts/F3-2.md, section 4.7.
// Kept in its own file so tests can mock expo-video.
import { useFocusEffect } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback } from 'react';
import { StyleSheet } from 'react-native';

import { colors, radius } from '../../theme';

export function VideoPlayer({
  uri,
  label,
  aspectRatio,
}: {
  uri: string;
  label: string;
  aspectRatio: number;
}) {
  // Mounted only after the user pressed the play tile, so starting here is not autoplay.
  // The hook releases the player on unmount.
  const player = useVideoPlayer(uri, (created) => created.play());

  // Pauses when the screen loses focus, e.g. a thread is opened over the feed.
  useFocusEffect(
    useCallback(
      () => () => {
        try {
          player.pause();
        } catch {
          // The player may already be released while the screen unmounts.
        }
      },
      [player],
    ),
  );

  return (
    <VideoView
      accessibilityLabel={label}
      player={player}
      nativeControls
      contentFit="contain"
      allowsPictureInPicture={false}
      style={[styles.video, { aspectRatio }]}
    />
  );
}

const styles = StyleSheet.create({
  video: {
    width: '100%',
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
  },
});
