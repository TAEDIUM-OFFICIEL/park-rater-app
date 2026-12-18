import React from 'react';
import {
  View,
  Text,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import AppButton from './AppButton';

interface Props {
  onRetry: () => void;
}

export default function MirrorErrorScreen({ onRetry }: Props) {
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.container,
        { paddingTop: insets.top, paddingBottom: insets.bottom },
      ]}>
      <View style={styles.content}>
        <Text style={styles.title}>Park Rater injoignable</Text>
        <Text style={styles.body}>
          Impossible de joindre park-rater.com pour le moment. Vérifie ta
          connexion Internet et réessaie.
        </Text>

        <AppButton
          title="Réessayer"
          systemImage="arrow.clockwise"
          onPress={onRetry}
          style={styles.buttonLayout}
          fallbackStyle={styles.secondaryButton}
          fallbackTextStyle={styles.secondaryText}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  content: {
    flex: 1,
    paddingHorizontal: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    color: '#ffffff',
    fontSize: 24,
    fontWeight: '700',
    marginBottom: 12,
    textAlign: 'center',
  },
  body: {
    color: '#a1a1aa',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 32,
  },
  buttonLayout: {
    minWidth: 200,
  },
  primaryButton: {
    backgroundColor: '#8b5cf6',
    paddingVertical: 14,
    paddingHorizontal: 32,
    borderRadius: 10,
    alignItems: 'center',
  },
  primaryText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
  secondaryButton: {
    paddingVertical: 14,
    paddingHorizontal: 32,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#27272a',
  },
  secondaryText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '500',
  },
});
