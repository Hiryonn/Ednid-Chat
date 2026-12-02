# Midcord

> Anciennement « Ednid Chat ». Le dépôt GitHub garde le nom `Ednid-Chat`.

Messagerie façon Discord pour la suite Ednid Factory : serveurs, salons texte et vocaux, messages privés, amis, vidéo et partage d'écran.

## Ce qu'il fait

- **Profils** : avatar, bannière (image ou couleur), bio « À propos de moi », pronoms, statut personnalisé, pseudo et avatar différents par serveur ; changement du nom d'utilisateur, de l'e-mail et du mot de passe.
- **Serveurs** : icône, bannière et description, salons textuels et vocaux rangés en catégories repliables (glisser-déposer pour réorganiser), sujet de salon, salons privés réservés à certains rôles.
- **Rôles et permissions** : rôles colorés, affichés séparément dans la liste des membres, 15 permissions (administrateur, gérer le serveur / les rôles / les salons / les messages, expulser, bannir, exclure temporairement, inviter, écrire, joindre des fichiers, réagir, vocal, @everyone, pseudo). Hiérarchie : on ne gère que les rôles et membres en dessous de soi.
- **Modération** : expulsion, bannissement avec raison (et levée), exclusion temporaire, invitations temporaires ou à usage limité.
- **Messages** : réactions émoji, messages épinglés, recherche avancée (voir plus bas), en temps réel, mise en forme (`**gras**`, `*italique*`, `__souligné__`, `~~barré~~`, `` `code` ``, blocs de code, `> citation`, `||spoiler||`), liens, mentions `@pseudo` et `@everyone`, réponses, modification, suppression, « … est en train d'écrire ».
- **Échappements** : `\*`, `\_`, `\|`… affichent le caractère tel quel.
- **Écrire comme sur Discord** : sélectionne du texte pour la barre de mise en forme (gras, italique, souligné, barré, code, bloc de code, spoiler, citation) ou Ctrl+B / I / U / E ; titres `#`, `##`, `###`, petit texte `-#`, listes `-` et `1.`, citations `>` et `>>>`, liens masqués `[texte](https://…)`. Tape `@` pour mentionner un membre, `#` pour un salon et `:` pour un émoji de serveur (flèches + Entrée ou Tab).
- **Fichiers** : images, vidéos, sons et tout fichier jusqu'à 50 Mo (bouton +, glisser-déposer ou coller une capture) ; images et vidéos marquables en **spoiler** (bouton ▒ avant l'envoi).
- **Amis** : demandes par nom d'utilisateur, acceptation, liste en ligne, messages privés.
- **Vocal** : salons vocaux et appels privés avec sonnerie, détection de la voix, couper le micro / sourdine, volume par personne (clic droit), suppression du bruit et de l'écho.
- **Suppression de bruit avancée** (Paramètres → Voix et vidéo) : retire le bruit de fond constant (ventilateur, PC, clim) et coupe le micro entre les phrases (clavier, souris), avec une intensité réglable et un bouton « M'écouter ». Calculée sur le PC (`renderer/denoise.js`).
- **Polices** (Paramètres → Apparence) : 18 polices, import d'une police perso (.ttf, .otf, .woff, .woff2) et taille du texte, pour soi ; police du pseudo visible par tous (Mon profil → Personnalisation).
- **Clic droit sur un membre** (salon vocal, appel, liste des membres, messages) : voir le profil, message, volume, le rendre muet pour soi, regarder son stream, et pour les modérateurs vue modération, exclure, rôles, expulser, bannir.
- **Streams à la demande** : un partage d'écran n'est pas affiché tant qu'on ne clique pas sur « Regarder le stream » (ni image ni son) ; « Arrêter de regarder » le referme.
- **Vidéo** : caméra et **partage d'écran** (écran entier ou fenêtre, avec le son du PC), vignette agrandie et plein écran.
- **Notifications** : messages privés, mentions et appels, badges non lus, sons, réduction dans la zone de notification à la fermeture.
- **Forums** : salons forum où chaque publication a un titre, des étiquettes et son propre fil de réponses ; recherche, filtre par étiquette, tri, publications épinglées ou verrouillées par les modérateurs.
- **Annonces** : salons d'annonces où seuls les membres avec « Publier des annonces » écrivent ; bouton **Suivre** pour recopier les annonces dans un salon d'un autre serveur, et bouton **Publier** sur chaque annonce.
- **Vue modération** : depuis la carte de profil (bouclier) ou l'onglet **Modération** des paramètres du serveur : âge du compte, date d'arrivée, messages récents et nombre de messages, historique des sanctions, permissions, et actions rapides (exclure, supprimer ses messages récents, expulser, bannir). Filtres « exclus », « arrivés depuis 24 h », « comptes de moins de 7 jours ».
- **Journal de modération** : qui a exclu, expulsé, banni, supprimé un message, changé un rôle ou un salon, ajouté un émoji… visible par les modérateurs.
- **Bannières de serveur** : image (GIF animé accepté) ou couleur, affichée en haut des salons et dans l'aperçu d'invitation (avant de rejoindre).
- **Façon Nitro, offert à tout le monde** :
  - **émojis de serveur** (100 par serveur, GIF animés compris) utilisables partout : autres serveurs, messages privés, réactions ; tape `:nom:` ou choisis-les dans le sélecteur ;
  - **stickers** (30 par serveur), envoyés en grand depuis le bouton sticker ;
  - **super réactions** animées (bouton étincelles ou case « Super réaction » du sélecteur) ;
  - **profils personnalisés** : thème de profil en deux couleurs, 8 décorations d'avatar animées, style du nom (couleur, dégradé, lueur, scintillement), avatar et bannière animés (GIF).
- **Aperçus de liens** : vidéos YouTube lisibles dans le salon, tweets (X), articles et images affichés sous le message. Les pages sont lues par l'appli sur ton PC (adresses locales refusées), désactivable dans Paramètres → Notifications.
- **Fils** dans les salons textuels : « Créer un fil » au survol d'un message (ou bouton + → Créer un fil), fils actifs sous le salon dans la barre latérale, liste complète avec le bouton Fils en haut.
- **Notifications par serveur et par salon** : clic droit (ou bouton cloche) → rendre muet 15 min / 1 h / 8 h / 24 h / toujours, « Tous les messages », « Seulement les @mentions » ou « Rien », ignorer @everyone. **Mentions de rôle** : `@Modo` notifie tous les membres du rôle (réglable par rôle : « Tout le monde peut le mentionner »).
- **Non-lus synchronisés** entre tes PC, ligne rouge **Nouveaux messages** et bandeau « Aller au premier non-lu » / « Marquer comme lu » ; « Marquer comme lu » sur un serveur ou un dossier.
- **Sondages** (bouton + → Créer un sondage) : jusqu'à 10 réponses avec émoji, une ou plusieurs réponses, durée de 1 h à 1 semaine, résultats en direct.
- **Évènements** : « Évènements » en haut des salons, avec date, durée, salon vocal ou lieu, bouton « Ça m'intéresse » et rappel 15 minutes avant puis au début (permission « Gérer les évènements »).
- **Messages vocaux** : maintiens le bouton micro de la zone de saisie (5 minutes maximum, sors du bouton pour annuler) ; lecture avec forme d'onde.
- **Appui pour parler** (Paramètres → Voix et vidéo) : une touche au choix (lettre, F1 à F12, Maj, Ctrl, Alt, boutons latéraux de souris…), qui marche aussi quand tu es dans un jeu, et délai de relâche.
- **Soundboard** : bouton étincelles du panneau vocal, 6 sons de base et jusqu'à 24 sons par serveur (6 s, 512 Ko, onglet Soundboard des paramètres du serveur) ; volume et désactivation dans Paramètres → Voix et vidéo.
- **Nameplates** (Paramètres → Mon profil → Personnalisation) : un décor derrière ton pseudo, visible par tes amis dans leur liste de MP, dans la liste des membres, la liste d'amis et ta barre du bas. 8 décors en collection 1 (Sakura, Océan, Aurore boréale, Galaxie, Forêt de nuit, Crépuscule, Synthwave, Bonbons) et 8 animés en collection 2 (Pluie néon, Lucioles, Neige, Bulles, Matrix, Braises, Cosmos, Holographique).
- **Cadres d'avatar, collection 2** (animés) : Oreilles de chat, Auréole, Lianes, Cyber, Clair de lune, Bulles, Branche de sakura, Orbite. La pastille de statut reste visible par-dessus tous les cadres.
- **Tes propres cadres et nameplates** : crée-les avec l’appli **Better Midcord** (dans le launcher) ou reçois-les d'un ami, puis Mon profil → Personnalisation → « Importer un cadre » / « Importer une nameplate ». Le dessin est vérifié (rien d'actif ni de chargé depuis Internet) puis mis en ligne avec ton profil : tout le monde le voit sur toi.
- **Mode jeu** (Paramètres → Voix et vidéo) : quand un jeu est lancé (Valorant, LoL, CS2, Fortnite, Apex, Genshin, Minecraft… ou un .exe que tu ajoutes), ou tout le temps, Midcord passe en priorité basse, envoie une voix plus légère, coupe ses animations, utilise la suppression de bruit de Chromium, et met en pause caméras et streams quand il est caché derrière le jeu. En option : couper l'accélération matérielle (après redémarrage).
- **Dossiers de serveurs** : glisse un serveur sur un autre pour créer un dossier, sur un dossier pour l'y ranger, ou entre deux icônes pour changer l'ordre ; clic droit pour le nom, la couleur ou le dissoudre. Ordre et dossiers suivent ton compte.
- **Webhooks et bots** (paramètres du serveur → Webhooks et bots) : une adresse secrète qui poste dans un salon (GitHub, scripts, outils compatibles avec les webhooks Discord), messages avec le badge BOT et des cartes ; et un **bot du serveur** sans rien héberger : message de bienvenue et réponses automatiques (`{user}`, `{server}`, `{channel}`, `{dé}`).
- **AutoMod** (paramètres du serveur → AutoMod) : mots interdits (avec `*` pour les variantes, sans tenir compte des majuscules et accents), liens sauf vers une liste de sites, mentions en masse, anti-spam (messages trop rapides ou répétés, avec exclusion automatique), délai pour les comptes tout neufs et les nouveaux arrivants, **anti-raid** (trop d'arrivées d'un coup = arrivées fermées un moment, réouverture en un clic). C'est la base Supabase qui applique les règles, donc impossible à contourner ; le propriétaire et les modérateurs ne sont jamais bloqués. Chaque blocage apparaît dans le journal de modération (filtre « AutoMod ») et dans l'historique du membre, et la personne voit pourquoi son message n'est pas passé.
- **Accueil et règles** (paramètres du serveur → Accueil et règles) : un écran d'arrivée avec message de bienvenue, règles à accepter avant de pouvoir écrire, et jusqu'à 5 questions dont les réponses donnent des rôles (« À quoi tu joues ? » → Valorant, Minecraft…). Menu du serveur → **Règles et rôles** pour changer ses réponses. Seuls les rôles sans permission de gestion peuvent être donnés ainsi.
- **Rôles par réaction** : survole un message → bouton bouclier → associe un émoji à un rôle. Les membres réagissent (ou cliquent sur le rôle sous le message) pour le prendre, et retirent leur réaction pour le rendre.
- **Modèles de serveur** : à la création, pars de zéro ou d'un modèle (Entre amis, Gaming, Études, Communauté, Club ou association) avec catégories, salons, rôles, accueil et AutoMod déjà prêts. Paramètres du serveur → **Modèle du serveur** pour télécharger l'organisation de ton serveur en `.mctemplate` (sans messages ni membres) ; un ami la recrée avec « Importer un modèle ».
- **Relais vocal LiveKit** (si tu le mets en place, voir plus bas) : les salons vocaux ne laguent plus à plusieurs ni avec un stream ; on ne télécharge un stream que quand on le regarde.
- **Mini-jeux dans le salon vocal** (bouton manette 🎮 de la barre du salon) : **Dessine et devine** (chacun son tour choisit un mot parmi trois et dessine, les autres devinent ; indices au fil du temps, 80 s par tour), **Quiz** (10 questions, plus tu réponds vite plus tu gagnes de points) et **Échecs** (un contre un avec toutes les règles, les autres regardent). Ceux qui arrivent dans le salon pendant une partie la rejoignent. Code : `renderer/games.js`.
- **Regarder et écouter ensemble** : dans un salon vocal, une barre au-dessus des boutons montre qui regarde un animé dans Ednid Anime ou écoute de la musique dans Spot-On, avec **Regarder avec** / **Écouter avec** : ton logiciel s'ouvre et se synchronise sur le sien. Le même bouton apparaît sur la carte de profil.
- **Volume des voix** : le niveau de base est plus fort (100 % dans Midcord ≈ 100 % de Discord) ; les volumes que tu avais montés au-dessus de 100 % sont ajustés pour garder le même rendu.
- **Partage d'écran plus léger** : qualité « Fluide » (720p 30 i/s, pour les jeux) ou « Net » (1080p 15 i/s, pour du texte) ; l'image n'est envoyée qu'aux personnes qui regardent vraiment le stream. Si l'affichage plante, Midcord se recharge tout seul et note la cause dans `%APPDATA%\Ednid Chat\crash.log`.
- **Recherche avancée** (case en haut à droite) : dans un serveur, cherche dans tous les salons que tu peux lire, résultats groupés par salon ; dans un message privé, dans la conversation. Filtres proposés pendant la saisie : `from:pseudo`, `in:salon`, `has:image` / `vidéo` / `lien` / `fichier` / `épinglé`, `before:01/12/2026`, `after:hier`, `during:2026-12-01`, `"mots exacts"`. Cliquer un résultat ouvre le salon et va au message. Code : `renderer/search.js`.
- **Messages programmés** : bouton + de la zone de saisie → **Programmer l’envoi** (ou Ctrl+Maj+Entrée) : « Dans 1 heure », « Ce soir à 20 h », « Demain à 9 h », « Lundi à 9 h » ou date au choix. Le message part même si Midcord est fermé (voir « Mettre à jour la base »). Bandeau au-dessus de la zone de saisie, et bouton horloge en haut à droite pour les voir, les modifier, les envoyer tout de suite ou les annuler. Au moment de l’envoi, les règles du salon s’appliquent comme d’habitude (droit d’écrire, exclusion, AutoMod) ; s’il ne peut pas partir, Midcord te dit pourquoi.
- **Rappels** : survole un message → horloge → « Dans 20 minutes », « Dans 1 heure », « Demain à 9 h »… À l’heure dite : notification et bouton « Aller au message ». Visibles par toi seul, sur tous tes PC. Code : `renderer/scheduled.js`.
- **Thème et accent du launcher** : comme Spot-On, Ednid Anime et PhotoDraw, Midcord suit le thème clair ou sombre et la couleur d’accent choisis dans le launcher Ednid Factory, en direct (Paramètres → Apparence pour le désactiver). Un thème Better Midcord activé passe par-dessus. Code : `renderer/appearance.js` et `ednid-link.js` (copie de `sdk/ednid-link.js` du launcher).
- **Activité Ednid Factory** : ce que tes amis font dans les logiciels Ednid Factory (« Édite la carte 3 », « Écoute … », « Joue à … ») s'affiche dans la liste d'amis, les messages privés, la liste des membres et la carte de profil, avec un bouton **Rejoindre** pour les jeux qui le permettent et **Profil Ednid Factory**. Nécessite le launcher Ednid Factory et son fichier `supabase/launcher.sql` lancé dans le même projet Supabase ; sinon, rien ne change. Code : `renderer/launcher.js`.

## Better Midcord (thèmes et plugins)

Comme BetterDiscord, mais intégré : **Paramètres → Better Midcord → Thèmes et plugins**.

- **Thèmes** : 7 fournis (OLED, Clair, Verre, Néon, Forêt, Sakura, Océan), cumulables. Un thème est un fichier `.theme.css` à déposer dans `%APPDATA%\Ednid Chat\themes` (bouton « Ouvrir le dossier ») : il s'applique tout seul et se recharge à chaque enregistrement.
- **CSS perso** : zone d'édition appliquée en direct, par-dessus les thèmes. Variables : `--bg-0` à `--bg-4`, `--text`, `--text-2`, `--muted`, `--msg-text`, `--accent`, `--line`, `--radius`.
- **Plugins** : 5 fournis (Journal des messages supprimés et modifiés, Heure exacte, Commandes fun `/shrug /roll /coin /8ball…`, Compteur de caractères, Lecteur vocal). Un plugin est un fichier `.plugin.js` dans `%APPDATA%\Ednid Chat\plugins`, rechargé à chaud. « Créer un exemple » écrit un plugin commenté à modifier.

En-tête d'un thème ou d'un plugin :

```js
/**
 * @name Mon plugin
 * @description Ce qu'il fait
 * @author Moi
 * @version 1.0.0
 */
module.exports = class {
  start() {
    Midcord.commands.add('bonjour', 'Dit bonjour', args => '👋 Bonjour ' + (args || 'tout le monde') + ' !');
    Midcord.on('message', m => console.log(m.content));
  }
  stop() {} // tout ce qui est ajouté avec Midcord.* est retiré automatiquement
};
```

API `Midcord` : `toast`, `me`, `profile`, `displayName`, `current`, `messages`, `send`, `refresh`, `on('message' | 'messageUpdate' | 'messageDelete' | 'render' | 'navigate')`, `commands.add`, `composer.addButton`, `css.inject`, `data.get/set`, `ui.h / icon / openModal / markdown`. La liste complète est dans l'onglet Plugins (« Écrire un plugin »). Un plugin peut tout faire avec ton compte : Midcord demande confirmation avant d'activer un plugin qui n'est pas fourni.

## Mettre à jour la base (version 1.9)

Après une mise à jour de Midcord, relance **tout** le fichier [`supabase/schema.sql`](supabase/schema.sql) dans **SQL Editor** puis **Run** : il ne fait qu'ajouter ce qui manque (forums, annonces, journal, émojis, stickers, super réactions, profils, et en 1.5 sondages, fils, évènements, soundboard, webhooks, bots, non-lus et préférences synchronisés, en 1.6 et 1.7 nameplates et cadres importés, en 1.8 AutoMod, accueil et règles, rôles par réaction, en 1.9 recherche avancée, messages programmés et rappels). Tant que ce n'est pas fait, les nouveautés restent vides mais le reste marche (la recherche fonctionne en mode simple).

**Messages programmés quand Midcord est fermé** : le script active l’extension **pg_cron** de Supabase et crée la tâche `midcord-messages-programmes`, qui envoie chaque minute les messages arrivés à l’heure. Si pg_cron n’a pas pu être activé (message « pg_cron indisponible » dans les résultats), active-le dans **Database → Extensions** (cherche « pg_cron ») puis relance le script : en attendant, les messages programmés partent dès que leur auteur ouvre Midcord.

### Relais vocal LiveKit Cloud (facultatif, conseillé pour les grands salons)

Sans relais, chacun envoie sa voix, sa caméra et son stream à **tous** les autres : à partir de 5 ou 6 personnes, ou avec un stream, la connexion montante sature et le jeu lague. Avec le relais [LiveKit Cloud](https://cloud.livekit.io), chacun envoie une seule fois et LiveKit redistribue. Les appels privés restent en direct.

1. Crée un compte sur [cloud.livekit.io](https://cloud.livekit.io) et un projet. Dans **Settings → API keys**, crée une clé : note l'adresse du projet (`wss://….livekit.cloud`), l'**API Key** et l'**API Secret**.
2. Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**, nomme-la `midcord-livekit`, colle le contenu de [`supabase/functions/midcord-livekit/index.ts`](supabase/functions/midcord-livekit/index.ts) et déploie (laisse **Enforce JWT verification** coché).
3. Supabase → **Edge Functions** → **Secrets** : ajoute `LIVEKIT_URL`, `LIVEKIT_API_KEY` et `LIVEKIT_API_SECRET`.

C'est tout : Midcord passe tout seul par le relais dans les salons vocaux des serveurs. La fonction vérifie à chaque fois que la personne a le droit d'entrer dans le salon, et la clé secrète ne quitte jamais Supabase. Si le relais ne répond pas (quota atteint, coupure), Midcord se connecte en direct. Tout le salon doit avoir Midcord 1.8.0 ou plus pour s'entendre.

L'offre gratuite de LiveKit comprend 5 000 minutes-participant par mois (une personne connectée pendant une minute = une minute) : à 4 pendant 1 h, c'est 240 minutes. Au-delà, l'offre « Ship » est payante.

### Relier GitHub à un salon (facultatif)

1. Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**, nomme-la `midcord-webhook`, colle le contenu de [`supabase/functions/midcord-webhook/index.ts`](supabase/functions/midcord-webhook/index.ts) et déploie. Dans les réglages de la fonction, décoche **Enforce JWT verification** (GitHub n'envoie pas de clé Supabase ; c'est l'adresse secrète du webhook qui protège).
2. Dans Midcord : paramètres du serveur → **Webhooks et bots** → **Nouveau webhook**, choisis le salon, puis **Copier l'adresse**.
3. Sur GitHub, dans le dépôt : **Settings → Webhooks → Add webhook**, colle l'adresse, Content type `application/json`, choisis les évènements (push, versions, tickets, pull requests, étoiles…). Le « ping » de GitHub poste un ✅ dans le salon.

Sans la fonction, un webhook marche quand même pour les scripts : **Copier un exemple curl** donne la commande (format Discord : `content`, `username`, `avatar_url`, `embeds`). Le launcher ou un script de publication peut ainsi annoncer chaque nouvelle version.

## Comment ça marche

L'appli parle à un projet **Supabase** (gratuit) qui stocke comptes, serveurs, messages et fichiers, et relaie les messages en direct. La voix, la vidéo et l'écran passent **directement d'un PC à l'autre** (WebRTC) : rien ne transite par un serveur, c'est donc gratuit. Ce mode convient très bien jusqu'à 5 ou 6 personnes en même temps dans un salon vocal.

## Mise en place (une seule fois, environ 10 minutes)

### 1. Créer le projet Supabase

1. Crée un compte sur [supabase.com](https://supabase.com) puis **New project** (choisis une région en Europe, note le mot de passe de la base).
2. Ouvre **SQL Editor** → **New query**, colle tout le contenu de [`supabase/schema.sql`](supabase/schema.sql) et clique sur **Run**. Ce fichier crée (ou met à jour, il peut être relancé) les tables, les règles de sécurité (chacun ne voit que ses serveurs et ses conversations), le temps réel et le stockage des fichiers.
3. Ouvre **Authentication** → **Sign In / Providers** → **Email** et décoche **Confirm email** (sinon chaque ami devra cliquer sur un lien reçu par e-mail avant de pouvoir se connecter, et l'envoi d'e-mails de l'offre gratuite est très limité).
4. Ouvre **Project Settings** → **API** et copie **Project URL** et la clé **anon public**.

### 2. Brancher l'appli sur ton projet

Ouvre `renderer/config.js` et colle l'URL et la clé :

```js
supabaseUrl: 'https://xxxxxxxx.supabase.co',
supabaseAnonKey: 'eyJhbGciOi…',
```

Elles seront intégrées au `.exe` : tes amis n'auront rien à configurer. La clé « anon » est faite pour être publique, les règles de sécurité de la base protègent les données.

> Si tu laisses `config.js` vide, l'appli demande l'URL et la clé au premier lancement.

### 3. Publier sur GitHub

1. Crée un dépôt **public** `Ednid-Chat` sur le compte `Hiryonn` (public pour que le launcher puisse télécharger l'appli).
2. Dans ce dossier, ouvre un terminal :

```bash
git init
git add -A
git commit -m "Midcord 1.0.0"
git branch -M main
git remote add origin https://github.com/Hiryonn/Ednid-Chat.git
git push -u origin main
git tag v1.0.0
git push --tags
```

3. GitHub construit `Midcord-win.zip` (le dossier complet du logiciel) et le publie dans *Releases* (environ 5 minutes, suivi dans l'onglet *Actions*). Le launcher Ednid Factory le propose ensuite dans la boutique.

### Publier une mise à jour

Double-clique sur `publier-logiciel.bat` : il demande le type de version et ce qui change, envoie le tag sur GitHub, attend que le zip soit dans la Release, puis met à jour le catalogue du launcher (version, lien, empreinte SHA-256). Le dossier `ednid-factory` doit être à côté de celui-ci. Tous ceux qui ont Midcord verront ensuite le bouton *Mettre à jour*.

## Lancer pendant le développement

```bash
npm install
npm start
```

`npm install` copie aussi la bibliothèque Supabase dans `renderer/vendor`. Pour fabriquer le `.exe` sur ton PC : double-clique sur `construire-exe.bat`.

## Si un ami n'arrive pas à se connecter en vocal

Le texte marche mais le vocal reste sur « connexion… » : certaines box ou réseaux (4G, réseau d'école ou d'entreprise) bloquent les connexions directes. Il faut alors un serveur **TURN** qui relaie le son et la vidéo. Il en existe avec une offre gratuite (par exemple Metered ou Cloudflare Calls) : crée un compte, puis ajoute ses identifiants dans `iceServers` de `renderer/config.js` :

```js
{ urls: 'turn:adresse-du-serveur:3478', username: 'identifiant', credential: 'mot-de-passe' },
```

## Limites de l'offre gratuite Supabase

Largement suffisante pour un groupe d'amis : base de données de 500 Mo, 1 Go de fichiers, 50 Mo maximum par fichier. Un projet gratuit qui n'est plus utilisé pendant un moment est mis en pause : il suffit de cliquer sur **Restore** dans le tableau de bord Supabase.

## Raccourcis

| Raccourci | Action |
| --- | --- |
| Entrée / Maj+Entrée | Envoyer / nouvelle ligne |
| Flèche haut (zone vide) | Modifier ton dernier message |
| Échap | Annuler la réponse ou la modification |
| Ctrl+Maj+M | Couper / réactiver le micro |
| Ctrl+Maj+D | Sourdine |
| Clic droit sur quelqu'un en appel | Régler son volume |
