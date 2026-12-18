# Park Rater App — Documentation Technique (Développeurs)

Application mobile React Native (`0.75.4`) + Android natif (Kotlin & C JNI) servant de client dédié pour `park-rater.com`, avec synchronisation automatique de rappels locaux et intégration officielle du **Discord Social SDK**.

> Mention : application non officielle créée par un fan, sans affiliation avec Park Rater. La base technique d'origine provient du projet open source de [MysticSaba](https://mysticsaba.com/), largement modifié, nettoyé et adapté pour Park Rater.

---

## Architecture générale

```text
app/
├── src/
│   ├── App.tsx                         # Cycle de vie global (AppState, reprise Discord RPC & minuteurs)
│   ├── config/
│   │   └── index.ts                    # URL principale (park-rater.com/tcg/parc), User-Agent, config
│   ├── context/
│   │   └── AddressContext.tsx          # Résolution et persistance de l'adresse / miroirs
│   ├── screens/
│   │   ├── BrowserScreen.tsx           # Écran principal : WebView, barre d'outils, bouton Retour, overlays debug
│   │   ├── SettingsScreen.tsx          # Réglages : minuteurs 23h/8h, affichage, Discord RPC, section Bêta cachée
│   │   └── UpdateScreen.tsx            # Interface de mise à jour APK
│   ├── components/
│   │   ├── WebViewBrowser.tsx          # WebView + injection JS (bridge, observer SPA timers & URL)
│   │   ├── BrowserToolbar.tsx          # Barre d'outils Android
│   │   ├── MiniPill.tsx                # Indicateur discret quand la barre d'outils est masquée
│   │   └── ...
│   ├── services/
│   │   ├── discordRpc.ts               # Logique Rich Presence dynamique par URL + wrapper DiscordRpcModule
│   │   ├── boosterNotifications.ts     # Gestion & planification des minuteurs Parc (23h) et Booster (8h)
│   │   ├── chromeExtensions.ts         # Import/injection de scripts utilisateur (section Bêta)
│   │   ├── debugPrefs.ts               # Préférences debug (toast synchro, compteur FPS)
│   │   ├── apkInstaller.ts             # Lecture version locale & installateur APK Android
│   │   └── addressResolver.ts          # Configuration de l'URL cible
├── android/
│   ├── gradle.properties               # Config Gradle, Hermes activé, architectures cibles
│   └── app/
│       ├── build.gradle                # ABI splits, prepareDiscordSdk, dépendances
│       ├── libs/
│       │   └── discord_partner_sdk.aar # Discord Social SDK Android officiel (v1.11.25943)
│       └── src/main/
│           ├── AndroidManifest.xml     # Permissions, services, deep link OAuth2 Discord
│           ├── cpp/
│           │   ├── CMakeLists.txt      # Compile parkraterdiscord (pure C, ANDROID_STL=none)
│           │   └── discord/
│           │       ├── cdiscord.h      # Header C officiel du Discord Social SDK
│           │       ├── discordpp.h     # Header C++ officiel (référence)
│           │       └── discord_bridge.c# Pont JNI entre libdiscord_partner_sdk.so et Kotlin
│           └── java/com/parkrater/app/
│               ├── MainActivity.kt     # Initialise DiscordSocialSdkInit.setEngineActivity(this)
│               ├── MainApplication.kt  # Enregistrement des packages React Native natifs
│               ├── discord/            # DiscordSocialBridge, DiscordRpcService, DiscordRpcModule
│               ├── notifications/      # BoosterNotificationModule & BoosterNotificationReceiver
│               ├── extensions/         # ChromeExtensionModule
│               └── update/             # UpdateModule
└── ios/
    └── ParkRater/                      # Base React Native iOS (WebView + barre Liquid Glass)
```

---

## Fonctionnement détaillé des modules principaux

### 1. Navigateur WebView & Détection SPA (`WebViewBrowser.tsx` & `BrowserScreen.tsx`)

- **`WebViewBrowser.tsx` & OAuth Google in-app** :
  - Les popups et flux OAuth (Google, Discord, Firebase, Supabase...) s'ouvrent dans un modal WebView interne partageant le même `CookieManager` (et le patch `react-native-webview` masque `X-Requested-With` via `setRequestedWithHeaderOriginAllowList` afin d'éviter `403 disallowed_useragent`), supprimant la redirection navigateur et l'écran blanc au retour.
  - Récupération automatique via `onRenderProcessGone` / `onContentProcessDidTerminate` et gestion `onNewIntent` / `Linking` dans `MainActivity.kt` & `BrowserScreen.tsx`.
- **`PARK_RATER_TIMER_OBSERVER_JS`** (injecté via `injectedJavaScriptBeforeContentLoaded` sur le frame principal) :
  - **Suivi de navigation SPA** : intercepte `history.pushState`, `history.replaceState`, `popstate` et `hashchange` pour détecter immédiatement tout changement de route côté client (ex. `/tcg/parc` -> `/games`) et envoie un message `PARK_RATER_URL_CHANGE` à React Native.
  - **Détection des compteurs Parc (23h) & Booster (8h)** :
    - Intercepte `window.fetch` et `XMLHttpRequest` pour lire `freeNextAt` / `harvestedToday` dans les réponses JSON.
    - Sur les pages `/tcg` uniquement, lit les sélecteurs CSS dédiés (`.tp-harvested-long`, `[data-tuto="shop-next"]`, etc.) et n'utilise un fallback `document.body.textContent` (sans `innerText` afin d'éviter les recalculs de layout synchrones) qu'avec un throttling de 2,5 s.
    - Envoie `PARK_RATER_TIMER_SYNC` vers `boosterNotifications.ts`.

### 2. Notifications Parc & Booster (`boosterNotifications.ts` + `BoosterNotificationModule.kt`)

- Stocke l'état des deux minuteurs (`parc` et `booster`) dans `AsyncStorage`.
- Programme des alarmes natives Android via `BoosterNotificationModule` et `BoosterNotificationReceiver` pour notifier l'utilisateur même lorsque l'application est fermée.
- Supporte la répétition automatique (cycle 23h / 8h) et le réglage manuel en heures/minutes.

### 3. Discord Rich Presence officiel (`Discord Social SDK`)

L'application n'utilise **pas** de token utilisateur personnel ni de connexion WebSocket brute. Elle s'appuie sur le **Discord Social SDK** officiel (`libs/discord_partner_sdk.aar`, Application ID lu depuis `android/local.properties`) :

1. **Authentification OAuth2 PKCE unique (`authorize`)**
   - `MainActivity.kt` fournit l'activité courante via `DiscordSocialSdkInit.setEngineActivity(this)`.
   - `DiscordRpcModule.authorize()` appelle `DiscordSocialBridge.authorize(appId)` -> `discord_bridge.c` génère un `Discord_AuthorizationCodeVerifier` (PKCE) et lance `Discord_Client_Authorize` avec les scopes `Discord_Client_GetDefaultPresenceScopes` (`openid sdk.social_layer_presence`).
   - L'activité `com.discord.socialsdk.AuthenticationActivity` (déclarée dans `AndroidManifest.xml` avec le schéma `${discordAuthScheme}:/authorize/callback`) ouvre l'application Discord installée (ou un Chrome Custom Tab en repli) et récupère le code OAuth2.
   - `Discord_Client_GetToken` échange le code contre `access_token` + `refresh_token` + `expires_in`.

2. **Persistance & Rafraîchissement automatique (`DiscordRpcService.kt`)**
   - Les jetons OAuth2 sont stockés dans `SharedPreferences` (`park_rater_discord_rpc`).
   - `DiscordRpcService` tourne en `ForegroundService` (`FOREGROUND_SERVICE_TYPE_DATA_SYNC`, `START_STICKY`) avec un `WakeLock` partiel et pompe `Discord_RunCallbacks()` toutes les 100 ms sur un thread dédié (`DiscordSocialSdkThread`).
   - Avant expiration (`expiresAtMs - 1h`) ou lors du callback `onTokenExpired`, le service appelle automatiquement `Discord_Client_RefreshToken`. L'utilisateur reste connecté indéfiniment tant qu'il ne clique pas sur **Déconnecter le compte Discord**.

3. **Rich Presence dynamique par route (`discordRpc.ts` -> `discord_bridge.c`)**
   - `buildDiscordPresenceForUrl(url, config)` détermine l'activité selon l'URL, avec le bouton **`Rejoindre notre Discord`** (`https://discord.gg/hTWqTmttD4`) affiché en permanence sur toutes les sections :
     - `/tcg` ou `/tcg/*` : asset `tcg`, badge `logo`, texte `Joue au TCG · On vous conseille aussi !` + sous-section, boutons **`Faire mon parc`** et **`Rejoindre notre Discord`**.
     - `/games`, `/mini-jeux`, `/jeux` : asset `games`, badge `logo`, texte `Fait des mini-jeux` / `Arriverez-vous à le battre ?`, boutons **`Joue aux jeux !`** et **`Rejoindre notre Discord`**.
     - Autres pages : asset `logo`, texte `Navigue sur Park Rater` / `Tu connais pas ? Rejoins-nous !`, boutons **`Visiter le site`** et **`Rejoindre notre Discord`**.
   - `discord_bridge.c` renseigne `Discord_ActivityAssets`, `Discord_Activity_AddButton` (jusqu'à 2 boutons), `DetailsUrl`, `StateUrl`, `LargeUrl`, `Timestamps`, et `SupportedPlatforms = Android | Desktop`.
   - Si Discord renvoie `Unable to resolve ... asset` (assets non encore propagés sur le portail), `DiscordRpcService` bascule automatiquement sans image pour ne pas bloquer l'affichage du texte et des boutons.

4. **Mode Debug caché**
   - Appuyer 7 fois sur **Version** dans **À propos** débloque la section **Bêta** dans `SettingsScreen.tsx`.
   - Elle regroupe les options avancées : import d'extensions JS, toast de synchro, compteur FPS et **Logs Discord RPC (Debug)** (alimenté par `Discord_Client_AddLogCallback` et les événements Kotlin). Pour éviter toute charge inutile sur le pont React Native en usage normal, la diffusion des logs n'est activée que lorsque le mode debug est ouvert (`setDebugEnabled(true)`).

---

## Prérequis de build

- **Node.js** 18+
- **JDK 17**
- **Android SDK 35**, **Build Tools 35.0.0**, **NDK 26.1.10909125**, **CMake 3.22.1**
- **`app/android/app/libs/discord_partner_sdk.aar`** + headers `cdiscord.h` / `discordpp.h` dans `app/android/app/src/main/cpp/discord/` (déjà présents dans le dépôt source).

---

## Commandes de développement et build

```bash
# 1. Installer les dépendances JS
npm install

# 2. Vérifier TypeScript
npx tsc --noEmit

# 3. Générer l'APK Android Release (universel)
cd android
./gradlew assembleRelease
```

### APK généré (`android/app/build/outputs/apk/release/`)

- `app-release.apk` : APK universel compatible avec toutes les architectures Android (`armeabi-v7a`, `arm64-v8a`, `x86`, `x86_64`).

---

## Configuration Discord Developer Portal (obligatoire avant compilation)

Pour des raisons de sécurité, aucun identifiant ou clé d'application Discord n'est inclus dans le dépôt GitHub. Avant de compiler l'APK :
1. Créer une application sur le portail développeur Discord.
2. Onglet **OAuth2** : activer **Public Client** et ajouter la redirection `discord-<APPLICATION_ID>:/authorize/callback`.
3. Onglet **Discord Social SDK** : activer le Social SDK et placer `discord_partner_sdk.aar` dans `android/app/libs/`.
4. Onglet **Rich Presence -> Art Assets** : uploader les 3 icônes 512x512 nommées `tcg`, `games` et `logo`.
5. Créer le fichier `app/android/local.properties` (ignoré par Git) avec :
   ```properties
   DISCORD_APP_ID=<VOTRE_APPLICATION_ID_DISCORD>
   ```
