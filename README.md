# Ednid Chat

Messagerie façon Discord pour la suite Ednid Factory : serveurs, salons texte et vocaux, messages privés, amis, vidéo et partage d'écran.

## Ce qu'il fait

- **Comptes** : inscription par e-mail, nom d'utilisateur unique, avatar, nom d'affichage, statut personnalisé, statut En ligne / Absent / Ne pas déranger.
- **Serveurs** : création avec icône, invitation par code, salons textuels et vocaux, liste des membres en ligne / hors ligne. Le propriétaire peut renommer, supprimer, expulser, recréer le code d'invitation.
- **Messages** : en temps réel, mise en forme (`**gras**`, `*italique*`, `__souligné__`, `~~barré~~`, `` `code` ``, blocs de code, `> citation`, `||spoiler||`), liens, mentions `@pseudo` et `@everyone`, réponses, modification, suppression, « … est en train d'écrire ».
- **Fichiers** : images, vidéos, sons et tout fichier jusqu'à 50 Mo (bouton +, glisser-déposer ou coller une capture).
- **Amis** : demandes par nom d'utilisateur, acceptation, liste en ligne, messages privés.
- **Vocal** : salons vocaux et appels privés avec sonnerie, détection de la voix, couper le micro / sourdine, volume par personne (clic droit), suppression du bruit et de l'écho.
- **Vidéo** : caméra et **partage d'écran** (écran entier ou fenêtre, avec le son du PC), vignette agrandie et plein écran.
- **Notifications** : messages privés, mentions et appels, badges non lus, sons, réduction dans la zone de notification à la fermeture.

## Comment ça marche

L'appli parle à un projet **Supabase** (gratuit) qui stocke comptes, serveurs, messages et fichiers, et relaie les messages en direct. La voix, la vidéo et l'écran passent **directement d'un PC à l'autre** (WebRTC) : rien ne transite par un serveur, c'est donc gratuit. Ce mode convient très bien jusqu'à 5 ou 6 personnes en même temps dans un salon vocal.

## Mise en place (une seule fois, environ 10 minutes)

### 1. Créer le projet Supabase

1. Crée un compte sur [supabase.com](https://supabase.com) puis **New project** (choisis une région en Europe, note le mot de passe de la base).
2. Ouvre **SQL Editor** → **New query**, colle tout le contenu de [`supabase/schema.sql`](supabase/schema.sql) et clique sur **Run**. Ce fichier crée les tables, les règles de sécurité (chacun ne voit que ses serveurs et ses conversations), le temps réel et le stockage des fichiers.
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
git commit -m "Ednid Chat 1.0.0"
git branch -M main
git remote add origin https://github.com/Hiryonn/Ednid-Chat.git
git push -u origin main
git tag v1.0.0
git push --tags
```

3. GitHub construit `Ednid-Chat-win.zip` (le dossier complet du logiciel) et le publie dans *Releases* (environ 5 minutes, suivi dans l'onglet *Actions*). Le launcher Ednid Factory le propose ensuite dans la boutique.

### Publier une mise à jour

Double-clique sur `publier-version.bat`, tape le nouveau numéro (ex. `1.0.1`), puis mets le même numéro pour `ednid-chat` dans `catalog.json` du launcher : tous ceux qui ont Ednid Chat verront le bouton *Mettre à jour*.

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
