import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { requestBoosterNotificationPermission } from './boosterNotifications';

const { DiscordRpcModule } = NativeModules;

const STORAGE_KEY = 'park_rater:discord_rpc_v1';
const SITE_ORIGIN = 'https://www.park-rater.com';
const DISCORD_INVITE_URL = 'https://discord.gg/hTWqTmttD4';
export const DEFAULT_DISCORD_APPLICATION_ID: string =
  DiscordRpcModule?.defaultApplicationId ??
  DiscordRpcModule?.getConstants?.()?.defaultApplicationId ??
  '';

export type DiscordRpcConfig = {
  enabled: boolean;
  keepInBackground: boolean;
  debugMode: boolean;
  activityName: string;
  details: string;
  applicationId: string;
};

export type DiscordRpcStatus = {
  running: boolean;
  connected: boolean;
  hasSession: boolean;
  username: string | null;
  error: string | null;
  warning: string | null;
  sdkState: string;
  debugLogs: string[];
};

export type DiscordPresencePayload = {
  name: string;
  details: string;
  state: string;
  largeImage: string;
  largeText: string;
  smallImage: string;
  smallText: string;
  btn1Label: string;
  btn1Url: string;
  btn2Label: string;
  btn2Url: string;
};

export const DEFAULT_DISCORD_RPC_CONFIG: DiscordRpcConfig = {
  enabled: false,
  keepInBackground: true,
  debugMode: false,
  activityName: 'Park Rater',
  details: 'Joue au TCG · On vous conseille aussi !',
  applicationId: DEFAULT_DISCORD_APPLICATION_ID,
};

let lastKnownUrl = 'https://www.park-rater.com/tcg/parc';
let lastSentPresenceKey = '';

function normalizeParkRaterUrl(rawUrl: string): { path: string; fullUrl: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return { path: '/', fullUrl: SITE_ORIGIN };
  const match = trimmed.match(/^https?:\/\/[^/?#]+(\/[^#]*)?/i);
  const pathAndQuery = match ? match[1] || '/' : '/';
  const pathOnly = pathAndQuery.split('?')[0].toLowerCase();
  const normalizedPath = pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`;
  return {
    path: pathOnly,
    fullUrl: `${SITE_ORIGIN}${normalizedPath}`,
  };
}

export function describeParkRaterUrl(url: string): string {
  const lower = (url || '').toLowerCase();
  if (lower.includes('/tcg/parc')) return 'Gère son parc TCG';
  if (lower.includes('/tcg/boutique')) return 'Dans la boutique boosters';
  if (lower.includes('/tcg/ouverture')) return 'Ouvre un booster !';
  if (lower.includes('/tcg/collection')) return 'Consulte sa collection';
  if (lower.includes('/tcg/marche')) return 'Sur le marché TCG';
  if (lower.includes('/tcg/bourse')) return 'Fait des échanges';
  if (lower.includes('/tcg/defis')) return 'Relève des défis TCG';
  if (lower.includes('/tcg/social')) return "Visite d'autres parcs";
  if (lower.includes('/tcg/autocollants')) return 'Boutique autocollants';
  if (lower.includes('/tcg')) return 'Joue au TCG Park Rater';
  if (lower.includes('/games') || lower.includes('/mini-jeux') || lower.includes('/jeux')) {
    return 'Arriverez-vous à le battre ?';
  }
  return 'Tu connais pas ? Rejoins-nous !';
}

export function buildDiscordPresenceForUrl(
  url: string,
  config: DiscordRpcConfig,
): DiscordPresencePayload {
  const { path, fullUrl } = normalizeParkRaterUrl(url);
  const name = config.activityName.trim() || DEFAULT_DISCORD_RPC_CONFIG.activityName;

  // 1. Section TCG (/tcg ou /tcg/...)
  if (path === '/tcg' || path.startsWith('/tcg/')) {
    return {
      name,
      details: 'Joue au TCG · On vous conseille aussi !',
      state: describeParkRaterUrl(path),
      largeImage: 'tcg',
      largeText: 'Park Rater TCG',
      smallImage: 'logo',
      smallText: 'Park Rater',
      btn1Label: 'Faire mon parc',
      btn1Url: fullUrl,
      btn2Label: 'Rejoindre notre Discord',
      btn2Url: DISCORD_INVITE_URL,
    };
  }

  // 2. Section Mini-jeux (/games, /mini-jeux, /jeux)
  if (
    path === '/games' ||
    path.startsWith('/games/') ||
    path.includes('/mini-jeux') ||
    path.includes('/jeux')
  ) {
    return {
      name,
      details: 'Fait des mini-jeux',
      state: 'Arriverez-vous à le battre ?',
      largeImage: 'games',
      largeText: 'Mini-jeux Park Rater',
      smallImage: 'logo',
      smallText: 'Park Rater',
      btn1Label: 'Joue aux jeux !',
      btn1Url: fullUrl,
      btn2Label: 'Rejoindre notre Discord',
      btn2Url: DISCORD_INVITE_URL,
    };
  }

  // 3. Navigation générale sur Park Rater
  return {
    name,
    details: 'Navigue sur Park Rater',
    state: 'Tu connais pas ? Rejoins-nous !',
    largeImage: 'logo',
    largeText: 'Park Rater',
    smallImage: '',
    smallText: '',
    btn1Label: 'Visiter le site',
    btn1Url: SITE_ORIGIN,
    btn2Label: 'Rejoindre notre Discord',
    btn2Url: DISCORD_INVITE_URL,
  };
}

export async function loadDiscordRpcConfig(): Promise<DiscordRpcConfig> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_DISCORD_RPC_CONFIG;
    const parsed = JSON.parse(raw) as Partial<DiscordRpcConfig>;
    const rawAppId = typeof parsed.applicationId === 'string' ? parsed.applicationId.trim() : '';
    const appId = /^\d{17,21}$/.test(rawAppId) ? rawAppId : DEFAULT_DISCORD_APPLICATION_ID;
    return {
      enabled: Boolean(parsed.enabled),
      keepInBackground:
        typeof parsed.keepInBackground === 'boolean' ? parsed.keepInBackground : true,
      debugMode: Boolean(parsed.debugMode),
      activityName:
        typeof parsed.activityName === 'string' && parsed.activityName.trim()
          ? parsed.activityName
          : DEFAULT_DISCORD_RPC_CONFIG.activityName,
      details:
        typeof parsed.details === 'string' && parsed.details.trim()
          ? parsed.details
          : DEFAULT_DISCORD_RPC_CONFIG.details,
      applicationId: appId,
    };
  } catch {
    return DEFAULT_DISCORD_RPC_CONFIG;
  }
}

export async function saveDiscordRpcConfig(config: DiscordRpcConfig): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(config));
}

export async function authorizeDiscordSocial(applicationId?: string): Promise<boolean> {
  if (Platform.OS !== 'android' || !DiscordRpcModule?.authorize) return false;
  const cleanId =
    applicationId && /^\d{17,21}$/.test(applicationId.trim())
      ? applicationId.trim()
      : DEFAULT_DISCORD_APPLICATION_ID;
  return Boolean(await DiscordRpcModule.authorize(cleanId));
}

export async function logoutDiscordSocial(): Promise<void> {
  lastSentPresenceKey = '';
  if (Platform.OS !== 'android' || !DiscordRpcModule?.logout) return;
  await DiscordRpcModule.logout().catch(() => {});
}

export async function setDiscordDebugEnabled(enabled: boolean): Promise<void> {
  if (Platform.OS !== 'android' || !DiscordRpcModule?.setDebugEnabled) return;
  await DiscordRpcModule.setDebugEnabled(enabled).catch(() => {});
}

export async function clearDiscordDebugLogs(): Promise<void> {
  if (Platform.OS !== 'android' || !DiscordRpcModule?.clearDebugLogs) return;
  await DiscordRpcModule.clearDebugLogs().catch(() => {});
}

export async function startOrSyncDiscordRpc(
  config: DiscordRpcConfig,
  currentUrl?: string,
): Promise<boolean> {
  if (currentUrl) {
    lastKnownUrl = currentUrl;
  }
  if (Platform.OS !== 'android' || !DiscordRpcModule) return false;

  if (!config.enabled) {
    lastSentPresenceKey = '';
    await DiscordRpcModule.stop().catch(() => {});
    return false;
  }

  const status = await getDiscordRpcStatus();
  if (!status.hasSession) {
    return false;
  }

  await requestBoosterNotificationPermission().catch(() => true);

  const appId = /^\d{17,21}$/.test(config.applicationId.trim())
    ? config.applicationId.trim()
    : DEFAULT_DISCORD_APPLICATION_ID;
  const payload = buildDiscordPresenceForUrl(lastKnownUrl, config);
  lastSentPresenceKey = JSON.stringify(payload);

  await DiscordRpcModule.start(appId, payload);
  return true;
}

export async function updateDiscordRpcForUrl(url?: string): Promise<void> {
  if (url) lastKnownUrl = url;
  if (Platform.OS !== 'android' || !DiscordRpcModule) return;
  const config = await loadDiscordRpcConfig();
  if (!config.enabled) return;
  const payload = buildDiscordPresenceForUrl(lastKnownUrl, config);
  const key = JSON.stringify(payload);
  if (key === lastSentPresenceKey) return;
  lastSentPresenceKey = key;
  await DiscordRpcModule.updatePresence(payload).catch(() => {});
}

export async function stopDiscordRpc(): Promise<void> {
  lastSentPresenceKey = '';
  if (Platform.OS !== 'android' || !DiscordRpcModule) return;
  await DiscordRpcModule.stop().catch(() => {});
}

export async function getDiscordRpcStatus(): Promise<DiscordRpcStatus> {
  if (Platform.OS !== 'android' || !DiscordRpcModule?.getStatus) {
    return {
      running: false,
      connected: false,
      hasSession: false,
      username: null,
      error: null,
      warning: null,
      sdkState: 'Disconnected',
      debugLogs: [],
    };
  }
  try {
    const raw = await DiscordRpcModule.getStatus();
    return {
      running: Boolean(raw?.running),
      connected: Boolean(raw?.connected),
      hasSession: Boolean(raw?.hasSession),
      username: typeof raw?.username === 'string' ? raw.username : null,
      error: typeof raw?.error === 'string' ? raw.error : null,
      warning: typeof raw?.warning === 'string' ? raw.warning : null,
      sdkState: typeof raw?.sdkState === 'string' ? raw.sdkState : 'Disconnected',
      debugLogs: Array.isArray(raw?.debugLogs) ? raw.debugLogs : [],
    };
  } catch {
    return {
      running: false,
      connected: false,
      hasSession: false,
      username: null,
      error: null,
      warning: null,
      sdkState: 'Disconnected',
      debugLogs: [],
    };
  }
}

export function subscribeDiscordRpcStatus(
  onStatus: (status: DiscordRpcStatus) => void,
): () => void {
  if (Platform.OS !== 'android' || !DiscordRpcModule) {
    return () => {};
  }
  const emitter = new NativeEventEmitter(DiscordRpcModule);
  const sub = emitter.addListener('discord_rpc:status', onStatus);
  return () => sub.remove();
}
