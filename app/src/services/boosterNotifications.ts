import { Alert, DeviceEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { emitDebugSyncToast } from './debugPrefs';

const { BoosterNotificationModule } = NativeModules;

const STORAGE_KEY = 'park_rater:dual_timers_v2';
export const BOOSTER_TIMERS_CHANGED_EVENT = 'park_rater:timers_changed';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export type TimerId = 'parc' | 'booster';

export type SingleTimerState = {
  enabled: boolean;
  repeat24h: boolean;
  nextTriggerAt: number | null;
  lastSyncedAt: number | null;
  syncedFromPage?: boolean;
};

export type DualTimersState = {
  parc: SingleTimerState;
  booster: SingleTimerState;
};

const TIMER_META: Record<
  TimerId,
  {
    id: number;
    title: string;
    body: string;
    defaultHours: number;
    repeatHours: number;
    defaultRepeat: boolean;
  }
> = {
  parc: {
    id: 7001,
    title: 'Récolte Parc disponible !',
    body: 'Ta récolte de parc sur Park Rater est prête (cycle de 23h).',
    defaultHours: 23,
    repeatHours: 23,
    defaultRepeat: true,
  },
  booster: {
    id: 7002,
    title: 'Booster offert prêt !',
    body: "Ton booster de cartes offert sur Park Rater est disponible (1 toutes les 8h, max 2).",
    defaultHours: 8,
    repeatHours: 8,
    defaultRepeat: true,
  },
};

const DEFAULT_STATE: DualTimersState = {
  parc: {
    enabled: false,
    repeat24h: true,
    nextTriggerAt: null,
    lastSyncedAt: null,
    syncedFromPage: false,
  },
  booster: {
    enabled: false,
    repeat24h: true,
    nextTriggerAt: null,
    lastSyncedAt: null,
    syncedFromPage: false,
  },
};

export async function requestBoosterNotificationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  if (Number(Platform.Version) < 33) return true;

  const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
  if (await PermissionsAndroid.check(permission)) return true;

  const result = await PermissionsAndroid.request(permission, {
    title: 'Notifications Park Rater',
    message:
      'Autorise les notifications pour être prévenu de la récolte du parc et des boosters offerts.',
    buttonPositive: 'Autoriser',
    buttonNegative: 'Refuser',
  });
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

function advanceIfPast(timerId: TimerId, timer: SingleTimerState): SingleTimerState {
  if (!timer.enabled || !timer.nextTriggerAt) return timer;
  const now = Date.now();
  if (timer.nextTriggerAt > now) return timer;
  if (!timer.repeat24h) {
    return { ...timer, nextTriggerAt: null, syncedFromPage: false };
  }
  const intervalMs = TIMER_META[timerId].repeatHours * HOUR_MS;
  const elapsed = now - timer.nextTriggerAt;
  const steps = Math.floor(elapsed / intervalMs) + 1;
  return {
    ...timer,
    nextTriggerAt: timer.nextTriggerAt + steps * intervalMs,
    syncedFromPage: false,
  };
}

async function persistState(state: DualTimersState): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  DeviceEventEmitter.emit(BOOSTER_TIMERS_CHANGED_EVENT, state);
}

async function syncNativeTimer(timerId: TimerId, timer: SingleTimerState): Promise<void> {
  if (!BoosterNotificationModule) return;
  const meta = TIMER_META[timerId];
  if (timer.enabled && timer.nextTriggerAt && timer.nextTriggerAt > Date.now()) {
    await BoosterNotificationModule.scheduleNotification(
      meta.id,
      timer.nextTriggerAt,
      timer.repeat24h ? meta.repeatHours : 0,
      meta.title,
      meta.body,
    );
  } else {
    await BoosterNotificationModule.cancelNotification(meta.id);
  }
}

export async function loadDualTimersState(): Promise<DualTimersState> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<DualTimersState>;
    const normalize = (id: TimerId, rawTimer?: Partial<SingleTimerState>): SingleTimerState => ({
      enabled: Boolean(rawTimer?.enabled),
      repeat24h:
        typeof rawTimer?.repeat24h === 'boolean'
          ? rawTimer.repeat24h
          : TIMER_META[id].defaultRepeat,
      nextTriggerAt:
        typeof rawTimer?.nextTriggerAt === 'number' && Number.isFinite(rawTimer.nextTriggerAt)
          ? rawTimer.nextTriggerAt
          : null,
      lastSyncedAt:
        typeof rawTimer?.lastSyncedAt === 'number' && Number.isFinite(rawTimer.lastSyncedAt)
          ? rawTimer.lastSyncedAt
          : null,
      syncedFromPage: Boolean(rawTimer?.syncedFromPage),
    });

    const initial: DualTimersState = {
      parc: normalize('parc', parsed.parc),
      booster: normalize('booster', parsed.booster),
    };

    const next: DualTimersState = {
      parc: advanceIfPast('parc', initial.parc),
      booster: advanceIfPast('booster', initial.booster),
    };

    if (
      next.parc.nextTriggerAt !== initial.parc.nextTriggerAt ||
      next.booster.nextTriggerAt !== initial.booster.nextTriggerAt
    ) {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      await syncNativeTimer('parc', next.parc).catch(() => {});
      await syncNativeTimer('booster', next.booster).catch(() => {});
    }
    return next;
  } catch {
    return DEFAULT_STATE;
  }
}

export async function toggleTimerEnabled(
  current: DualTimersState,
  timerId: TimerId,
  enabled: boolean,
): Promise<{ granted: boolean; state: DualTimersState }> {
  if (!enabled) {
    const next: DualTimersState = {
      ...current,
      [timerId]: {
        ...current[timerId],
        enabled: false,
        nextTriggerAt: null,
        lastSyncedAt: null,
        syncedFromPage: false,
      },
    };
    await persistState(next);
    await syncNativeTimer(timerId, next[timerId]).catch(() => {});
    return { granted: true, state: next };
  }

  const granted = await requestBoosterNotificationPermission();
  if (!granted) {
    return { granted: false, state: current };
  }

  const defaultMs = TIMER_META[timerId].defaultHours * HOUR_MS;
  const existing = current[timerId].nextTriggerAt;
  const nextTriggerAt = existing && existing > Date.now() ? existing : Date.now() + defaultMs;

  const next: DualTimersState = {
    ...current,
    [timerId]: {
      ...current[timerId],
      enabled: true,
      nextTriggerAt,
      lastSyncedAt: null,
      syncedFromPage: false,
    },
  };
  await persistState(next);
  await syncNativeTimer(timerId, next[timerId]).catch(() => {});
  return { granted: true, state: next };
}

export async function toggleTimerRepeat24h(
  current: DualTimersState,
  timerId: TimerId,
  repeat24h: boolean,
): Promise<DualTimersState> {
  const next: DualTimersState = {
    ...current,
    [timerId]: {
      ...current[timerId],
      repeat24h,
    },
  };
  await persistState(next);
  await syncNativeTimer(timerId, next[timerId]).catch(() => {});
  return next;
}

export async function setTimerManualDuration(
  current: DualTimersState,
  timerId: TimerId,
  hours: number,
  minutes: number,
): Promise<{ granted: boolean; state: DualTimersState }> {
  const granted = await requestBoosterNotificationPermission();
  if (!granted) {
    return { granted: false, state: current };
  }

  const safeHours = Math.max(0, Math.min(99, Math.floor(hours)));
  const safeMinutes = Math.max(0, Math.min(59, Math.floor(minutes)));
  const totalMs = Math.max(MINUTE_MS, safeHours * HOUR_MS + safeMinutes * MINUTE_MS);

  const next: DualTimersState = {
    ...current,
    [timerId]: {
      ...current[timerId],
      enabled: true,
      nextTriggerAt: Date.now() + totalMs,
      lastSyncedAt: Date.now(),
      syncedFromPage: false,
    },
  };
  await persistState(next);
  await syncNativeTimer(timerId, next[timerId]).catch(() => {});
  return { granted: true, state: next };
}

/**
 * Syncs a timer automatically detected on the Park Rater web page.
 * Locks the registered time until it expires (now >= nextTriggerAt).
 */
export async function syncTimerFromPage(
  timerId: TimerId,
  remainingMs: number,
): Promise<void> {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return;
  const current = await loadDualTimersState();
  const timer = current[timerId];
  if (!timer.enabled) return;

  const now = Date.now();
  const existingTargetAt = timer.nextTriggerAt;

  // Lock: once synced from the page, do not re-register until the timer expires
  if (timer.syncedFromPage && existingTargetAt && existingTargetAt > now) {
    return;
  }

  const next: DualTimersState = {
    ...current,
    [timerId]: {
      ...timer,
      nextTriggerAt: now + remainingMs,
      lastSyncedAt: now,
      syncedFromPage: true,
    },
  };
  await persistState(next);
  await syncNativeTimer(timerId, next[timerId]).catch(() => {});
  const label = timerId === 'parc' ? 'Récolte Parc' : 'Booster offert';
  emitDebugSyncToast(`${label} enregistré : ${formatRemainingTime(now + remainingMs, now)}`);
}

export async function sendManualNotification(timerId: TimerId): Promise<void> {
  const meta = TIMER_META[timerId];
  const granted = await requestBoosterNotificationPermission();
  if (granted && BoosterNotificationModule?.showNow) {
    await BoosterNotificationModule.showNow(meta.id, meta.title, meta.body);
    return;
  }
  Alert.alert(meta.title, meta.body);
}

export function formatRemainingTime(nextTriggerAt: number | null, now = Date.now()): string {
  if (!nextTriggerAt) return 'Aucun minuteur actif';
  const diffMs = nextTriggerAt - now;
  if (diffMs <= 0) return 'Prêt maintenant !';
  const totalSeconds = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;
}
