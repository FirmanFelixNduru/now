// Story video: autoplays muted and looped; taps go to the zones above it.
import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button } from '../../components/ui/Button';
import { space } from '../../theme';
import { isTrustedMediaUri } from './data';

export function StoryVideo({
  uri,
  thumbnailUri,
  ratio,
  fit,
  label,
  children,
}: {
  uri: string; // already checked with isTrustedMediaUri
  thumbnailUri: string | null;
  ratio: number | null;
  fit: (ratio: number) => { width: number; height: number } | undefined;
  label: string;
  children: ReactNode; // tap zones, drawn above the video
}) {
  const [muted, setMuted] = useState(true);
  const [paused, setPaused] = useState(false);
  const [previewRatio, setPreviewRatio] = useState<number | null>(null);
  // Muted before playing: never autoplay with sound. The hook releases the player on unmount.
  const player = useVideoPlayer(uri, (created) => {
    created.muted = true;
    created.loop = true;
    created.play();
  });

  useFocusEffect(
    useCallback(
      () => () => {
        try {
          player.pause();
          setPaused(true);
        } catch {
          // The player may already be released while the screen unmounts.
        }
      },
      [player],
    ),
  );

  const aspectRatio = ratio ?? previewRatio ?? 16 / 9;
  return (
    <View style={styles.root}>
      <View pointerEvents="none" style={[styles.frame, { aspectRatio }, fit(aspectRatio)]}>
        {thumbnailUri !== null && isTrustedMediaUri(thumbnailUri) && (
          <Image
            accessible={false}
            source={{ uri: thumbnailUri }}
            contentFit="contain"
            onLoad={({ source }) => setPreviewRatio(source.width / source.height || null)}
            style={StyleSheet.absoluteFill}
          />
        )}
        {/* textureView keeps the zones and buttons drawn above the video on Android. */}
        <VideoView
          accessibilityLabel={label}
          player={player}
          nativeControls={false}
          contentFit="contain"
          surfaceType="textureView"
          allowsPictureInPicture={false}
          style={StyleSheet.absoluteFill}
        />
      </View>
      {children}
      <View style={styles.controls}>
        <Button
          size="sm"
          variant="secondary"
          label={muted ? 'Nyalakan suara' : 'Matikan suara'}
          onPress={() => {
            // expo-video is controlled by assigning to the player.
            // eslint-disable-next-line react-hooks/immutability
            player.muted = !muted;
            setMuted(!muted);
          }}
        />
        <Button
          size="sm"
          variant="secondary"
          label={paused ? 'Putar' : 'Jeda'}
          onPress={() => {
            if (paused) player.play();
            else player.pause();
            setPaused(!paused);
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  frame: { width: '100%' },
  controls: {
    position: 'absolute',
    bottom: space.sm,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: space.sm,
  },
});
