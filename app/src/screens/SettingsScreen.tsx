import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  AppState,
  DeviceEventEmitter,
  Linking,
  NativeModules,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import ParkStarfieldBackground from '../components/ParkStarfieldBackground';
import {
  IconBell,
  IconChevronLeft,
  IconChevronRight,
  IconCode,
  IconDiscord,
  IconDisplay,
  IconGlobe,
  IconInfo,
  IconTcgCard,
} from '../components/icons/SettingsIcons';
import { CONFIG } from '../config';
import { useBrowserUIPrefs } from '../hooks/useBrowserUIPrefs';
import { getLocalVersionName } from '../services/apkInstaller';
import {
  BOOSTER_TIMERS_CHANGED_EVENT,
  type DualTimersState,
  type TimerId,
  formatRemainingTime,
  loadDualTimersState,
  toggleTimerEnabled,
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
const SERIF_FONT = Platform.OS === 'android' ? 'YoungSerif-Regular' : 'Georgia';

type SettingsPage =
  | 'root'
  | 'notifications'
  | 'discord'
  | 'display'
  | 'developer'
  | 'about';

const PAGE_TITLES: Record<SettingsPage, string> = {
  root: 'PARAMÈTRES',
  notifications: 'NOTIFICATIONS',
  discord: 'DISCORD',
  display: 'AFFICHAGE',
  developer: 'DÉVELOPPEUR',
  about: 'À PROPOS',
};

export type SettingsScreenRef = {
  handleBackPress: () => boolean;
};

type SettingsScreenProps = {
  onClose?: () => void;
};

/** Ornamental gold divider heading matching Park Rater TCG panels: ── · ✦ TITLE ✦ · ── */
function OrnamentalHeading({ title }: { title: string }) {
  return (
    <View style={styles.ornamentRow}>
      <View style={styles.ornamentLine} />
      <Text style={styles.ornamentSpark}>· ✦</Text>
      <Text style={styles.ornamentTitle}>{title}</Text>
      <Text style={styles.ornamentSpark}>✦ ·</Text>
      <View style={styles.ornamentLine} />
    </View>
  );
}

/** Sharp rectangular Park Rater gold/burgundy segmented toggle (Oui / Non) */
function ParkToggle({
  value,
  onChange,
  onLabel = 'Oui',
  offLabel = 'Non',
}: {
  value: boolean;
  onChange: (next: boolean) => void;
  onLabel?: string;
  offLabel?: string;
}) {
  return (
    <View style={styles.toggleGroup}>
      <TouchableOpacity
        activeOpacity={0.75}
        onPress={() => !value && onChange(true)}
        style={[styles.toggleCell, value && styles.toggleCellActive]}>
        <Text style={[styles.toggleCellText, value && styles.toggleCellTextActive]}>
          {onLabel}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        activeOpacity={0.75}
        onPress={() => value && onChange(false)}
        style={[
          styles.toggleCell,
          styles.toggleCellRight,
          !value && styles.toggleCellActive,
        ]}>
        <Text style={[styles.toggleCellText, !value && styles.toggleCellTextActive]}>
          {offLabel}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

/** Sharp rectangular Park Rater button (gold primary, dark bordered secondary, or crimson danger) */
function ParkButton({
  title,
  onPress,
  variant = 'secondary',
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: 'gold' | 'secondary' | 'danger';
  style?: object;
}) {
  return (
    <TouchableOpacity
      activeOpacity={0.75}
      onPress={onPress}
      style={[
        styles.parkBtn,
        variant === 'gold' && styles.parkBtnGold,
        variant === 'danger' && styles.parkBtnDanger,
        style,
      ]}>
      <Text
        style={[
          styles.parkBtnText,
          variant === 'gold' && styles.parkBtnTextGold,
          variant === 'danger' && styles.parkBtnTextDanger,
        ]}>
        {title}
      </Text>
    </TouchableOpacity>
  );
}

const SettingsScreen = forwardRef<SettingsScreenRef, SettingsScreenProps>(
  ({ onClose }, ref) => {
    const [page, setPage] = useState<SettingsPage>('root');
    const scrollRef = useRef<ScrollView>(null);

    const [appVersion, setAppVersion] = useState<string>('—');
    const { prefs: uiPrefs, setShowUrlBar, setShowNavBar } = useBrowserUIPrefs();

    // Notifications — 2 minuteurs automatiques (Récolte Parc + Booster offert)
    const [timers, setTimers] = useState<DualTimersState>({
      parc: { enabled: false, repeat24h: true, nextTriggerAt: null, lastSyncedAt: null },
      booster: { enabled: false, repeat24h: true, nextTriggerAt: null, lastSyncedAt: null },
    });
    const [nowTick, setNowTick] = useState<number>(() => Date.now());

    // Debug options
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

    // À propos — Spam version -> Développeur & Extensions (Bêta)
    const [betaUnlocked, setBetaUnlocked] = useState(false);
    const [tapHint, setTapHint] = useState<string | null>(null);
    const tapCountRef = useRef(0);
    const lastTapAtRef = useRef(0);

    // Extensions Chrome (Bêta)
    const [extensions, setExtensions] = useState<ChromeExtensionItem[]>([]);
    const [extName, setExtName] = useState('');
    const [extType, setExtType] = useState<'script' | 'url'>('script');
    const [extSource, setExtSource] = useState('');

    const navigateTo = useCallback((nextPage: SettingsPage) => {
      setPage(nextPage);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        handleBackPress: () => {
          if (page !== 'root') {
            navigateTo('root');
            return true;
          }
          return false;
        },
      }),
      [page, navigateTo],
    );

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

    const openSiteInBrowser = useCallback(() => {
      if (Platform.OS === 'android' && NativeModules.UpdateModule?.openInExternalBrowser) {
        NativeModules.UpdateModule.openInExternalBrowser(CONFIG.SITE_URL).catch(() => {
          Linking.openURL(CONFIG.SITE_URL).catch(() => {});
        });
        return;
      }
      Linking.openURL(CONFIG.SITE_URL).catch(() => {});
    }, []);

    const handleVersionPress = useCallback(async () => {
      const now = Date.now();
      if (now - lastTapAtRef.current > 2500) {
        tapCountRef.current = 0;
      }
      lastTapAtRef.current = now;
      tapCountRef.current += 1;

      if (betaUnlocked) {
        setTapHint('Le menu Développeur & Extensions (Bêta) est déjà activé.');
        return;
      }

      const remaining = VERSION_TAPS_TO_UNLOCK - tapCountRef.current;
      if (remaining <= 0) {
        tapCountRef.current = 0;
        setBetaUnlocked(true);
        setTapHint(null);
        await setChromeExtensionsBetaUnlocked(true);
        Alert.alert(
          'Mode Développeur (Bêta) débloqué',
          'Une nouvelle catégorie « Développeur & Extensions » est maintenant disponible dans les paramètres.',
        );
      } else if (tapCountRef.current >= 3) {
        setTapHint(
          `Encore ${remaining} appui${remaining > 1 ? 's' : ''} pour débloquer le menu Développeur (Bêta).`,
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
          err?.message ||
            'Vérifie que le dossier contient bien un manifest.json avec content_scripts.',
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
      navigateTo('root');
    }, [navigateTo]);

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

    // Dynamic status summaries
    const activeTimersCount =
      (timers.parc.enabled ? 1 : 0) + (timers.booster.enabled ? 1 : 0);
    const notifSummary =
      activeTimersCount === 2
        ? 'Récolte Parc et Booster actifs'
        : timers.parc.enabled
          ? `Parc · ${formatRemainingTime(timers.parc.nextTriggerAt, nowTick)}`
          : timers.booster.enabled
            ? `Booster · ${formatRemainingTime(timers.booster.nextTriggerAt, nowTick)}`
            : 'Désactivées';

    const discordDotColor = discordStatus.connected
      ? '#4ade80'
      : discordStatus.running
        ? '#E2C255'
        : '#ef4444';

    const discordSummary = discordStatus.connected
      ? `Connecté${discordStatus.username ? ` · ${discordStatus.username}` : ''}`
      : discordStatus.running
        ? 'Connexion en cours...'
        : discordStatus.hasSession
          ? 'En pause'
          : 'Non connecté';

    const displaySummary =
      uiPrefs.showUrlBar && uiPrefs.showNavBar
        ? 'Barre d’adresse et navigation'
        : uiPrefs.showUrlBar
          ? 'Barre d’adresse seule'
          : uiPrefs.showNavBar
            ? 'Navigation seule'
            : 'Mode plein écran';

    const devSummary =
      extensions.length > 0
        ? `${extensions.length} extension${extensions.length > 1 ? 's' : ''} · Debug`
        : 'Extensions Chrome et outils Debug';

    const renderMenuRow = ({
      icon,
      title,
      subtitle,
      badge,
      statusDotColor,
      onPress,
      isLast = false,
    }: {
      icon: React.ReactNode;
      title: string;
      subtitle: string;
      badge?: string;
      statusDotColor?: string;
      onPress: () => void;
      isLast?: boolean;
    }) => (
      <View>
        <TouchableOpacity
          activeOpacity={0.65}
          onPress={onPress}
          style={styles.menuRow}>
          <View style={styles.iconSquare}>{icon}</View>
          <View style={styles.menuRowCenter}>
            <View style={styles.menuTitleLine}>
              <Text style={styles.menuRowTitle}>{title}</Text>
              {badge && (
                <View style={styles.betaTag}>
                  <Text style={styles.betaTagText}>{badge}</Text>
                </View>
              )}
            </View>
            <View style={styles.menuSubtitleLine}>
              {statusDotColor && (
                <View
                  style={[styles.statusRoundDot, { backgroundColor: statusDotColor }]}
                />
              )}
              <Text style={styles.menuRowSubtitle} numberOfLines={1}>
                {subtitle}
              </Text>
            </View>
          </View>
          <IconChevronRight size={20} color="#A68247" />
        </TouchableOpacity>
        {!isLast && <View style={styles.menuDivider} />}
      </View>
    );

    const renderTimerPanel = (
      timerId: TimerId,
      heading: string,
      subtitle: string,
    ) => {
      const timer = timers[timerId];
      return (
        <View style={[styles.panel, timerId === 'booster' && { marginTop: 16 }]}>
          <OrnamentalHeading title={heading} />
          <Text style={styles.panelLead}>{subtitle}</Text>

          <View style={styles.settingRow}>
            <Text style={styles.settingLabel}>NOTIFICATIONS</Text>
            <ParkToggle
              value={timer.enabled}
              onChange={v => handleToggleTimer(timerId, v)}
            />
          </View>

          <View style={styles.hairline} />

          <View style={styles.infoBlock}>
            <Text style={styles.infoLabel}>Prochain rappel</Text>
            <Text style={styles.infoValueGold}>
              {timer.enabled
                ? formatRemainingTime(timer.nextTriggerAt, nowTick)
                : 'Désactivé'}
            </Text>
          </View>

          {timer.enabled && (
            <View style={styles.infoBlock}>
              <Text style={styles.infoLabel}>Synchro site</Text>
              <Text style={styles.infoValue}>
                {timer.syncedFromPage
                  ? 'Verrouillé (synchro page)'
                  : 'En attente de la page'}
              </Text>
            </View>
          )}
        </View>
      );
    };

    const renderRootMenu = () => (
      <>
        {/* Park Rater TCG Banner */}
        <View style={styles.heroPanel}>
          <View style={styles.heroCardBox}>
            <IconTcgCard size={34} />
          </View>
          <View style={styles.heroTextWrap}>
            <Text style={styles.heroTitle}>{CONFIG.APP_NAME} TCG</Text>
            <Text style={styles.heroSubtitle}>
              Version {appVersion} · {Platform.OS === 'android' ? 'Android' : 'iOS'}
            </Text>
          </View>
          {Platform.OS === 'android' && discordStatus.connected && (
            <View style={styles.heroStatusBox}>
              <View style={[styles.statusRoundDot, { backgroundColor: '#4ade80' }]} />
              <Text style={styles.heroStatusText}>Discord</Text>
            </View>
          )}
        </View>

        {/* Préférences */}
        <View style={styles.panel}>
          <OrnamentalHeading title="PRÉFÉRENCES" />
          {renderMenuRow({
            icon: <IconBell size={19} color="#E2C255" />,
            title: 'Notifications',
            subtitle: notifSummary,
            onPress: () => navigateTo('notifications'),
          })}
          {Platform.OS === 'android' &&
            renderMenuRow({
              icon: <IconDiscord size={19} color="#E2C255" />,
              title: 'Discord Rich Presence',
              subtitle: discordSummary,
              statusDotColor: discordDotColor,
              onPress: () => navigateTo('discord'),
            })}
          {renderMenuRow({
            icon: <IconDisplay size={19} color="#E2C255" />,
            title: 'Affichage',
            subtitle: displaySummary,
            onPress: () => navigateTo('display'),
            isLast: true,
          })}
        </View>

        {/* Système */}
        <View style={[styles.panel, { marginTop: 16 }]}>
          <OrnamentalHeading title="SYSTÈME" />
          {betaUnlocked &&
            renderMenuRow({
              icon: <IconCode size={19} color="#E2C255" />,
              title: 'Développeur & Extensions',
              subtitle: devSummary,
              badge: 'BÊTA',
              onPress: () => navigateTo('developer'),
            })}
          {renderMenuRow({
            icon: <IconInfo size={19} color="#E2C255" />,
            title: 'À propos',
            subtitle: `Version ${appVersion} · ${Platform.OS === 'android' ? 'Android' : 'iOS'} (${Platform.Version})`,
            onPress: () => navigateTo('about'),
          })}
          {renderMenuRow({
            icon: <IconGlobe size={19} color="#E2C255" />,
            title: 'Visiter le site',
            subtitle: 'Ouvrir park-rater.com dans le navigateur',
            onPress: openSiteInBrowser,
            isLast: true,
          })}
        </View>
      </>
    );

    const renderNotificationsPage = () => (
      <>
        {renderTimerPanel(
          'parc',
          'RÉCOLTE PARC',
          'Synchro automatique avec « Prochaine récolte dans ... » sur le parc.',
        )}

        {renderTimerPanel(
          'booster',
          'BOOSTER OFFERT',
          'Synchro automatique avec « Offert dans ... » (jusqu’à 2 en réserve).',
        )}

        <Text style={styles.hint}>
          Les compteurs s'enregistrent automatiquement dès que tu visites la page du parc
          ou la boutique, puis se verrouillent jusqu'à la fin du minuteur.
        </Text>
      </>
    );

    const renderDiscordPage = () => (
      <>
        <View style={styles.panel}>
          <OrnamentalHeading title="RICH PRESENCE" />

          <View style={styles.statusBanner}>
            <View style={[styles.statusRoundDot, { backgroundColor: discordDotColor }]} />
            <Text
              style={[
                styles.statusText,
                {
                  color: discordStatus.connected
                    ? '#4ade80'
                    : discordStatus.running
                      ? '#E2C255'
                      : '#D9C3B8',
                },
              ]}>
              {discordStatus.connected
                ? `Connecté${discordStatus.username ? ` · ${discordStatus.username}` : ''}`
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

          <View style={styles.settingRow}>
            <Text style={styles.settingLabel}>STATUT ACTIF</Text>
            <ParkToggle
              value={discordConfig.enabled}
              onChange={handleToggleDiscordEnabled}
            />
          </View>

          <View style={styles.settingRow}>
            <Text style={styles.settingLabel}>ARRIÈRE-PLAN</Text>
            <ParkToggle
              value={discordConfig.keepInBackground}
              onChange={handleToggleDiscordBackground}
            />
          </View>
        </View>

        <View style={[styles.panel, { marginTop: 16 }]}>
          <OrnamentalHeading title="COMPTE DISCORD" />
          <Text style={styles.panelLead}>
            Connexion officielle via Discord Social SDK (OAuth2). Une seule autorisation
            suffit : l'icône et le statut suivent automatiquement ta page (TCG, Mini-jeux,
            Site).
          </Text>
          {!discordStatus.hasSession ? (
            <ParkButton
              title={
                discordAuthorizing
                  ? 'Autorisation en cours...'
                  : 'Se connecter à Discord'
              }
              variant="gold"
              onPress={handleAuthorizeDiscord}
            />
          ) : (
            <ParkButton
              title="Déconnecter le compte Discord"
              variant="danger"
              onPress={handleLogoutDiscord}
            />
          )}
        </View>
      </>
    );

    const renderDisplayPage = () => (
      <View style={styles.panel}>
        <OrnamentalHeading title="AFFICHAGE" />
        <Text style={styles.panelLead}>
          Personnalise les barres visibles autour de Park Rater.
        </Text>

        <View style={styles.settingRow}>
          <View style={styles.settingLeft}>
            <Text style={styles.rowTitle}>Barre d'adresse</Text>
            <Text style={styles.rowSubtitle}>Cadenas et nom de domaine</Text>
          </View>
          <ParkToggle value={uiPrefs.showUrlBar} onChange={setShowUrlBar} />
        </View>

        <View style={styles.hairline} />

        <View style={styles.settingRow}>
          <View style={styles.settingLeft}>
            <Text style={styles.rowTitle}>Navigation</Text>
            <Text style={styles.rowSubtitle}>Retour, suivant, accueil et réglages</Text>
          </View>
          <ParkToggle value={uiPrefs.showNavBar} onChange={setShowNavBar} />
        </View>

        <View style={styles.hairline} />

        <Text style={styles.panelFootnote}>
          Quand les deux sont sur « Non », un discret trait doré en bas permet d'ouvrir
          les réglages (appui court) ou de revenir à l'accueil (appui long).
        </Text>
      </View>
    );

    const renderDeveloperPage = () => (
      <>
        <View style={styles.panel}>
          <OrnamentalHeading title="EXTENSIONS CHROME · BÊTA" />
          <Text style={styles.panelLead}>
            Importe un dossier d'extension Chrome (manifest.json + content_scripts) ou
            ajoute un script JS de test.
          </Text>

          <ParkButton
            title="Importer un dossier d'extension"
            variant="gold"
            onPress={handleImportExtensionFolder}
          />

          <View style={styles.hairline} />

          <TextInput
            style={styles.input}
            placeholder="Nom de l'extension / script"
            placeholderTextColor="#8A696E"
            value={extName}
            onChangeText={setExtName}
          />

          <View style={styles.buttonRow}>
            <ParkButton
              title="Script JS"
              variant={extType === 'script' ? 'gold' : 'secondary'}
              onPress={() => setExtType('script')}
              style={{ flex: 1 }}
            />
            <ParkButton
              title="URL (.js)"
              variant={extType === 'url' ? 'gold' : 'secondary'}
              onPress={() => setExtType('url')}
              style={{ flex: 1 }}
            />
          </View>

          <TextInput
            style={[styles.input, styles.inputMultiline]}
            placeholder={
              extType === 'url'
                ? 'https://exemple.com/extension.js'
                : "console.log('Test extension');"
            }
            placeholderTextColor="#8A696E"
            value={extSource}
            onChangeText={setExtSource}
            multiline={extType === 'script'}
            autoCapitalize="none"
            autoCorrect={false}
          />

          <ParkButton
            title="Ajouter manuellement"
            onPress={handleAddExtension}
            style={{ marginTop: 10 }}
          />

          {extensions.length > 0 && (
            <>
              <View style={styles.hairline} />
              {extensions.map(ext => (
                <View key={ext.id} style={styles.extItem}>
                  <View style={styles.settingRow}>
                    <View style={styles.settingLeft}>
                      <Text style={styles.rowTitle}>{ext.name}</Text>
                      <Text style={styles.rowSubtitle} numberOfLines={1}>
                        {ext.sourceType === 'url' ? 'URL' : 'Extension JS'} •{' '}
                        {ext.source.length} car.
                      </Text>
                    </View>
                    <ParkToggle
                      value={ext.enabled}
                      onChange={v => handleToggleExtension(ext.id, v)}
                    />
                  </View>
                  <View style={[styles.buttonRow, { marginTop: 8 }]}>
                    <ParkButton
                      title="Tester"
                      onPress={() => handleTestExtension(ext)}
                      style={{ flex: 1 }}
                    />
                    <ParkButton
                      title="Supprimer"
                      variant="danger"
                      onPress={() => handleDeleteExtension(ext.id)}
                      style={{ flex: 1 }}
                    />
                  </View>
                </View>
              ))}
            </>
          )}
        </View>

        <View style={[styles.panel, { marginTop: 16 }]}>
          <OrnamentalHeading title="OUTILS DEBUG" />

          <View style={styles.settingRow}>
            <View style={styles.settingLeft}>
              <Text style={styles.rowTitle}>Notif flottante synchro</Text>
              <Text style={styles.rowSubtitle}>Bandeau lors d'un enregistrement</Text>
            </View>
            <ParkToggle
              value={debugPrefs.showSyncToast}
              onChange={v => handleToggleDebugPref('showSyncToast', v)}
            />
          </View>

          <View style={styles.hairline} />

          <View style={styles.settingRow}>
            <View style={styles.settingLeft}>
              <Text style={styles.rowTitle}>Pop-up performances</Text>
              <Text style={styles.rowSubtitle}>FPS et état du navigateur</Text>
            </View>
            <ParkToggle
              value={debugPrefs.showPerfOverlay}
              onChange={v => handleToggleDebugPref('showPerfOverlay', v)}
            />
          </View>

          {Platform.OS === 'android' && (
            <>
              <View style={styles.hairline} />

              <View style={styles.settingRow}>
                <View style={styles.settingLeft}>
                  <Text style={styles.rowTitle}>Logs Discord RPC</Text>
                  <Text style={styles.rowSubtitle}>Journal SDK en temps réel</Text>
                </View>
                <ParkToggle
                  value={discordConfig.debugMode}
                  onChange={handleToggleDiscordDebug}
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
                    <ParkButton
                      title="Rafraîchir"
                      onPress={() => {
                        getDiscordRpcStatus().then(setDiscordStatus).catch(() => {});
                      }}
                      style={{ flex: 1 }}
                    />
                    <ParkButton
                      title="Vider logs"
                      onPress={() => {
                        void clearDiscordDebugLogs();
                      }}
                      style={{ flex: 1 }}
                    />
                  </View>
                </View>
              )}
            </>
          )}
        </View>

        <ParkButton
          title="Masquer le menu Développeur"
          onPress={handleHideBeta}
          style={{ marginTop: 16 }}
        />
      </>
    );

    const renderAboutPage = () => (
      <>
        <View style={styles.aboutHero}>
          <View style={styles.aboutEmblem}>
            <IconTcgCard size={46} />
          </View>
          <Text style={styles.aboutAppName}>{CONFIG.APP_NAME} APP</Text>
          <Text style={styles.aboutTagline}>Version non officielle · Park Rater TCG</Text>
        </View>

        <View style={styles.panel}>
          <OrnamentalHeading title="INFORMATIONS" />

          <TouchableOpacity activeOpacity={0.65} onPress={handleVersionPress}>
            <View style={styles.infoBlock}>
              <Text style={styles.infoLabel}>Version</Text>
              <Text style={styles.infoValueGold}>{appVersion}</Text>
            </View>
          </TouchableOpacity>

          <View style={styles.hairline} />

          <View style={styles.infoBlock}>
            <Text style={styles.infoLabel}>Plateforme</Text>
            <Text style={styles.infoValue}>
              {Platform.OS === 'android' ? 'Android' : 'iOS'} ({Platform.Version})
            </Text>
          </View>

          <View style={styles.hairline} />

          <TouchableOpacity activeOpacity={0.65} onPress={openSiteInBrowser}>
            <View style={styles.infoBlock}>
              <Text style={styles.infoLabel}>Site officiel</Text>
              <Text style={styles.infoValueGold}>park-rater.com</Text>
            </View>
          </TouchableOpacity>
        </View>

        {tapHint && <Text style={styles.hintGold}>{tapHint}</Text>}

        <Text style={styles.hint}>
          Application non officielle réalisée par un fan pour profiter de Park Rater TCG
          sur mobile. Elle n'est pas associée avec l'équipe de Park Rater.
        </Text>
      </>
    );

    return (
      <View style={styles.root}>
        {/* Animated Park Rater golden starfield backdrop */}
        <ParkStarfieldBackground />

        {/* Top Bar styled exactly like Park Rater TCG */}
        <View style={styles.header}>
          {page === 'root' ? (
            <TouchableOpacity
              onPress={onClose}
              style={styles.headerSideLeft}
              activeOpacity={0.7}>
              <Text style={styles.headerActionText}>Fermer</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={() => navigateTo('root')}
              style={styles.headerSideLeft}
              activeOpacity={0.7}>
              <IconChevronLeft size={20} color="#E2C255" />
              <Text style={styles.headerBackText}>Retour</Text>
            </TouchableOpacity>
          )}

          <Text style={styles.headerTitle} numberOfLines={1}>
            ✦ {PAGE_TITLES[page]} ✦
          </Text>

          {page === 'root' ? (
            <View style={styles.headerSideRight} />
          ) : (
            <TouchableOpacity
              onPress={onClose}
              style={styles.headerSideRight}
              activeOpacity={0.7}>
              <Text style={styles.headerActionText}>Fermer</Text>
            </TouchableOpacity>
          )}
        </View>

        <ScrollView
          ref={scrollRef}
          style={styles.container}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled">
          {page === 'root' && renderRootMenu()}
          {page === 'notifications' && renderNotificationsPage()}
          {page === 'discord' && renderDiscordPage()}
          {page === 'display' && renderDisplayPage()}
          {page === 'developer' && renderDeveloperPage()}
          {page === 'about' && renderAboutPage()}
        </ScrollView>
      </View>
    );
  },
);

SettingsScreen.displayName = 'SettingsScreen';
export default SettingsScreen;

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#2C070F',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    minHeight: 54,
    backgroundColor: 'rgba(61, 9, 20, 0.94)',
    borderBottomWidth: 1,
    borderBottomColor: '#6C4E22',
  },
  headerSideLeft: {
    minWidth: 78,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  headerSideRight: {
    minWidth: 78,
    minHeight: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    color: '#E2C255',
    fontFamily: SERIF_FONT,
    fontSize: 15.5,
    letterSpacing: 1.8,
  },
  headerActionText: {
    color: '#E8D5C4',
    fontFamily: SERIF_FONT,
    fontSize: 13.5,
  },
  headerBackText: {
    color: '#E2C255',
    fontFamily: SERIF_FONT,
    fontSize: 13.5,
    marginLeft: -2,
  },
  container: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  content: {
    padding: 16,
    paddingBottom: 44,
  },
  heroPanel: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(60, 10, 19, 0.88)',
    borderWidth: 1,
    borderColor: '#6B4E27',
    padding: 14,
    marginBottom: 18,
  },
  heroCardBox: {
    width: 48,
    height: 48,
    backgroundColor: '#2C070F',
    borderWidth: 1,
    borderColor: '#8A692C',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  heroTextWrap: {
    flex: 1,
  },
  heroTitle: {
    color: '#E2C255',
    fontFamily: SERIF_FONT,
    fontSize: 17,
    letterSpacing: 0.6,
  },
  heroSubtitle: {
    color: '#D4BDB3',
    fontFamily: SERIF_FONT,
    fontSize: 12.5,
    marginTop: 2,
  },
  heroStatusBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#2C070F',
    borderWidth: 1,
    borderColor: '#4ade8066',
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  heroStatusText: {
    color: '#86efac',
    fontFamily: SERIF_FONT,
    fontSize: 11.5,
  },
  panel: {
    backgroundColor: 'rgba(60, 10, 19, 0.86)',
    borderWidth: 1,
    borderColor: '#6B4E27',
    padding: 16,
  },
  ornamentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14,
  },
  ornamentLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#6B4E27',
  },
  ornamentSpark: {
    color: '#C9A43E',
    fontSize: 10,
    marginHorizontal: 7,
  },
  ornamentTitle: {
    color: '#E2C255',
    fontFamily: SERIF_FONT,
    fontSize: 12.5,
    letterSpacing: 1.8,
  },
  panelLead: {
    color: '#E8D9C5',
    fontFamily: SERIF_FONT,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 14,
  },
  panelFootnote: {
    color: '#BFA7A0',
    fontFamily: SERIF_FONT,
    fontSize: 12,
    lineHeight: 18,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
  },
  iconSquare: {
    width: 36,
    height: 36,
    backgroundColor: '#2C070F',
    borderWidth: 1,
    borderColor: '#6B4E27',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 13,
  },
  menuRowCenter: {
    flex: 1,
    marginRight: 8,
  },
  menuTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  menuRowTitle: {
    color: '#F4E8D6',
    fontFamily: SERIF_FONT,
    fontSize: 15,
  },
  menuSubtitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  menuRowSubtitle: {
    color: '#BEA59D',
    fontFamily: SERIF_FONT,
    fontSize: 12,
    flexShrink: 1,
  },
  menuDivider: {
    height: 1,
    backgroundColor: '#56361D',
    marginVertical: 2,
  },
  statusRoundDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 7,
  },
  betaTag: {
    backgroundColor: '#2C070F',
    borderColor: '#E2C255',
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  betaTagText: {
    color: '#E2C255',
    fontFamily: SERIF_FONT,
    fontSize: 9.5,
    letterSpacing: 0.8,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  settingLeft: {
    flex: 1,
    marginRight: 12,
  },
  settingLabel: {
    color: '#C7ADA6',
    fontFamily: SERIF_FONT,
    fontSize: 12,
    letterSpacing: 1.2,
  },
  rowTitle: {
    color: '#F4E8D6',
    fontFamily: SERIF_FONT,
    fontSize: 14.5,
  },
  rowSubtitle: {
    color: '#B89E97',
    fontFamily: SERIF_FONT,
    fontSize: 12,
    marginTop: 2,
  },
  toggleGroup: {
    flexDirection: 'row',
  },
  toggleCell: {
    minWidth: 58,
    paddingVertical: 7,
    paddingHorizontal: 12,
    backgroundColor: '#2C070F',
    borderWidth: 1,
    borderColor: '#6B4E27',
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleCellRight: {
    borderLeftWidth: 0,
  },
  toggleCellActive: {
    backgroundColor: '#E2C255',
    borderColor: '#E2C255',
  },
  toggleCellText: {
    color: '#D8C3B8',
    fontFamily: SERIF_FONT,
    fontSize: 12.5,
  },
  toggleCellTextActive: {
    color: '#2C070F',
  },
  hairline: {
    height: 1,
    backgroundColor: '#56361D',
    marginVertical: 12,
  },
  infoBlock: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  infoLabel: {
    color: '#C7ADA6',
    fontFamily: SERIF_FONT,
    fontSize: 13.5,
  },
  infoValue: {
    color: '#F4E8D6',
    fontFamily: SERIF_FONT,
    fontSize: 13.5,
  },
  infoValueGold: {
    color: '#E2C255',
    fontFamily: SERIF_FONT,
    fontSize: 14,
  },
  hint: {
    color: '#B89E97',
    fontFamily: SERIF_FONT,
    fontSize: 12,
    marginTop: 12,
    marginHorizontal: 4,
    lineHeight: 18,
  },
  hintGold: {
    color: '#E2C255',
    fontFamily: SERIF_FONT,
    fontSize: 12.5,
    marginTop: 10,
    marginHorizontal: 4,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  parkBtn: {
    backgroundColor: '#2C070F',
    borderWidth: 1,
    borderColor: '#6B4E27',
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  parkBtnGold: {
    backgroundColor: '#E2C255',
    borderColor: '#E2C255',
  },
  parkBtnDanger: {
    backgroundColor: '#4A0C16',
    borderColor: '#C94A5A',
  },
  parkBtnText: {
    color: '#F4E8D6',
    fontFamily: SERIF_FONT,
    fontSize: 13,
  },
  parkBtnTextGold: {
    color: '#2C070F',
  },
  parkBtnTextDanger: {
    color: '#F8B4BD',
  },
  input: {
    backgroundColor: '#24050C',
    color: '#F4E8D6',
    fontFamily: SERIF_FONT,
    borderWidth: 1,
    borderColor: '#7A5A2B',
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13.5,
    marginTop: 8,
  },
  inputMultiline: {
    minHeight: 74,
    textAlignVertical: 'top',
  },
  extItem: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#56361D',
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#24050C',
    borderWidth: 1,
    borderColor: '#6B4E27',
    paddingVertical: 9,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  statusText: {
    fontFamily: SERIF_FONT,
    fontSize: 13,
    flexShrink: 1,
  },
  warningText: {
    color: '#E2C255',
    fontFamily: SERIF_FONT,
    fontSize: 12,
    marginBottom: 10,
    lineHeight: 16,
  },
  debugBox: {
    marginTop: 12,
    padding: 10,
    backgroundColor: '#22050B',
    borderWidth: 1,
    borderColor: '#6B4E27',
  },
  debugHeaderText: {
    color: '#E2C255',
    fontFamily: SERIF_FONT,
    fontSize: 11,
    marginBottom: 6,
  },
  debugLogLine: {
    color: '#DEC9C0',
    fontSize: 10.5,
    fontFamily: Platform.OS === 'android' ? 'monospace' : 'Menlo',
    lineHeight: 15,
    marginBottom: 2,
  },
  aboutHero: {
    alignItems: 'center',
    paddingVertical: 18,
    marginBottom: 10,
  },
  aboutEmblem: {
    width: 72,
    height: 72,
    backgroundColor: 'rgba(60, 10, 19, 0.9)',
    borderWidth: 1,
    borderColor: '#8A692C',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  aboutAppName: {
    color: '#E2C255',
    fontFamily: SERIF_FONT,
    fontSize: 19,
    letterSpacing: 1.5,
  },
  aboutTagline: {
    color: '#D4BDB3',
    fontFamily: SERIF_FONT,
    fontSize: 12.5,
    marginTop: 4,
  },
});
