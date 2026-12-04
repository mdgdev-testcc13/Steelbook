# Steelbook — veille & collection

Web app sobre pour suivre les sorties de steelbooks et gérer sa collection.

- **Sorties** : agrégées automatiquement depuis [steelbookpro.fr](https://steelbookpro.fr) (flux RSS) et
  [steelbook.com](https://steelbook.com) (API WordPress publique). Filtres par période (à venir, annonces
  récentes, tout le catalogue), source, type (film / jeu), format et pays.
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

L'app est ensuite disponible sur `https://<utilisateur>.github.io/Steelbook/` et se met à jour toute seule.

## En local

```bash
node scripts/serve.mjs          # http://localhost:8080
node scripts/scrape.mjs         # mise à jour incrémentale des sorties
node scripts/scrape.mjs --pages-fr=40 --pages-com=10 --enrich=2000   # remplissage complet
```
