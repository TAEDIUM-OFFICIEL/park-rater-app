import React from 'react';
import {
  Platform,
  PlatformColor,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NativeGlassSurface } from './ios/NativeGlassSurface';

type Props = {
  onPress: () => void;
  onLongPress?: () => void;
};

/**
 * Minimal always-visible tap target shown when both the address bar and the
 * nav bar are hidden. Short tap opens Settings; long press returns to Home.
 */
export default function MiniPill({ onPress, onLongPress }: Props) {
  const insets = useSafeAreaInsets();
  const indicator = <View style={styles.pill} />;

  return (
    <TouchableOpacity
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={450}
      activeOpacity={0.6}
      accessibilityRole="button"
      accessibilityLabel="Ouvrir les réglages (appui long : accueil)"
      style={[styles.wrapper, { bottom: insets.bottom + 2 }]}>
      {Platform.OS === 'ios' ? (
        <NativeGlassSurface interactive cornerRadius={14} style={styles.glass}>
          {indicator}
        </NativeGlassSurface>
      ) : indicator}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    alignSelf: 'center',
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
    elevation: 5,
  },
  glass: {
    width: 60,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pill: {
    width: 36,
    height: 4,
    borderRadius: 2,
    opacity: 0.65,
    backgroundColor: Platform.OS === 'ios'
      ? PlatformColor('secondaryLabelColor')
      : '#c9a227',
  },
});
