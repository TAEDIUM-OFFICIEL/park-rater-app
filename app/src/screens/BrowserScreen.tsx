import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  BackHandler,
  Platform,
  Modal,
  TouchableOpacity,
  ActivityIndicator,
  PlatformColor,
  DeviceEventEmitter,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { WebViewNavigation } from 'react-native-webview';

import WebViewBrowser, { type WebViewBrowserRef } from '../components/WebViewBrowser';
import BrowserToolbar from '../components/BrowserToolbar';
import IOSBrowserToolbar from '../components/ios/IOSBrowserToolbar';
import AppButton from '../components/AppButton';
import MiniPill from '../components/MiniPill';
import MirrorErrorScreen from '../components/MirrorErrorScreen';
import { useBrowserUIPrefs } from '../hooks/useBrowserUIPrefs';
import { useAddress } from '../context/AddressContext';
import SettingsScreen from './SettingsScreen';
import {
  DEBUG_PREFS_CHANGED_EVENT,
  DEBUG_SYNC_TOAST_EVENT,
  type DebugPrefs,
  loadDebugPrefs,
} from '../services/debugPrefs';
import { updateDiscordRpcForUrl } from '../services/discordRpc';

const MAX_NETWORK_RETRIES = 2;
const NETWORK_RETRY_WINDOW_MS = 30_000;
const NETWORK_RETRY_DELAY_MS = 1000;

export default function BrowserScreen() {
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebViewBrowserRef>(null);
  const { prefs: uiPrefs } = useBrowserUIPrefs();
  const { config, isLoading, refresh } = useAddress();

  const navBarHidden = !uiPrefs.showNavBar;
  const toolbarHidden = !uiPrefs.showUrlBar && !uiPrefs.showNavBar;

  const urlChain = useMemo(() => {
    if (!config) return [];
    return [config.primaryUrl, ...config.mirrors];
  }, [config]);

  const [mirrorIndex, setMirrorIndex] = useState(0);
  const [allMirrorsFailed, setAllMirrorsFailed] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [loading, setLoading] = useState(true);
  const [currentUrl, setCurrentUrl] = useState('');
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [debugPrefs, setDebugPrefs] = useState<DebugPrefs>({
    showSyncToast: false,
    showPerfOverlay: false,
  });
  const [syncToastText, setSyncToastText] = useState<string | null>(null);
  const [fps, setFps] = useState<number>(60);
  const syncToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    loadDebugPrefs().then(setDebugPrefs).catch(() => {});
    const prefsSub = DeviceEventEmitter.addListener(
      DEBUG_PREFS_CHANGED_EVENT,
      (next: DebugPrefs) => setDebugPrefs(next),
    );
    return () => prefsSub.remove();
  }, []);

  useEffect(() => {
    if (!debugPrefs.showSyncToast) {
      setSyncToastText(null);
      return undefined;
    }
    const toastSub = DeviceEventEmitter.addListener(
      DEBUG_SYNC_TOAST_EVENT,
      (msg: string) => {
        setSyncToastText(msg);
        if (syncToastTimerRef.current) clearTimeout(syncToastTimerRef.current);
        syncToastTimerRef.current = setTimeout(() => setSyncToastText(null), 4000);
      },
    );
    return () => {
      toastSub.remove();
      if (syncToastTimerRef.current) clearTimeout(syncToastTimerRef.current);
    };
  }, [debugPrefs.showSyncToast]);

  useEffect(() => {
    if (!debugPrefs.showPerfOverlay) return undefined;
    let frames = 0;
    let last = Date.now();
    let rafId = 0;
    const tick = () => {
      frames += 1;
      const now = Date.now();
      if (now - last >= 1000) {
        setFps(Math.round((frames * 1000) / (now - last)));
        frames = 0;
        last = now;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [debugPrefs.showPerfOverlay]);
  const networkRetriesRef = useRef({ count: 0, since: 0 });

  const activeUrl = urlChain[mirrorIndex] ?? '';

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      if (settingsVisible) {
        setSettingsVisible(false);
        return true;
      }
      if (canGoBack) {
        webViewRef.current?.goBack();
        return true;
      }
      return false;
    });

    return () => handler.remove();
  }, [canGoBack, settingsVisible]);

  useEffect(() => {
    const openExternalReturnUrl = (incomingUrl: string | null | undefined) => {
      if (
        incomingUrl &&
        /^https?:\/\/(www\.)?park-rater\.com/i.test(incomingUrl)
      ) {
        webViewRef.current?.loadUrl(incomingUrl);
      }
    };

    Linking.getInitialURL().then(openExternalReturnUrl).catch(() => {});
    const sub = Linking.addEventListener('url', event => {
      openExternalReturnUrl(event.url);
    });
    return () => sub.remove();
  }, []);

  const onNavigationStateChange = useCallback((state: WebViewNavigation) => {
    setCanGoBack(state.canGoBack);
    setCanGoForward(state.canGoForward);
    setLoading(state.loading ?? false);
    if (state.url) {
      setCurrentUrl(state.url);
      void updateDiscordRpcForUrl(state.url);
    }
  }, []);

  const onWebViewError = useCallback(
    (description: string) => {
      console.warn('[BrowserScreen] WebView error', description, 'on', activeUrl);
      // Le réseau a changé pendant le chargement (VPN DNS qui démarre, passage
      // Wi-Fi/4G) : le miroir n'y est pour rien, on recharge le même.
      const now = Date.now();
      const retries = networkRetriesRef.current;
      if (now - retries.since > NETWORK_RETRY_WINDOW_MS) {
        retries.count = 0;
        retries.since = now;
      }
      if (
        description.includes('ERR_NETWORK_CHANGED') &&
        retries.count < MAX_NETWORK_RETRIES
      ) {
        retries.count += 1;
        setTimeout(() => setLoadAttempt(n => n + 1), NETWORK_RETRY_DELAY_MS);
        return;
      }
      if (mirrorIndex + 1 < urlChain.length) {
        setMirrorIndex(i => i + 1);
      } else {
        setAllMirrorsFailed(true);
      }
    },
    [activeUrl, mirrorIndex, urlChain.length],
  );

  const closeSettings = useCallback(() => {
    setSettingsVisible(false);
  }, []);

  const onRetry = useCallback(async () => {
    setAllMirrorsFailed(false);
    setMirrorIndex(0);
    await refresh();
  }, [refresh]);

  if (isLoading || !config) {
    return (
      <View style={[styles.container, styles.centered, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color="#8b5cf6" />
      </View>
    );
  }

  if (allMirrorsFailed) {
    return <MirrorErrorScreen onRetry={onRetry} />;
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={[styles.webViewContainer, toolbarHidden && { paddingBottom: insets.bottom }]}>
        <WebViewBrowser
          key={`${activeUrl}#${loadAttempt}`}
          ref={webViewRef}
          url={activeUrl}
          onNavigationStateChange={onNavigationStateChange}
          onError={onWebViewError}
        />
      </View>

      {!toolbarHidden && (
        <View style={{ paddingBottom: insets.bottom }}>
          {Platform.OS === 'ios' ? (
            <IOSBrowserToolbar
              canGoBack={canGoBack}
              canGoForward={canGoForward}
              loading={loading}
              currentUrl={currentUrl}
              showUrlBar={uiPrefs.showUrlBar}
              showNavBar={uiPrefs.showNavBar}
              onGoBack={() => webViewRef.current?.goBack()}
              onGoForward={() => webViewRef.current?.goForward()}
              onReload={() => webViewRef.current?.reload()}
              onHome={() => webViewRef.current?.loadUrl(activeUrl)}
              onSettings={() => setSettingsVisible(true)}
            />
          ) : (
            <BrowserToolbar
              canGoBack={canGoBack}
              canGoForward={canGoForward}
              loading={loading}
              currentUrl={currentUrl}
              showUrlBar={uiPrefs.showUrlBar}
              showNavBar={uiPrefs.showNavBar}
              onGoBack={() => webViewRef.current?.goBack()}
              onGoForward={() => webViewRef.current?.goForward()}
              onReload={() => webViewRef.current?.reload()}
              onHome={() => webViewRef.current?.loadUrl(activeUrl)}
              onSettings={() => setSettingsVisible(true)}
            />
          )}
        </View>
      )}

      <Modal
        visible={settingsVisible}
        animationType="slide"
        onRequestClose={closeSettings}>
        <View style={[styles.modalContainer, { paddingTop: insets.top }]}>
          {Platform.OS === 'ios' ? (
            // Pas de surface en verre sous le bouton : Liquid Glass ne doit
            // pas s'empiler sur une autre couche de verre.
            <View style={styles.modalHeaderIOS}>
              <AppButton
                title="Fermer"
                compact
                accessibilityLabel="Fermer les paramètres"
                onPress={closeSettings}
                style={styles.closeButtonIOS}
              />
              <Text style={styles.modalTitle}>Paramètres</Text>
              <View style={styles.closeButtonIOS} />
            </View>
          ) : (
            <View style={styles.modalHeader}>
              <TouchableOpacity onPress={closeSettings} style={styles.closeButton}>
                <Text style={styles.closeText}>Fermer</Text>
              </TouchableOpacity>
              <Text style={styles.modalTitle}>Paramètres</Text>
              <View style={styles.closeButton} />
            </View>
          )}
          <SettingsScreen
            onVisitSite={() => {
              closeSettings();
              if (activeUrl) {
                webViewRef.current?.loadUrl(activeUrl);
              }
            }}
          />
        </View>
      </Modal>

      {navBarHidden && (
        <MiniPill
          onPress={() => setSettingsVisible(true)}
          onLongPress={() => {
            if (activeUrl) {
              webViewRef.current?.loadUrl(activeUrl);
            }
          }}
        />
      )}

      {debugPrefs.showPerfOverlay && (
        <View pointerEvents="none" style={[styles.perfPopup, { top: insets.top + 8 }]}>
          <Text style={styles.perfText}>
            PERF · {fps} FPS · {loading ? 'Chargement' : 'Prêt'}
          </Text>
        </View>
      )}

      {debugPrefs.showSyncToast && syncToastText && (
        <View pointerEvents="none" style={[styles.syncToast, { top: insets.top + 40 }]}>
          <Text style={styles.syncToastText}>{syncToastText}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#140406',
  },
  centered: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  webViewContainer: {
    flex: 1,
  },
  modalContainer: {
    flex: 1,
    backgroundColor: '#140406',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#22060a',
    borderBottomWidth: 1,
    borderBottomColor: '#450d14',
  },
  modalHeaderIOS: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    minHeight: 56,
  },
  modalTitle: {
    color: Platform.OS === 'ios' ? PlatformColor('labelColor') : '#ffffff',
    fontSize: 17,
    fontWeight: '600',
  },
  closeButton: {
    width: 60,
    minHeight: 44,
    justifyContent: 'center',
  },
  closeButtonIOS: {
    width: 100,
  },
  closeText: {
    color: Platform.OS === 'ios' ? PlatformColor('systemRedColor') : '#f87171',
    fontSize: 15,
    fontWeight: '500',
  },
  perfPopup: {
    position: 'absolute',
    left: 10,
    backgroundColor: 'rgba(20, 4, 6, 0.88)',
    borderColor: '#d4af37',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    zIndex: 20,
    elevation: 8,
  },
  perfText: {
    color: '#f3d27a',
    fontSize: 11,
    fontWeight: '700',
  },
  syncToast: {
    position: 'absolute',
    alignSelf: 'center',
    backgroundColor: 'rgba(143, 22, 33, 0.94)',
    borderColor: '#d4af37',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    zIndex: 21,
    elevation: 9,
  },
  syncToastText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
  },
});
