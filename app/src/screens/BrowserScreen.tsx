import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  BackHandler,
  Platform,
  Modal,
  ActivityIndicator,
  DeviceEventEmitter,
  Linking,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { WebViewNavigation } from 'react-native-webview';

import WebViewBrowser, { type WebViewBrowserRef } from '../components/WebViewBrowser';
import BrowserToolbar from '../components/BrowserToolbar';
import IOSBrowserToolbar from '../components/ios/IOSBrowserToolbar';
import MiniPill from '../components/MiniPill';
import MirrorErrorScreen from '../components/MirrorErrorScreen';
import { useBrowserUIPrefs } from '../hooks/useBrowserUIPrefs';
import { useAddress } from '../context/AddressContext';
import SettingsScreen, { type SettingsScreenRef } from './SettingsScreen';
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
  const settingsRef = useRef<SettingsScreenRef>(null);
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
        if (!settingsRef.current?.handleBackPress()) {
          setSettingsVisible(false);
        }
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
        <ActivityIndicator size="large" color="#F3D27A" />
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
        onRequestClose={() => {
          if (!settingsRef.current?.handleBackPress()) {
            closeSettings();
          }
        }}>
        <View style={[styles.modalContainer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <SettingsScreen
            ref={settingsRef}
            onClose={closeSettings}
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
    backgroundColor: '#2C070F',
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
    backgroundColor: '#2C070F',
  },
  perfPopup: {
    position: 'absolute',
    left: 10,
    backgroundColor: 'rgba(44, 7, 15, 0.92)',
    borderColor: '#E2C255',
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 4,
    zIndex: 20,
    elevation: 8,
  },
  perfText: {
    color: '#E2C255',
    fontSize: 11,
    fontWeight: '700',
  },
  syncToast: {
    position: 'absolute',
    alignSelf: 'center',
    backgroundColor: 'rgba(60, 10, 19, 0.96)',
    borderColor: '#E2C255',
    borderWidth: 1,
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
