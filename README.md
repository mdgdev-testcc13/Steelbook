# Steelbook — veille & collection

Web app sobre pour suivre les sorties de steelbooks et gérer sa collection.

- **Sorties** : agrégées automatiquement depuis [steelbookpro.fr](https://steelbookpro.fr) (flux RSS),
  [steelbook.com](https://steelbook.com) (API WordPress publique) et [blu-ray.com](https://www.blu-ray.com)
  (flux RSS news et nouvelles sorties, filtrés sur « steelbook »). Filtres par période (à venir, dernières
  actus, annonces récentes, tout le catalogue), source, type (film / jeu), format et pays.
- **Bons plans** : la catégorie steelbook de [Chocobonplan](https://www.chocobonplan.com) (prix, prix barré,
  enseigne, précommandes).
- **Collection** : ajout en un clic depuis une sortie, ou manuellement (titre, format, éditeur, pays,
  prix payé, date d'achat, état, image, notes). Statistiques, recherche, tri.
- **Wishlist** : steelbooks à surveiller, avec prix visé ; « Je l'ai » les passe en collection.
- **Sauvegarde** : la collection est stockée dans le navigateur (localStorage). Export JSON / CSV et
  import JSON pour la sauvegarder ou la transférer sur un autre appareil.

Aucune dépendance, aucun build : HTML + CSS + JavaScript.

## Structure

```
index.html                 l'application
css/style.css              styles (thème clair / sombre automatique)
js/app.js                  logique (sorties, collection, wishlist)
data/releases.json         sorties récupérées (généré)
scripts/scrape.mjs         récupération des deux sites (Node 18+)
scripts/serve.mjs          serveur local de test
.github/workflows/update-releases.yml   mise à jour automatique toutes les 6 h
```

## Mise à jour automatique

Le workflow GitHub Actions `Mise à jour des sorties` lance `scripts/scrape.mjs` toutes les 6 heures,
puis commit `data/releases.json` s'il y a du nouveau. On peut aussi le lancer à la main :
onglet **Actions** → *Mise à jour des sorties* → **Run workflow**.

## Mise en ligne (GitHub Pages)

1. Pousser le dépôt sur GitHub.
2. **Settings → Pages** : *Source* = *Deploy from a branch*, branche `main`, dossier `/ (root)`.
3. **Settings → Actions → General → Workflow permissions** : cocher *Read and write permissions*
   (nécessaire pour que le workflow puisse commit les nouvelles sorties).

L'app est en ligne sur https://steelbook.focusmg.fr/ (domaine personnalisé, fichier `CNAME`) et se met à jour toute seule.

## Comptes et synchronisation (Supabase, offre gratuite)

Sans compte, la collection reste dans le navigateur. Avec un compte (e-mail + mot de passe), elle est
enregistrée dans Supabase et synchronisée entre appareils ; à la première connexion, ce qui était déjà
dans le navigateur est ajouté au compte.

Configuration (une seule fois) :

1. **SQL Editor** → coller le contenu de [`supabase/schema.sql`](supabase/schema.sql) → **Run**.
   Cela crée la table `steelbook_collections`, protégée par RLS (chacun ne voit que ses données).
2. **Authentication → URL Configuration** :
   - *Site URL* : inchangée (le projet Supabase est partagé avec un autre site)
   - *Redirect URLs* : ajouter `https://steelbook.focusmg.fr/` et `http://localhost:8080/`
   (nécessaire pour les liens de confirmation d'e-mail et de mot de passe oublié).

L'URL du projet et la clé publique sont dans [`js/config.js`](js/config.js).

## En local

```bash
node scripts/serve.mjs          # http://localhost:8080
node scripts/scrape.mjs         # mise à jour incrémentale des sorties
node scripts/scrape.mjs --pages-fr=40 --pages-com=10 --enrich=2000   # remplissage complet
```
