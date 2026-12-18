import React, { useEffect } from 'react';
import { AppState, StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import BrowserScreen from './screens/BrowserScreen';
import { AddressProvider } from './context/AddressContext';
import { loadDualTimersState } from './services/boosterNotifications';
import {
  getDiscordRpcStatus,
  loadDiscordRpcConfig,
  startOrSyncDiscordRpc,
  stopDiscordRpc,
  updateDiscordRpcForUrl,
} from './services/discordRpc';

export default function App() {
  useEffect(() => {
    loadDualTimersState().catch(() => {});
    loadDiscordRpcConfig()
      .then(async cfg => {
        if (!cfg.enabled) return;
        const status = await getDiscordRpcStatus();
        if (status.running && status.connected) {
          await updateDiscordRpcForUrl();
        } else if (status.hasSession) {
          await startOrSyncDiscordRpc(cfg);
        }
      })
      .catch(() => {});

    const sub = AppState.addEventListener('change', nextState => {
      loadDiscordRpcConfig()
        .then(async cfg => {
          if (!cfg.enabled) return;
          if (!cfg.keepInBackground && nextState === 'background') {
            await stopDiscordRpc();
          } else if (nextState === 'active') {
            const status = await getDiscordRpcStatus();
            if (status.hasSession && (!status.running || !status.connected)) {
              await startOrSyncDiscordRpc(cfg);
            }
          }
        })
        .catch(() => {});
    });

    return () => sub.remove();
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" backgroundColor="#140406" />
      <AddressProvider>
        <BrowserScreen />
      </AddressProvider>
    </SafeAreaProvider>
  );
}
