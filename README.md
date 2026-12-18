# Park Rater App (Version non officielle)

Application mobile Android dédiée au site **Park Rater** (`park-rater.com`) et à son jeu de cartes **Park Rater TCG**.

> Avertissement : application non officielle réalisée par un fan. Elle n'est pas associée avec l'équipe de Park Rater.

Rejoindre la communauté Discord : [https://discord.gg/hTWqTmttD4](https://discord.gg/hTWqTmttD4)

---

## À quoi sert l'application ?

Park Rater App permet d'utiliser **Park Rater** sur téléphone comme une véritable application, avec des outils pratiques intégrés :

1. **Navigation plein écran et connexion Google intégrée**
   - Ouvre directement Park Rater TCG sans les onglets ni l'encombrement d'un navigateur classique.
   - Permet de masquer la barre d'adresse et/ou les boutons de navigation (avec un petit indicateur discret en bas de l'écran : appui court pour les paramètres, appui long pour revenir à l'accueil).
   - Connexion Google / OAuth directement gérée dans l'application avec conservation de la session.

2. **Rappels automatiques (Notifications)**
   - **Récolte Parc (23h)** et **Booster offert (8h)** : dès que tu visites la page du parc ou la boutique, l'application lit le temps restant et programme automatiquement une notification pour ne rien oublier.
   - Possibilité aussi de régler ou tester un minuteur manuellement depuis les paramètres.

3. **Statut Discord automatique (Rich Presence officiel)**
   - Connexion en un clic via l'autorisation officielle **Discord (OAuth2)** : une seule connexion suffit, le statut reste actif ensuite tant que tu ne te déconnectes pas.
   - Possibilité de garder le statut actif même quand l'application est en arrière-plan.
   - Le texte, l'icône et les boutons sur Discord changent automatiquement selon la page visitée, avec le bouton **Rejoindre notre Discord** affiché en permanence :

| Section visitée | Icône affichée | Texte affiché sur Discord | Boutons affichés |
| :--- | :---: | :--- | :--- |
| `/tcg/...` | ![Carte TCG](discord-assets/tcg.png) | **Joue au TCG · On vous conseille aussi !** + action en cours | `Faire mon parc` + `Rejoindre notre Discord` |
| `/games` ou mini-jeux | ![Manette Mini-jeux](discord-assets/games.png) | **Fait des mini-jeux** · **Arriverez-vous à le battre ?** | `Joue aux jeux !` + `Rejoindre notre Discord` |
| Reste du site | ![Logo Park Rater](discord-assets/logo.png) | **Navigue sur Park Rater** · **Tu connais pas ? Rejoins-nous !** | `Visiter le site` + `Rejoindre notre Discord` |

*(Remarque : sur Discord, les boutons personnalisés d'un profil sont visibles par les autres utilisateurs sur Discord PC / Web, pas sur sa propre carte de profil.)*

---

## Aperçu de l'application (Captures d'écran)

Ajoute tes captures d'écran dans le dossier `docs/screenshots/` avec les noms ci-dessous pour les afficher ici :

- **Accueil / Vue TCG** : `docs/screenshots/accueil-tcg.png`
  ![Accueil TCG](docs/screenshots/accueil-tcg.png)

- **Paramètres et minuteurs (23h / 8h)** : `docs/screenshots/parametres-timers.png`
  ![Paramètres et minuteurs](docs/screenshots/parametres-timers.png)

- **Paramètres Discord Rich Presence** : `docs/screenshots/parametres-discord.png`
  ![Paramètres Discord](docs/screenshots/parametres-discord.png)

- **Rendu sur le profil Discord** : `docs/screenshots/profil-discord.png`
  ![Rendu profil Discord](docs/screenshots/profil-discord.png)

---

## Installation sur Android

1. Télécharge l'APK universel **`app-release.apk`** depuis les Releases GitHub (compatible avec tous les appareils Android).
2. Autorise l'installation d'applications provenant de sources inconnues si Android le demande.
3. Ouvre l'application, va dans les paramètres et connecte ton compte Discord si tu souhaites activer le Rich Presence.

---

## Code source & Crédits

- Le code source complet de l'application est disponible dans [`app/`](app/) avec la documentation technique développeur dans [`app/README.md`](app/README.md).
- **Origine / Crédits** : la base initiale de ce projet provient du code source partagé par **MysticSaba** ([https://mysticsaba.com/](https://mysticsaba.com/)), qui a été profondément modifié, nettoyé et adapté pour répondre aux besoins spécifiques de Park Rater (suppression des modules streaming/DNS/proxy/Cast, ajout des rappels 23h/8h, intégration officielle du Discord Social SDK et gestion OAuth WebView).
