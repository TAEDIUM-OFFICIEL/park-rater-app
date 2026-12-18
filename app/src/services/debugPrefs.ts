import { DeviceEventEmitter } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const STORAGE_KEY = 'park_rater:debug_prefs_v1';
export const DEBUG_PREFS_CHANGED_EVENT = 'park_rater:debug_prefs_changed';
export const DEBUG_SYNC_TOAST_EVENT = 'park_rater:debug_sync_toast';

export type DebugPrefs = {
  showSyncToast: boolean;
  showPerfOverlay: boolean;
};

const DEFAULT_PREFS: DebugPrefs = {
  showSyncToast: false,
  showPerfOverlay: false,
};

export async function loadDebugPrefs(): Promise<DebugPrefs> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<DebugPrefs>;
    return {
      showSyncToast: Boolean(parsed.showSyncToast),
      showPerfOverlay: Boolean(parsed.showPerfOverlay),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export async function saveDebugPrefs(next: DebugPrefs): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  DeviceEventEmitter.emit(DEBUG_PREFS_CHANGED_EVENT, next);
}

export function emitDebugSyncToast(message: string): void {
  DeviceEventEmitter.emit(DEBUG_SYNC_TOAST_EVENT, message);
}
