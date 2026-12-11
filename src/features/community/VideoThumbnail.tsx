// First-frame preview for a local video. Contract: docs/contracts/F3-2.md, section 4.7.
import { Image } from 'expo-image';
import { useVideoPlayer, type VideoThumbnail as Thumbnail } from 'expo-video';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';

// Lives only until the frame is made: unmounting lets the hook release the player,
// so a feed of videos never keeps many players alive.
function FrameSource({
  uri,
  onDone,
}: {
  uri: string;
  onDone: (thumbnail: Thumbnail | null) => void;
}) {
  // Never played, so nothing can be heard.
  const player = useVideoPlayer(uri);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let thumbnail: Thumbnail | null = null;
      try {
        thumbnail = (await player.generateThumbnailsAsync(0, { maxWidth: 640 }))[0] ?? null;
      } catch {
        // No frame: the grey tile stays.
      }
      if (!cancelled) onDone(thumbnail);
    })();
    return () => {
      cancelled = true;
    };
  }, [player, onDone]);
  return null;
}

// Fills its parent. Draws nothing while pending or when the frame cannot be made.
export function VideoThumbnail({ uri }: { uri: string }) {
  // undefined = pending, null = failed.
  const [thumbnail, setThumbnail] = useState<Thumbnail | null | undefined>(undefined);
  return (
    <>
      {thumbnail === undefined && <FrameSource uri={uri} onDone={setThumbnail} />}
      {thumbnail && (
        <Image
          accessible={false}
          source={thumbnail}
          contentFit="cover"
          style={StyleSheet.absoluteFill}
        />
      )}
    </>
  );
}
