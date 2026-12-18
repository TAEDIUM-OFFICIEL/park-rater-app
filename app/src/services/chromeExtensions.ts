import { DeviceEventEmitter, NativeModules } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const { ChromeExtensionModule } = NativeModules;

const BETA_UNLOCKED_KEY = 'park_rater:chrome_ext_beta_unlocked';
const EXTENSIONS_KEY = 'park_rater:chrome_extensions_v1';

export const CHROME_EXTENSIONS_CHANGED_EVENT = 'chrome_extensions:changed';
export const CHROME_EXTENSION_TEST_EVENT = 'chrome_extensions:test';

export type ChromeExtensionItem = {
  id: string;
  name: string;
  sourceType: 'url' | 'script';
  source: string;
  enabled: boolean;
  addedAt: number;
};

export async function isChromeExtensionsBetaUnlocked(): Promise<boolean> {
  try {
    const val = await AsyncStorage.getItem(BETA_UNLOCKED_KEY);
    return val === 'true';
  } catch {
    return false;
  }
}

export async function setChromeExtensionsBetaUnlocked(unlocked: boolean): Promise<void> {
  await AsyncStorage.setItem(BETA_UNLOCKED_KEY, unlocked ? 'true' : 'false');
}

export async function loadChromeExtensions(): Promise<ChromeExtensionItem[]> {
  try {
    const raw = await AsyncStorage.getItem(EXTENSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ChromeExtensionItem =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        (item.sourceType === 'url' || item.sourceType === 'script') &&
        typeof item.source === 'string' &&
        typeof item.enabled === 'boolean',
    );
  } catch {
    return [];
  }
}

export async function saveChromeExtensions(items: ChromeExtensionItem[]): Promise<void> {
  await AsyncStorage.setItem(EXTENSIONS_KEY, JSON.stringify(items));
  DeviceEventEmitter.emit(CHROME_EXTENSIONS_CHANGED_EVENT, items);
}

const CHROME_POLYFILL_JS = `
(function() {
  if (!window.chrome) window.chrome = {};
  var PREFIX = '__chrome_ext_store__:';
  var changeListeners = [];
  var messageListeners = [];

  function readAll() {
    var out = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PREFIX) === 0) {
          var realKey = k.slice(PREFIX.length);
          try { out[realKey] = JSON.parse(localStorage.getItem(k)); } catch (e) {}
        }
      }
    } catch (e) {}
    return out;
  }

  function makeStorageArea(areaName) {
    return {
      get: function(keys, cb) {
        var all = readAll();
        var res = {};
        if (keys == null) {
          res = all;
        } else if (typeof keys === 'string') {
          if (keys in all) res[keys] = all[keys];
        } else if (Array.isArray(keys)) {
          for (var i = 0; i < keys.length; i++) {
            var k = keys[i];
            if (k in all) res[k] = all[k];
          }
        } else if (typeof keys === 'object') {
          for (var k in keys) {
            if (Object.prototype.hasOwnProperty.call(keys, k)) {
              res[k] = (k in all) ? all[k] : keys[k];
            }
          }
        }
        if (typeof cb === 'function') cb(res);
        return Promise.resolve(res);
      },
      set: function(items, cb) {
        var changes = {};
        var all = readAll();
        if (items && typeof items === 'object') {
          for (var k in items) {
            if (Object.prototype.hasOwnProperty.call(items, k)) {
              var oldVal = all[k];
              var newVal = items[k];
              try { localStorage.setItem(PREFIX + k, JSON.stringify(newVal)); } catch (e) {}
              changes[k] = { oldValue: oldVal, newValue: newVal };
            }
          }
        }
        for (var i = 0; i < changeListeners.length; i++) {
          try { changeListeners[i](changes, areaName); } catch (e) {}
        }
        if (typeof cb === 'function') cb();
        return Promise.resolve();
      },
      remove: function(keys, cb) {
        var list = Array.isArray(keys) ? keys : [keys];
        for (var i = 0; i < list.length; i++) {
          try { localStorage.removeItem(PREFIX + list[i]); } catch (e) {}
        }
        if (typeof cb === 'function') cb();
        return Promise.resolve();
      },
      clear: function(cb) {
        try {
          var toDel = [];
          for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            if (k && k.indexOf(PREFIX) === 0) toDel.push(k);
          }
          for (var j = 0; j < toDel.length; j++) localStorage.removeItem(toDel[j]);
        } catch (e) {}
        if (typeof cb === 'function') cb();
        return Promise.resolve();
      }
    };
  }

  if (!window.chrome.storage) {
    var localArea = makeStorageArea('local');
    window.chrome.storage = {
      local: localArea,
      sync: localArea,
      session: localArea,
      onChanged: {
        addListener: function(fn) { if (typeof fn === 'function') changeListeners.push(fn); },
        removeListener: function(fn) {
          changeListeners = changeListeners.filter(function(f) { return f !== fn; });
        },
        hasListener: function(fn) { return changeListeners.indexOf(fn) !== -1; }
      }
    };
  }

  if (!window.chrome.runtime) {
    window.chrome.runtime = {
      id: 'parkrater-beta-extension',
      lastError: null,
      getURL: function(p) { return p || ''; },
      getManifest: function() { return { name: 'ParkRater Extension', version: '1.0' }; },
      sendMessage: function(msg, cb) {
        return new Promise(function(resolve) {
          var settled = false;
          function done(resp) {
            if (settled) return;
            settled = true;
            if (typeof cb === 'function') {
              try { cb(resp); } catch (e) {}
            }
            resolve(resp);
          }
          var keptAsync = false;
          for (var i = 0; i < messageListeners.length; i++) {
            try {
              var ret = messageListeners[i](msg, { id: 'parkrater-beta-extension' }, done);
              if (ret === true) keptAsync = true;
            } catch (e) {}
          }
          if (!keptAsync) {
            setTimeout(function() { done(undefined); }, 0);
          }
        });
      },
      onMessage: {
        addListener: function(fn) { if (typeof fn === 'function') messageListeners.push(fn); },
        removeListener: function(fn) {
          messageListeners = messageListeners.filter(function(f) { return f !== fn; });
        },
        hasListener: function(fn) { return messageListeners.indexOf(fn) !== -1; }
      }
    };
  }
})();
`;

export function buildSingleExtensionSnippet(ext: ChromeExtensionItem): string {
  const safeName = JSON.stringify(ext.name);
  if (ext.sourceType === 'url') {
    const safeUrl = JSON.stringify(ext.source.trim());
    return `${CHROME_POLYFILL_JS}
(function() {
  try {
    var s = document.createElement('script');
    s.src = ${safeUrl};
    s.async = true;
    s.dataset.chromeExtBeta = ${safeName};
    (document.head || document.documentElement).appendChild(s);
    console.log('[ChromeExt Beta] Loaded URL:', ${safeName});
  } catch (e) {
    console.warn('[ChromeExt Beta] Failed:', ${safeName}, e);
  }
})();`;
  }

  return `${CHROME_POLYFILL_JS}
(function() {
  try {
    ${ext.source}
    console.log('[ChromeExt Beta] Executed:', ${safeName});
  } catch (e) {
    console.warn('[ChromeExt Beta] Failed:', ${safeName}, e);
  }
})();`;
}

export function buildChromeExtensionsInjectionScript(items: ChromeExtensionItem[]): string {
  const enabled = items.filter(item => item.enabled && item.source.trim().length > 0);
  if (enabled.length === 0) return '';
  return enabled.map(buildSingleExtensionSnippet).join('\n');
}

export function triggerExtensionTest(ext: ChromeExtensionItem): void {
  DeviceEventEmitter.emit(CHROME_EXTENSION_TEST_EVENT, ext);
}

export type PickedExtensionFolder = {
  name: string;
  version: string;
  jsCode: string;
  jsCount: number;
  cssCount: number;
};

export async function pickChromeExtensionFolder(): Promise<PickedExtensionFolder | null> {
  if (!ChromeExtensionModule?.pickExtensionFolder) {
    throw new Error("L'import de dossier d'extension est disponible uniquement sur Android.");
  }
  const result = await ChromeExtensionModule.pickExtensionFolder();
  return result ?? null;
}
