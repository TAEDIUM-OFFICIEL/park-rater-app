import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  AppState,
  View,
  Text,
  Switch,
  StyleSheet,
  ScrollView,
  Alert,
  Platform,
  TouchableOpacity,
  TextInput,
  DeviceEventEmitter,
  Linking,
} from 'react-native';
import AppButton from '../components/AppButton';
import { CONFIG } from '../config';
import { useBrowserUIPrefs } from '../hooks/useBrowserUIPrefs';
import { getLocalVersionName } from '../services/apkInstaller';
import {
  BOOSTER_TIMERS_CHANGED_EVENT,
  type DualTimersState,
  type TimerId,
  formatRemainingTime,
  loadDualTimersState,
  sendManualNotification,
  setTimerManualDuration,
  toggleTimerEnabled,
  toggleTimerRepeat24h,
} from '../services/boosterNotifications';
import {
  type ChromeExtensionItem,
  isChromeExtensionsBetaUnlocked,
  loadChromeExtensions,
  pickChromeExtensionFolder,
  saveChromeExtensions,
  setChromeExtensionsBetaUnlocked,
  triggerExtensionTest,
} from '../services/chromeExtensions';
import {
  type DebugPrefs,
  loadDebugPrefs,
  saveDebugPrefs,
} from '../services/debugPrefs';
import {
  DEFAULT_DISCORD_RPC_CONFIG,
  type DiscordRpcConfig,
  type DiscordRpcStatus,
  authorizeDiscordSocial,
  clearDiscordDebugLogs,
  getDiscordRpcStatus,
  loadDiscordRpcConfig,
  logoutDiscordSocial,
  saveDiscordRpcConfig,
  setDiscordDebugEnabled,
  startOrSyncDiscordRpc,
  stopDiscordRpc,
  subscribeDiscordRpcStatus,
} from '../services/discordRpc';

const VERSION_TAPS_TO_UNLOCK = 7;

function switchColors(value: boolean) {
  if (Platform.OS === 'ios') {
    return { trackColor: { false: undefined, true: '#991b1b' } };
  }
  return {
    trackColor: { false: '#3b1216', true: '#991b1b' },
    thumbColor: value ? '#f3d27a' : '#8a6b6e',
  };
}

type SettingsScreenProps = {
  onVisitSite?: () => void;
};

export default function SettingsScreen({ onVisitSite }: SettingsScreenProps) {
  const [appVersion, setAppVersion] = useState<string>('—');
  const { prefs: uiPrefs, setShowUrlBar, setShowNavBar } = useBrowserUIPrefs();

  // Général — 2 minuteurs (Récolte Parc 24h + Booster offert)
  const [timers, setTimers] = useState<DualTimersState>({
    parc: { enabled: false, repeat24h: true, nextTriggerAt: null, lastSyncedAt: null },
    booster: { enabled: false, repeat24h: false, nextTriggerAt: null, lastSyncedAt: null },
  });
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [manualInputs, setManualInputs] = useState<
    Record<TimerId, { hours: string; minutes: string }>
  >({
    parc: { hours: '23', minutes: '0' },
    booster: { hours: '8', minutes: '0' },
  });

  // Debug options (visibles dans la section Bêta)
  const [debugPrefs, setDebugPrefs] = useState<DebugPrefs>({
    showSyncToast: false,
    showPerfOverlay: false,
  });

  // Discord Rich Presence
  const [discordConfig, setDiscordConfig] = useState<DiscordRpcConfig>(
    DEFAULT_DISCORD_RPC_CONFIG,
  );
  const [discordStatus, setDiscordStatus] = useState<DiscordRpcStatus>({
    running: false,
    connected: false,
    hasSession: false,
    username: null,
    error: null,
    warning: null,
    sdkState: 'Disconnected',
    debugLogs: [],
  });
  const [discordAuthorizing, setDiscordAuthorizing] = useState(false);

  // À propos — Spam version -> Extensions Chrome (Bêta)
  const [betaUnlocked, setBetaUnlocked] = useState(false);
  const [tapHint, setTapHint] = useState<string | null>(null);
  const tapCountRef = useRef(0);
  const lastTapAtRef = useRef(0);

  // Extensions Chrome (Bêta)
  const [extensions, setExtensions] = useState<ChromeExtensionItem[]>([]);
  const [extName, setExtName] = useState('');
  const [extType, setExtType] = useState<'script' | 'url'>('script');
  const [extSource, setExtSource] = useState('');

  useEffect(() => {
    getLocalVersionName().then(setAppVersion).catch(() => {});
    loadDualTimersState().then(setTimers).catch(() => {});
    isChromeExtensionsBetaUnlocked().then(setBetaUnlocked).catch(() => {});
    loadChromeExtensions().then(setExtensions).catch(() => {});
    loadDebugPrefs().then(setDebugPrefs).catch(() => {});
    loadDiscordRpcConfig()
      .then(cfg => {
        setDiscordConfig(cfg);
        void setDiscordDebugEnabled(cfg.debugMode);
      })
      .catch(() => {});
    getDiscordRpcStatus().then(setDiscordStatus).catch(() => {});

    const statusUnsub = subscribeDiscordRpcStatus(setDiscordStatus);
    const appStateSub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        getDiscordRpcStatus().then(setDiscordStatus).catch(() => {});
      }
    });
    const sub = DeviceEventEmitter.addListener(
      BOOSTER_TIMERS_CHANGED_EVENT,
      (next: DualTimersState) => {
        setTimers(next);
      },
    );
    return () => {
      void setDiscordDebugEnabled(false);
      sub.remove();
      appStateSub.remove();
      statusUnsub();
    };
  }, []);

  useEffect(() => {
    if (!timers.parc.enabled && !timers.booster.enabled) return undefined;
    const interval = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [timers.parc.enabled, timers.booster.enabled]);

  const handleToggleTimer = useCallback(
    async (timerId: TimerId, value: boolean) => {
      const { granted, state } = await toggleTimerEnabled(timers, timerId, value);
      setTimers(state);
      setNowTick(Date.now());
      if (!granted) {
        Alert.alert(
          'Permission requise',
          'Active les notifications dans les réglages système pour recevoir les rappels.',
        );
      }
    },
    [timers],
  );

  const handleToggleRepeat24h = useCallback(
    async (timerId: TimerId, value: boolean) => {
      const next = await toggleTimerRepeat24h(timers, timerId, value);
      setTimers(next);
    },
    [timers],
  );

  const handleApplyManualTime = useCallback(
    async (timerId: TimerId) => {
      const raw = manualInputs[timerId];
      const h = parseInt(raw.hours || '0', 10);
      const m = parseInt(raw.minutes || '0', 10);
      if (Number.isNaN(h) || Number.isNaN(m) || (h <= 0 && m <= 0)) {
        Alert.alert('Durée invalide', 'Entre au moins 1 minute (heures ou minutes).');
        return;
      }
      const { granted, state } = await setTimerManualDuration(timers, timerId, h, m);
      setTimers(state);
      setNowTick(Date.now());
      if (!granted) {
        Alert.alert(
          'Permission requise',
          'Active les notifications dans les réglages système.',
        );
      }
    },
    [manualInputs, timers],
  );

  const handleManualInputChange = useCallback(
    (timerId: TimerId, field: 'hours' | 'minutes', value: string) => {
      const digits = value.replace(/[^0-9]/g, '');
      setManualInputs(prev => ({
        ...prev,
        [timerId]: { ...prev[timerId], [field]: digits },
      }));
    },
    [],
  );

  const handleVersionPress = useCallback(async () => {
    const now = Date.now();
    if (now - lastTapAtRef.current > 2500) {
      tapCountRef.current = 0;
    }
    lastTapAtRef.current = now;
    tapCountRef.current += 1;

    if (betaUnlocked) {
      setTapHint('Le mode Extensions Chrome (Bêta) est déjà activé.');
      return;
    }

    const remaining = VERSION_TAPS_TO_UNLOCK - tapCountRef.current;
    if (remaining <= 0) {
      tapCountRef.current = 0;
      setBetaUnlocked(true);
      setTapHint(null);
      await setChromeExtensionsBetaUnlocked(true);
      Alert.alert(
        'Extensions Chrome (Bêta) débloquées',
        'Tu peux maintenant importer un dossier d’extension Chrome (manifest.json) ou tester un script.',
      );
    } else if (tapCountRef.current >= 3) {
      setTapHint(
        `Encore ${remaining} appui${remaining > 1 ? 's' : ''} pour débloquer les extensions Chrome (Bêta).`,
      );
    }
  }, [betaUnlocked]);

  const handleImportExtensionFolder = useCallback(async () => {
    try {
      const picked = await pickChromeExtensionFolder();
      if (!picked) return;
      const newItem: ChromeExtensionItem = {
        id: `${Date.now()}-folder`,
        name: picked.name,
        sourceType: 'script',
        source: picked.jsCode,
        enabled: true,
        addedAt: Date.now(),
      };
      const next = [newItem, ...extensions];
      setExtensions(next);
      await saveChromeExtensions(next);
      Alert.alert(
        'Extension importée (Bêta)',
        `${picked.name} chargée (${picked.jsCount} JS, ${picked.cssCount} CSS).`,
      );
    } catch (err: any) {
      Alert.alert(
        'Import impossible',
        err?.message || 'Vérifie que le dossier contient bien un manifest.json avec content_scripts.',
      );
    }
  }, [extensions]);

  const handleAddExtension = useCallback(async () => {
    const cleanName = extName.trim();
    const cleanSource = extSource.trim();
    if (!cleanName || !cleanSource) {
      Alert.alert('Champs requis', 'Renseigne un nom et un script ou une URL.');
      return;
    }
    const newItem: ChromeExtensionItem = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      sourceType: extType,
      source: cleanSource,
      enabled: true,
      addedAt: Date.now(),
    };
    const next = [newItem, ...extensions];
    setExtensions(next);
    await saveChromeExtensions(next);
    setExtName('');
    setExtSource('');
  }, [extName, extSource, extType, extensions]);

  const handleToggleExtension = useCallback(
    async (id: string, value: boolean) => {
      const next = extensions.map(item =>
        item.id === id ? { ...item, enabled: value } : item,
      );
      setExtensions(next);
      await saveChromeExtensions(next);
    },
    [extensions],
  );

  const handleDeleteExtension = useCallback(
    async (id: string) => {
      const next = extensions.filter(item => item.id !== id);
      setExtensions(next);
      await saveChromeExtensions(next);
    },
    [extensions],
  );

  const handleTestExtension = useCallback((ext: ChromeExtensionItem) => {
    triggerExtensionTest(ext);
    Alert.alert(
      'Test lancé (Bêta)',
      `L'extension « ${ext.name} » a été exécutée dans le navigateur.`,
    );
  }, []);

  const handleHideBeta = useCallback(async () => {
    setBetaUnlocked(false);
    await setChromeExtensionsBetaUnlocked(false);
  }, []);

  const handleToggleDebugPref = useCallback(
    async (key: keyof DebugPrefs, value: boolean) => {
      const next: DebugPrefs = { ...debugPrefs, [key]: value };
      setDebugPrefs(next);
      await saveDebugPrefs(next);
    },
    [debugPrefs],
  );

  const handleToggleDiscordEnabled = useCallback(
    async (value: boolean) => {
      const next: DiscordRpcConfig = { ...discordConfig, enabled: value };
      setDiscordConfig(next);
      await saveDiscordRpcConfig(next);
      if (value) {
        const status = await getDiscordRpcStatus();
        if (!status.hasSession) {
          Alert.alert(
            'Autorisation Discord requise',
            'Clique sur « Se connecter à Discord » pour autoriser l’application une seule fois.',
          );
          return;
        }
        await startOrSyncDiscordRpc(next);
      } else {
        await stopDiscordRpc();
      }
    },
    [discordConfig],
  );

  const handleToggleDiscordBackground = useCallback(
    async (value: boolean) => {
      const next: DiscordRpcConfig = { ...discordConfig, keepInBackground: value };
      setDiscordConfig(next);
      await saveDiscordRpcConfig(next);
    },
    [discordConfig],
  );

  const handleToggleDiscordDebug = useCallback(
    async (value: boolean) => {
      const next: DiscordRpcConfig = { ...discordConfig, debugMode: value };
      setDiscordConfig(next);
      await saveDiscordRpcConfig(next);
      await setDiscordDebugEnabled(value);
      if (value) {
        getDiscordRpcStatus().then(setDiscordStatus).catch(() => {});
      }
    },
    [discordConfig],
  );

  const handleAuthorizeDiscord = useCallback(async () => {
    if (discordAuthorizing) return;
    setDiscordAuthorizing(true);
    try {
      const ok = await authorizeDiscordSocial(discordConfig.applicationId);
      if (!ok) {
        Alert.alert('Connexion annulée', "L'autorisation Discord n'a pas abouti.");
        return;
      }
      const next: DiscordRpcConfig = {
        ...discordConfig,
        enabled: true,
      };
      setDiscordConfig(next);
      await saveDiscordRpcConfig(next);
      await startOrSyncDiscordRpc(next);
      getDiscordRpcStatus().then(setDiscordStatus).catch(() => {});
      Alert.alert(
        'Discord connecté',
        'Autorisation officielle enregistrée ! Le Rich Presence restera actif automatiquement.',
      );
    } catch (err: any) {
      Alert.alert(
        'Connexion Discord impossible',
        err?.message || "Impossible d'obtenir l'autorisation Discord.",
      );
    } finally {
      setDiscordAuthorizing(false);
    }
  }, [discordAuthorizing, discordConfig]);

  const handleLogoutDiscord = useCallback(async () => {
    await logoutDiscordSocial();
    const next: DiscordRpcConfig = { ...discordConfig, enabled: false };
    setDiscordConfig(next);
    await saveDiscordRpcConfig(next);
    getDiscordRpcStatus().then(setDiscordStatus).catch(() => {});
    Alert.alert('Discord déconnecté', 'La session Discord a été supprimée.');
  }, [discordConfig]);

  const renderTimerCard = (
    timerId: TimerId,
    title: string,
    subtitle: string,
  ) => {
    const timer = timers[timerId];
    const inputs = manualInputs[timerId];
    return (
      <View style={[styles.card, timerId === 'booster' && { marginTop: 12 }]}>
        <View style={styles.row}>
          <View style={styles.rowLeft}>
            <Text style={styles.rowTitle}>{title}</Text>
            <Text style={styles.rowSubtitle}>{subtitle}</Text>
          </View>
          <Switch
            value={timer.enabled}
            onValueChange={v => handleToggleTimer(timerId, v)}
            {...switchColors(timer.enabled)}
          />
        </View>

        <View style={styles.divider} />

        <View style={styles.row}>
          <View style={styles.rowLeft}>
            <Text style={styles.infoLabel}>
              {timerId === 'parc' ? 'Répétition auto 23h' : 'Répétition auto 8h'}
            </Text>
          </View>
          <Switch
            value={timer.repeat24h}
            onValueChange={v => handleToggleRepeat24h(timerId, v)}
            {...switchColors(timer.repeat24h)}
          />
        </View>

        <View style={styles.infoBlock}>
          <Text style={styles.infoLabel}>Prochaine notification</Text>
          <Text style={styles.infoValueGold}>
            {timer.enabled
              ? formatRemainingTime(timer.nextTriggerAt, nowTick)
              : 'Désactivé'}
          </Text>
        </View>
        {timer.enabled && (
          <View style={styles.infoBlock}>
            <Text style={styles.infoLabel}>Synchro page</Text>
            <Text style={styles.infoValue}>
              {timer.syncedFromPage ? 'Verrouillé (synchro page)' : 'En attente de la page'}
            </Text>
          </View>
        )}

        <View style={styles.manualRow}>
          <TextInput
            style={styles.timeInput}
            keyboardType="number-pad"
            maxLength={2}
            value={inputs.hours}
            onChangeText={v => handleManualInputChange(timerId, 'hours', v)}
            placeholder="0"
            placeholderTextColor="#7a585c"
          />
          <Text style={styles.timeUnit}>h</Text>
          <TextInput
            style={styles.timeInput}
            keyboardType="number-pad"
            maxLength={2}
            value={inputs.minutes}
            onChangeText={v => handleManualInputChange(timerId, 'minutes', v)}
            placeholder="0"
            placeholderTextColor="#7a585c"
          />
          <Text style={styles.timeUnit}>min</Text>
          <AppButton
            title="Définir"
            compact
            onPress={() => handleApplyManualTime(timerId)}
            style={{ flex: 1 }}
            fallbackStyle={styles.secondaryButton}
            fallbackTextStyle={styles.secondaryButtonText}
          />
          <AppButton
            title="Notifier"
            variant="primary"
            compact
            onPress={() => sendManualNotification(timerId)}
            style={{ flex: 1 }}
            fallbackStyle={styles.primaryButton}
            fallbackTextStyle={styles.primaryButtonText}
          />
        </View>
      </View>
    );
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Général — Notifications automatiques & manuelles */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Général</Text>

        {renderTimerCard(
          'parc',
          'Récolte Parc (23h)',
          'Synchro auto avec « Prochaine récolte dans ... » (verrouillé jusqu’à la fin, cycle 23h)',
        )}

        {renderTimerCard(
          'booster',
          'Booster offert (8h)',
          'Synchro auto avec « Offert dans ... » (1 toutes les 8h, max 2 en réserve)',
        )}

        <Text style={styles.hint}>
          Les compteurs se synchronisent automatiquement dès que tu visites la page du
          parc ou des boosters, ou manuellement avec les champs h / min ci-dessus.
        </Text>
      </View>

      {/* Affichage Section */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Affichage</Text>

        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.rowLeft}>
              <Text style={styles.rowTitle}>Barre d'adresse</Text>
              <Text style={styles.rowSubtitle}>Cadenas + domaine en haut du toolbar</Text>
            </View>
            <Switch
              value={uiPrefs.showUrlBar}
              onValueChange={setShowUrlBar}
              {...switchColors(uiPrefs.showUrlBar)}
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.row}>
            <View style={styles.rowLeft}>
              <Text style={styles.rowTitle}>Contrôles de navigation</Text>
              <Text style={styles.rowSubtitle}>
                Boutons back / forward / home / réglages
              </Text>
            </View>
            <Switch
              value={uiPrefs.showNavBar}
              onValueChange={setShowNavBar}
              {...switchColors(uiPrefs.showNavBar)}
            />
          </View>
        </View>

        <Text style={styles.hint}>
          Quand les deux sont désactivés, un petit indicateur discret en bas permet
          d'ouvrir les réglages (appui court) ou de revenir à l'accueil (appui long).
        </Text>
      </View>

      {/* Discord Rich Presence Section */}
      {Platform.OS === 'android' && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Discord Rich Presence</Text>

          <View style={styles.card}>
            <View style={styles.row}>
              <View style={styles.rowLeft}>
                <Text style={styles.rowTitle}>Statut Discord TCG</Text>
                <View style={styles.statusRow}>
                  <View
                    style={[
                      styles.statusDot,
                      {
                        backgroundColor: discordStatus.connected
                          ? '#22c55e'
                          : discordStatus.running
                            ? '#f59e0b'
                            : '#ef4444',
                      },
                    ]}
                  />
                  <Text
                    style={[
                      styles.statusText,
                      {
                        color: discordStatus.connected
                          ? '#22c55e'
                          : discordStatus.running
                            ? '#f59e0b'
                            : '#bfa3a6',
                      },
                    ]}>
                    {discordStatus.connected
                      ? `Connecté${discordStatus.username ? ` (${discordStatus.username})` : ''}`
                      : discordStatus.running
                        ? discordStatus.error
                          ? `${discordStatus.sdkState || 'Connexion'} · ${discordStatus.error}`
                          : `Connexion à Discord (${discordStatus.sdkState || 'Connecting'})...`
                        : discordStatus.error
                          ? `Erreur : ${discordStatus.error}`
                          : 'Déconnecté'}
                  </Text>
                </View>
                {Boolean(discordStatus.warning) && (
                  <Text style={styles.warningText}>{discordStatus.warning}</Text>
                )}
              </View>
              <Switch
                value={discordConfig.enabled}
                onValueChange={handleToggleDiscordEnabled}
                {...switchColors(discordConfig.enabled)}
              />
            </View>

            <View style={styles.divider} />

            <View style={styles.row}>
              <View style={styles.rowLeft}>
                <Text style={styles.rowTitle}>Garder actif en arrière-plan</Text>
                <Text style={styles.rowSubtitle}>
                  Affiche que tu joues au TCG même si Discord ou l'app est en arrière-plan
                </Text>
              </View>
              <Switch
                value={discordConfig.keepInBackground}
                onValueChange={handleToggleDiscordBackground}
                {...switchColors(discordConfig.keepInBackground)}
              />
            </View>

            <View style={styles.divider} />

            {!discordStatus.hasSession ? (
              <AppButton
                title={
                  discordAuthorizing
                    ? 'Autorisation en cours...'
                    : 'Se connecter à Discord'
                }
                variant="primary"
                compact
                onPress={handleAuthorizeDiscord}
                fallbackStyle={styles.primaryButton}
                fallbackTextStyle={styles.primaryButtonText}
              />
            ) : (
              <AppButton
                title="Déconnecter le compte Discord"
                variant="destructive"
                compact
                onPress={handleLogoutDiscord}
                fallbackStyle={styles.dangerButton}
                fallbackTextStyle={styles.dangerButtonText}
              />
            )}
          </View>

          <Text style={styles.hint}>
            Connexion officielle via Discord Social SDK (OAuth2). Tout est automatique :
            une seule connexion suffit tant que tu ne te déconnectes pas.
          </Text>
        </View>
      )}

      {/* Extensions Chrome (Bêta) — débloqué en spammant la version */}
      {betaUnlocked && (
        <View style={styles.section}>
          <View style={styles.betaHeader}>
            <Text style={styles.sectionTitle}>Extensions Chrome</Text>
            <View style={styles.betaBadge}>
              <Text style={styles.betaBadgeText}>BÊTA</Text>
            </View>
          </View>

          <View style={styles.card}>
            <Text style={styles.rowSubtitle}>
              Fonctionnalité en bêta : importe un dossier d'extension Chrome depuis ton
              téléphone (manifest.json + content_scripts) ou ajoute un script de test.
            </Text>

            <AppButton
              title="Importer un dossier d'extension"
              variant="primary"
              compact
              onPress={handleImportExtensionFolder}
              style={{ marginTop: 12 }}
              fallbackStyle={styles.primaryButton}
              fallbackTextStyle={styles.primaryButtonText}
            />

            <View style={styles.divider} />

            <TextInput
              style={styles.input}
              placeholder="Nom de l'extension / script"
              placeholderTextColor="#7a585c"
              value={extName}
              onChangeText={setExtName}
            />

            <View style={styles.buttonRow}>
              <TouchableOpacity
                style={[
                  styles.typeChip,
                  extType === 'script' && styles.typeChipActive,
                ]}
                onPress={() => setExtType('script')}>
                <Text
                  style={[
                    styles.typeChipText,
                    extType === 'script' && styles.typeChipTextActive,
                  ]}>
                  Script JS
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.typeChip,
                  extType === 'url' && styles.typeChipActive,
                ]}
                onPress={() => setExtType('url')}>
                <Text
                  style={[
                    styles.typeChipText,
                    extType === 'url' && styles.typeChipTextActive,
                  ]}>
                  URL (.js)
                </Text>
              </TouchableOpacity>
            </View>

            <TextInput
              style={[styles.input, styles.inputMultiline]}
              placeholder={
                extType === 'url'
                  ? 'https://exemple.com/extension.js'
                  : "console.log('Test extension');"
              }
              placeholderTextColor="#7a585c"
              value={extSource}
              onChangeText={setExtSource}
              multiline={extType === 'script'}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <AppButton
              title="Ajouter manuellement"
              compact
              onPress={handleAddExtension}
              style={{ marginTop: 10 }}
              fallbackStyle={styles.secondaryButton}
              fallbackTextStyle={styles.secondaryButtonText}
            />

            {extensions.length > 0 && (
              <>
                <View style={styles.divider} />
                {extensions.map(ext => (
                  <View key={ext.id} style={styles.extItem}>
                    <View style={styles.row}>
                      <View style={styles.rowLeft}>
                        <Text style={styles.rowTitle}>{ext.name}</Text>
                        <Text style={styles.rowSubtitle} numberOfLines={1}>
                          {ext.sourceType === 'url' ? 'URL' : 'Extension JS'} •{' '}
                          {ext.source.length} car.
                        </Text>
                      </View>
                      <Switch
                        value={ext.enabled}
                        onValueChange={v => handleToggleExtension(ext.id, v)}
                        {...switchColors(ext.enabled)}
                      />
                    </View>
                    <View style={[styles.buttonRow, { marginTop: 8 }]}>
                      <AppButton
                        title="Tester"
                        compact
                        onPress={() => handleTestExtension(ext)}
                        style={{ flex: 1 }}
                        fallbackStyle={styles.secondaryButton}
                        fallbackTextStyle={styles.secondaryButtonText}
                      />
                      <AppButton
                        title="Supprimer"
                        variant="destructive"
                        compact
                        onPress={() => handleDeleteExtension(ext.id)}
                        style={{ flex: 1 }}
                        fallbackStyle={styles.dangerButton}
                        fallbackTextStyle={styles.dangerButtonText}
                      />
                    </View>
                  </View>
                ))}
              </>
            )}

            <View style={styles.divider} />

            <View style={styles.row}>
              <View style={styles.rowLeft}>
                <Text style={styles.rowTitle}>Notif flottante de synchro (Debug)</Text>
                <Text style={styles.rowSubtitle}>
                  Affiche un message quand un compteur est enregistré depuis la page
                </Text>
              </View>
              <Switch
                value={debugPrefs.showSyncToast}
                onValueChange={v => handleToggleDebugPref('showSyncToast', v)}
                {...switchColors(debugPrefs.showSyncToast)}
              />
            </View>

            <View style={styles.divider} />

            <View style={styles.row}>
              <View style={styles.rowLeft}>
                <Text style={styles.rowTitle}>Pop-up performances (Debug)</Text>
                <Text style={styles.rowSubtitle}>
                  Affiche les FPS et l'état du navigateur en haut de l'écran
                </Text>
              </View>
              <Switch
                value={debugPrefs.showPerfOverlay}
                onValueChange={v => handleToggleDebugPref('showPerfOverlay', v)}
                {...switchColors(debugPrefs.showPerfOverlay)}
              />
            </View>

            {Platform.OS === 'android' && (
              <>
                <View style={styles.divider} />

                <View style={styles.row}>
                  <View style={styles.rowLeft}>
                    <Text style={styles.rowTitle}>Logs Discord RPC (Debug)</Text>
                    <Text style={styles.rowSubtitle}>
                      Affiche l'état SDK, les erreurs d'assets et les logs en temps réel
                    </Text>
                  </View>
                  <Switch
                    value={discordConfig.debugMode}
                    onValueChange={handleToggleDiscordDebug}
                    {...switchColors(discordConfig.debugMode)}
                  />
                </View>

                {discordConfig.debugMode && (
                  <View style={styles.debugBox}>
                    <Text style={styles.debugHeaderText}>
                      SDK: {discordStatus.sdkState} · Running:{' '}
                      {discordStatus.running ? 'oui' : 'non'} · Connecté:{' '}
                      {discordStatus.connected ? 'oui' : 'non'}
                    </Text>
                    {discordStatus.debugLogs.length === 0 ? (
                      <Text style={styles.debugLogLine}>Aucun log pour le moment.</Text>
                    ) : (
                      discordStatus.debugLogs.slice(-25).map((line, idx) => (
                        <Text
                          key={`${idx}-${line.slice(0, 12)}`}
                          style={styles.debugLogLine}>
                          {line}
                        </Text>
                      ))
                    )}
                    <View style={[styles.buttonRow, { marginTop: 8 }]}>
                      <AppButton
                        title="Rafraîchir"
                        compact
                        onPress={() => {
                          getDiscordRpcStatus().then(setDiscordStatus).catch(() => {});
                        }}
                        style={{ flex: 1 }}
                        fallbackStyle={styles.secondaryButton}
                        fallbackTextStyle={styles.secondaryButtonText}
                      />
                      <AppButton
                        title="Vider logs"
                        compact
                        onPress={() => {
                          void clearDiscordDebugLogs();
                        }}
                        style={{ flex: 1 }}
                        fallbackStyle={styles.secondaryButton}
                        fallbackTextStyle={styles.secondaryButtonText}
                      />
                    </View>
                  </View>
                )}
              </>
            )}

            <AppButton
              title="Masquer la section Bêta"
              compact
              onPress={handleHideBeta}
              style={{ marginTop: 12 }}
              fallbackStyle={styles.linkButton}
              fallbackTextStyle={styles.linkText}
            />
          </View>
        </View>
      )}

      {/* À propos Section */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>À propos</Text>

        <View style={styles.card}>
          <TouchableOpacity activeOpacity={0.7} onPress={handleVersionPress}>
            <View style={styles.infoBlock}>
              <Text style={styles.infoLabel}>Version</Text>
              <Text style={styles.infoValue}>{appVersion}</Text>
            </View>
          </TouchableOpacity>
          <View style={styles.infoBlock}>
            <Text style={styles.infoLabel}>Plateforme</Text>
            <Text style={styles.infoValue}>
              {Platform.OS === 'android' ? 'Android' : 'iOS'} ({Platform.Version})
            </Text>
          </View>
          <View style={styles.divider} />
          <Text style={styles.rowSubtitle}>
            Application non officielle réalisée par un fan. Elle n'est pas associée avec l'équipe de Park Rater.
          </Text>
        </View>

        {tapHint && <Text style={styles.hint}>{tapHint}</Text>}
      </View>

      {/* Visiter le site tout en bas */}
      <AppButton
        title="Visiter le site"
        variant="primary"
        compact
        onPress={() => {
          if (onVisitSite) {
            onVisitSite();
          } else {
            Linking.openURL(CONFIG.SITE_URL).catch(() => {});
          }
        }}
        fallbackStyle={styles.primaryButton}
        fallbackTextStyle={styles.primaryButtonText}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#140406',
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  section: {
    marginBottom: 24,
  },
  sectionTitle: {
    color: '#d4af37',
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 10,
    marginLeft: 4,
  },
  betaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  betaBadge: {
    backgroundColor: '#d4af3725',
    borderColor: '#d4af37',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
    marginBottom: 8,
  },
  betaBadgeText: {
    color: '#d4af37',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  card: {
    backgroundColor: '#22060a',
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: '#450d14',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowLeft: {
    flex: 1,
    marginRight: 12,
  },
  rowTitle: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
  rowSubtitle: {
    color: '#bfa3a6',
    fontSize: 13,
    marginTop: 2,
  },
  divider: {
    height: 1,
    backgroundColor: '#450d14',
    marginVertical: 12,
  },
  infoBlock: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  infoLabel: {
    color: '#bfa3a6',
    fontSize: 14,
  },
  infoValue: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '500',
  },
  infoValueGold: {
    color: '#f3d27a',
    fontSize: 14,
    fontWeight: '700',
  },
  hint: {
    color: '#9c7c80',
    fontSize: 12,
    marginTop: 8,
    marginLeft: 4,
    lineHeight: 18,
  },
  manualRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
  },
  timeInput: {
    width: 44,
    backgroundColor: '#140406',
    color: '#ffffff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#5c141d',
    paddingVertical: 7,
    paddingHorizontal: 6,
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '600',
  },
  timeUnit: {
    color: '#bfa3a6',
    fontSize: 13,
    fontWeight: '600',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  primaryButton: {
    backgroundColor: '#8f1621',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#b91c1c',
  },
  primaryButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  secondaryButton: {
    backgroundColor: '#2d090e',
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#5c141d',
  },
  secondaryButtonText: {
    color: '#f5e6e8',
    fontSize: 13,
    fontWeight: '500',
  },
  dangerButton: {
    backgroundColor: '#ef444420',
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#ef444455',
  },
  dangerButtonText: {
    color: '#fca5a5',
    fontSize: 13,
    fontWeight: '500',
  },
  linkButton: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  linkText: {
    color: '#d4af37',
    fontSize: 14,
    fontWeight: '500',
  },
  input: {
    backgroundColor: '#140406',
    color: '#ffffff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#5c141d',
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    marginTop: 8,
  },
  inputMultiline: {
    minHeight: 72,
    textAlignVertical: 'top',
  },
  typeChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#5c141d',
    backgroundColor: '#140406',
    alignItems: 'center',
  },
  typeChipActive: {
    borderColor: '#d4af37',
    backgroundColor: '#8f1621',
  },
  typeChipText: {
    color: '#bfa3a6',
    fontSize: 13,
    fontWeight: '500',
  },
  typeChipTextActive: {
    color: '#ffffff',
  },
  extItem: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#450d14',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  statusText: {
    fontSize: 13,
    fontWeight: '500',
  },
  warningText: {
    color: '#f59e0b',
    fontSize: 12,
    marginTop: 4,
    lineHeight: 16,
  },
  debugBox: {
    marginTop: 10,
    backgroundColor: '#0e0204',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#450d14',
    padding: 10,
  },
  debugHeaderText: {
    color: '#f3d27a',
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 6,
  },
  debugLogLine: {
    color: '#d9c4c6',
    fontSize: 11,
    fontFamily: Platform.OS === 'android' ? 'monospace' : 'Menlo',
    lineHeight: 15,
  },
});
