import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Linking, Platform, DeviceEventEmitter } from 'react-native';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import type {
  WebViewErrorEvent,
  WebViewMessageEvent,
  WebViewOpenWindowEvent,
} from 'react-native-webview/lib/WebViewTypes';
import { CONFIG } from '../config';
import {
  type ChromeExtensionItem,
  CHROME_EXTENSIONS_CHANGED_EVENT,
  CHROME_EXTENSION_TEST_EVENT,
  buildChromeExtensionsInjectionScript,
  buildSingleExtensionSnippet,
  loadChromeExtensions,
} from '../services/chromeExtensions';
import { syncTimerFromPage } from '../services/boosterNotifications';
import { updateDiscordRpcForUrl } from '../services/discordRpc';

export interface WebViewBrowserRef {
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  loadUrl: (url: string) => void;
  injectJavaScript: (script: string) => void;
}

interface WebViewBrowserProps {
  url: string;
  onNavigationStateChange?: (state: WebViewNavigation) => void;
  onError?: (error: string) => void;
}

function isUsableHttpUrl(value: unknown): value is string {
  return (
    typeof value === 'string'
    && value.length > 0
    && !/[\u0000-\u0020\\]/.test(value)
    && /^https?:\/\/[^/?#]+(?:[/?#]|$)/i.test(value)
  );
}

function isParkRaterHost(host: string): boolean {
  return host === 'park-rater.com' || host.endsWith('.park-rater.com');
}

const PARK_RATER_TIMER_OBSERVER_JS = `
(function() {
  if (window.__parkRaterTimerObserverInstalled) return;
  window.__parkRaterTimerObserverInstalled = true;

  function postTimer(timerId, remainingMs) {
    if (!remainingMs || remainingMs <= 0) return;
    if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
      try {
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'PARK_RATER_TIMER_SYNC',
          timerId: timerId,
          remainingMs: Math.round(remainingMs)
        }));
      } catch (e) {}
    }
  }

  function parseHm(hoursStr, minsStr) {
    var h = parseInt(hoursStr || '0', 10) || 0;
    var m = parseInt(minsStr || '0', 10) || 0;
    return (h * 60 + m) * 60 * 1000;
  }

  function parseTextDuration(txt) {
    if (!txt) return 0;
    var hm = txt.match(/(\\d+)\\s*h(?:\\s*(\\d+)\\s*(?:min|m)?)?/i);
    if (hm) return parseHm(hm[1], hm[2]);
    var minOnly = txt.match(/(\\d+)\\s*(?:min|m)\\b/i);
    if (minOnly) return parseHm('0', minOnly[1]);
    return 0;
  }

  function getParisMidnightRemainingMs() {
    try {
      var parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Paris',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      }).formatToParts(new Date());
      var map = {};
      for (var i = 0; i < parts.length; i++) map[parts[i].type] = Number(parts[i].value);
      var secs = (map.hour % 24) * 3600 + (map.minute || 0) * 60 + (map.second || 0);
      var rem = 24 * 3600 - secs;
      return rem > 0 ? rem * 1000 : 0;
    } catch (e) {
      return 0;
    }
  }

  function inspectApiPayload(data) {
    try {
      if (!data || typeof data !== 'object') return;
      var st = data.state || (data.data && data.data.state) || data;
      if (st && typeof st.freeNextAt === 'number') {
        var nowRef = typeof st.serverNow === 'number' ? st.serverNow : Date.now();
        var remBooster = st.freeNextAt - nowRef;
        if (remBooster > 0) postTimer('booster', remBooster);
      }
      var ecoState = data.ecoState || (data.data && data.data.ecoState);
      var harvest = data.harvest || (data.data && data.data.harvest);
      if (ecoState && ecoState.harvestedToday === true && (!harvest || (harvest.remaining || 0) <= 0)) {
        var remParc = getParisMidnightRemainingMs();
        if (remParc > 0) postTimer('parc', remParc);
      }
    } catch (e) {}
  }

  // Hook fetch
  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch;
    window.fetch = function() {
      return origFetch.apply(this, arguments).then(function(resp) {
        try {
          var ct = resp && resp.headers && resp.headers.get ? (resp.headers.get('content-type') || '') : '';
          if (ct.indexOf('json') !== -1) {
            resp.clone().json().then(inspectApiPayload).catch(function() {});
          }
        } catch (e) {}
        return resp;
      });
    };
  }

  // Hook XMLHttpRequest (axios)
  if (typeof XMLHttpRequest !== 'undefined') {
    var origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function() {
      this.addEventListener('load', function() {
        try {
          if (this.responseType === '' || this.responseType === 'text') {
            var txt = this.responseText;
            if (txt && (txt.indexOf('freeNextAt') !== -1 || txt.indexOf('harvestedToday') !== -1)) {
              inspectApiPayload(JSON.parse(txt));
            }
          } else if (this.responseType === 'json' && this.response) {
            inspectApiPayload(this.response);
          }
        } catch (e) {}
      });
      return origSend.apply(this, arguments);
    };
  }

  var lastUrl = '';
  var lastTextScanAt = 0;

  function notifyUrlChange() {
    try {
      if (window.location && window.location.href && window.location.href !== lastUrl) {
        lastUrl = window.location.href;
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          try {
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'PARK_RATER_URL_CHANGE',
              url: lastUrl
            }));
          } catch (e) {}
        }
      }
    } catch (e) {}
  }

  function scanTimers() {
    try {
      notifyUrlChange();
      if (!lastUrl || lastUrl.toLowerCase().indexOf('/tcg') === -1) return;

      var foundParc = false;
      var foundBooster = false;

      // 1) Direct CSS selectors on park-rater.com (no synchronous layout reflow)
      var parcNodes = document.querySelectorAll('.tp-harvested-long, .tp-harvested-short, .tp-recette-next, [data-tuto="harvested"]');
      for (var i = 0; i < parcNodes.length; i++) {
        var pTxt = parcNodes[i].textContent || '';
        var pMs = parseTextDuration(pTxt);
        if (pMs > 0) {
          postTimer('parc', pMs);
          foundParc = true;
          break;
        }
      }

      var shopNodes = document.querySelectorAll('[data-tuto="shop-next"], .tp-shop-next[data-tuto="shop-next"]');
      for (var j = 0; j < shopNodes.length; j++) {
        var sTxt = shopNodes[j].textContent || '';
        var sMs = parseTextDuration(sTxt);
        if (sMs > 0) {
          postTimer('booster', sMs);
          foundBooster = true;
          break;
        }
      }

      if (foundParc && foundBooster) return;

      var nowMs = Date.now();
      if (nowMs - lastTextScanAt < 2500) return;
      lastTextScanAt = nowMs;

      // 2) Fallback on textContent (avoids synchronous layout reflow from innerText)
      var text = (document.body && document.body.textContent) ? document.body.textContent : '';
      if (!text) return;

      if (!foundParc) {
        var parcHm = text.match(/prochaine(?:\\s+r[ée]colte)?\\s+dans\\s+(\\d+)\\s*h(?:\\s*(\\d+)\\s*(?:min|m)?)?/i);
        var parcMin = !parcHm && text.match(/prochaine(?:\\s+r[ée]colte)?\\s+dans\\s+(\\d+)\\s*(?:min|m)\\b/i);
        if (parcHm) postTimer('parc', parseHm(parcHm[1], parcHm[2]));
        else if (parcMin) postTimer('parc', parseHm('0', parcMin[1]));
      }

      if (!foundBooster) {
        var boosterHm = text.match(/(?:Prochain\\s+booster\\s+)?[Oo]ffert\\s+dans\\s+(\\d+)\\s*h(?:\\s*(\\d+)\\s*(?:min|m)?)?/);
        var boosterMin = !boosterHm && text.match(/(?:Prochain\\s+booster\\s+)?[Oo]ffert\\s+dans\\s+(\\d+)\\s*(?:min|m)\\b/);
        if (boosterHm) postTimer('booster', parseHm(boosterHm[1], boosterHm[2]));
        else if (boosterMin) postTimer('booster', parseHm('0', boosterMin[1]));
      }
    } catch (e) {}
  }

  var debounceTimer = null;
  function scheduleScan() {
    notifyUrlChange();
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(scanTimers, 450);
  }

  try {
    var origPush = history.pushState;
    if (typeof origPush === 'function') {
      history.pushState = function() {
        var res = origPush.apply(this, arguments);
        scheduleScan();
        return res;
      };
    }
    var origReplace = history.replaceState;
    if (typeof origReplace === 'function') {
      history.replaceState = function() {
        var res = origReplace.apply(this, arguments);
        scheduleScan();
        return res;
      };
    }
    window.addEventListener('popstate', scheduleScan);
    window.addEventListener('hashchange', scheduleScan);
  } catch (e) {}

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scheduleScan);
  } else {
    scanTimers();
  }
  setInterval(scanTimers, 4000);
  document.addEventListener('click', scheduleScan, true);
  if (typeof MutationObserver !== 'undefined' && document.documentElement) {
    new MutationObserver(scheduleScan).observe(document.documentElement, {
      childList: true,
      subtree: true
    });
  }
})();
`;

const MIRROR_DOWN_STATUSES = new Set([
  500, 502, 504, 520, 521, 522, 523, 524, 525, 526, 530,
]);

const WebViewBrowser = forwardRef<WebViewBrowserRef, WebViewBrowserProps>(
  ({ url, onNavigationStateChange, onError }, ref) => {
    const webViewRef = useRef<WebView>(null);
    const topLevelUrlRef = useRef(url);

    React.useEffect(() => {
      topLevelUrlRef.current = url;
    }, [url]);

    useImperativeHandle(ref, () => ({
      goBack: () => {
        webViewRef.current?.goBack();
      },
      goForward: () => {
        webViewRef.current?.goForward();
      },
      reload: () => {
        webViewRef.current?.reload();
      },
      loadUrl: (newUrl: string) => {
        webViewRef.current?.injectJavaScript(
          `window.location.href = ${JSON.stringify(newUrl)}; true;`,
        );
      },
      injectJavaScript: (script: string) => {
        webViewRef.current?.injectJavaScript(script);
      },
    }));

    const onMessage = useCallback((event: WebViewMessageEvent) => {
      try {
        const parsed = JSON.parse(event.nativeEvent.data);
        if (
          parsed &&
          parsed.type === 'PARK_RATER_TIMER_SYNC' &&
          (parsed.timerId === 'parc' || parsed.timerId === 'booster') &&
          typeof parsed.remainingMs === 'number'
        ) {
          void syncTimerFromPage(parsed.timerId, parsed.remainingMs);
          return;
        }
        if (
          parsed &&
          parsed.type === 'PARK_RATER_URL_CHANGE' &&
          typeof parsed.url === 'string'
        ) {
          void updateDiscordRpcForUrl(parsed.url);
          return;
        }
      } catch {
        // Ignore non-JSON messages from page
      }
    }, []);

    const onOpenWindow = useCallback((event: WebViewOpenWindowEvent) => {
      const targetUrl = event.nativeEvent.targetUrl;
      if (!isUsableHttpUrl(targetUrl)) return;
      try {
        const host = new URL(targetUrl).hostname.toLowerCase();
        if (isParkRaterHost(host)) {
          webViewRef.current?.injectJavaScript(
            `window.location.href = ${JSON.stringify(targetUrl)}; true;`,
          );
          return;
        }
      } catch {
        return;
      }
      Linking.openURL(targetUrl).catch(() => {});
    }, []);

    const onHttpError = useCallback(
      (event: any) => {
        if (!MIRROR_DOWN_STATUSES.has(event.nativeEvent.statusCode)) return;
        onError?.(
          `HTTP ${event.nativeEvent.statusCode}: ${event.nativeEvent.url}`,
        );
      },
      [onError],
    );

    const onWebViewError = useCallback(
      (event: WebViewErrorEvent) => {
        onError?.(event.nativeEvent.description);
      },
      [onError],
    );

    const injectedJS = useMemo(
      () => `${PARK_RATER_TIMER_OBSERVER_JS}\ntrue;`,
      [],
    );

    const [chromeExtensions, setChromeExtensions] = useState<ChromeExtensionItem[]>([]);
    useEffect(() => {
      loadChromeExtensions().then(setChromeExtensions).catch(() => {});
      const changedSub = DeviceEventEmitter.addListener(
        CHROME_EXTENSIONS_CHANGED_EVENT,
        (next: ChromeExtensionItem[]) => {
          setChromeExtensions(next);
        },
      );
      const testSub = DeviceEventEmitter.addListener(
        CHROME_EXTENSION_TEST_EVENT,
        (ext: ChromeExtensionItem) => {
          const snippet = buildSingleExtensionSnippet(ext);
          webViewRef.current?.injectJavaScript(`${snippet}\ntrue;`);
        },
      );
      return () => {
        changedSub.remove();
        testSub.remove();
      };
    }, []);

    const onLoadEnd = useCallback(() => {
      const script = buildChromeExtensionsInjectionScript(chromeExtensions);
      if (script) {
        webViewRef.current?.injectJavaScript(`${script}\ntrue;`);
      }
    }, [chromeExtensions]);

    // Sur iOS, laisser WKWebView annoncer la version réelle de WebKit et de
    // l'appareil : un User-Agent Safari figé peut perturber Turnstile.
    const userAgent = Platform.OS === 'ios' ? undefined : CONFIG.USER_AGENT;

    return (
      <WebView
        ref={webViewRef}
        source={{ uri: url }}
        style={{ flex: 1, backgroundColor: '#140406' }}
        // Injection de l'observateur avant le chargement
        injectedJavaScriptBeforeContentLoaded={injectedJS}
        injectedJavaScriptBeforeContentLoadedForMainFrameOnly={true}
        onMessage={onMessage}
        onShouldStartLoadWithRequest={(request) => {
          const reqUrl = request.url || '';
          if (isUsableHttpUrl(reqUrl)) {
            try {
              const host = new URL(reqUrl).hostname.toLowerCase();
              if (isParkRaterHost(host)) {
                topLevelUrlRef.current = reqUrl;
              }
            } catch {}
          }
          return true;
        }}
        // Navigation
        onNavigationStateChange={onNavigationStateChange}
        onLoadEnd={onLoadEnd}
        // Popups OAuth (Google) ouverts dans un Dialog natif conservant window.opener ;
        // les liens externes non-auth sont renvoyés vers onOpenWindow -> navigateur.
        setSupportMultipleWindows={true}
        onOpenWindow={onOpenWindow}
        // Récupération automatique si Android/iOS suspend ou tue le rendu en arrière-plan
        onRenderProcessGone={() => {
          webViewRef.current?.reload();
        }}
        onContentProcessDidTerminate={() => {
          webViewRef.current?.reload();
        }}
        // Errors
        onError={onWebViewError}
        onHttpError={onHttpError}
        // Config
        userAgent={userAgent}
        javaScriptEnabled={true}
        domStorageEnabled={true}
        mediaPlaybackRequiresUserAction={false}
        allowsInlineMediaPlayback={true}
        allowsFullscreenVideo={true}
        allowsBackForwardNavigationGestures={true}
        originWhitelist={['https://*', 'http://*', 'about:srcdoc']}
        // Cache
        cacheEnabled={true}
        // Désactive le zoom pour un rendu app-like
        scalesPageToFit={true}
        // Android
        overScrollMode="never"
        thirdPartyCookiesEnabled={true}
        // iOS
        sharedCookiesEnabled={true}
        contentMode="mobile"
      />
    );
  },
);

WebViewBrowser.displayName = 'WebViewBrowser';
export default WebViewBrowser;
