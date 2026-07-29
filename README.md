# StationPro — Démonstration

Système de gestion de station-service (carburant, magasin, personnel, finances),
en **version de démonstration entièrement hors-ligne**.

> ⚠️ **Aucune base de données.** Cette version ne se connecte à aucun serveur.
> Toutes les interfaces sont alimentées par un jeu de données constant chargé en
> mémoire au démarrage. Rien n'est envoyé sur le réseau, aucune clé d'API ni
> variable d'environnement n'est requise.

## 🚀 Démarrage

```bash
npm install
npm run dev        # → http://localhost:3000
```

Build de production :

```bash
npm run build
npm start          # → http://localhost:3000
```

## 🔑 Connexion

La page de connexion propose un bouton **« Connexion Démo »** qui ouvre
directement la session administrateur — aucun identifiant à saisir.

Le lien *« Essayer un autre rôle »* permet de tester les autres profils et de
voir comment les permissions filtrent les menus et les actions :

| Rôle | Email | Mot de passe |
|---|---|---|
| Administrateur | `admin@station-altech.dz` | `demo1234` |
| Gérante | `gerant@station-altech.dz` | `demo1234` |
| Chef de brigade | `chef@station-altech.dz` | `demo1234` |
| Pompiste | `pompiste@station-altech.dz` | `demo1234` |
| Employée magasin | `magasin@station-altech.dz` | `demo1234` |

## 🧭 Ce que contient la démo

Le jeu de données couvre un mois d'exploitation d'une station type :

- **Carburant** — 4 cuves (dont une en alerte de niveau bas), 6 pompes,
  10 pistolets, 4 pistes, courbes de jaugeage
- **Brigades** — 6 brigades sur 3 jours, dont une en cours, avec relevés de
  cuves, index pistolets, comptabilité, écarts de caisse et alertes de décalage
- **Ventes** — 144 ventes carburant et 48 ventes magasin réparties sur les
  derniers jours, avec bons, crédits, chèques et transactions TPE / TAG
- **Achats** — bons de livraison, facturation carburant, règlements, achats
  magasin et paiements fournisseurs
- **Personnel** — pompistes, chefs de brigade, gérants et employés magasin,
  avec acomptes, absences, bulletins de paie et permissions par module
- **Contacts** — clients (particuliers, entreprises, administration) avec
  dettes, avances et échéanciers ; fournisseurs avec soldes
- **Finances** — dépenses, inventaires carburant et magasin, fiches
  journalières, statistiques et rapports

Les dates sont recalculées à chaque chargement par rapport au jour courant : le
tableau de bord affiche donc toujours une activité « du jour ».

## 🏗 Architecture

```
src/
  lib/demoData.ts   → toutes les tables constantes de la démo
  lib/localDb.ts    → base de données en mémoire + client compatible
                      (from/select/insert/update/delete, auth, RPC, stockage)
  store/AppContext.tsx → état global, mappers et persistance
  pages/            → les 30 interfaces de l'application
```

`localDb.ts` reproduit l'API du client de données utilisé auparavant : les pages
et le store n'ont pas eu besoin d'être réécrits, et le projet reste rebranchable
sur un vrai backend en remplaçant ce seul module.

### Persistance

Les créations, modifications et suppressions fonctionnent normalement et sont
visibles immédiatement dans toute l'application. Elles vivent le temps de
l'onglet : **recharger la page réinitialise la démo** sur son jeu de données
d'origine. Seule la session de connexion est conservée (localStorage).

## 🎨 Design

- Charte Naftal : bleu `#003087` + jaune `#FFB800`
- Cartes glassmorphism, dégradés, ombres colorées
- Transitions et entrées animées (Motion), sidebar persistante sur desktop et
  tiroir animé sur mobile
- Interface bilingue français / arabe avec support RTL
