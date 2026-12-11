// Steelbook — veille & collection. JavaScript sans dépendance (Supabase chargé à la demande).
import * as cloud from './cloud.js';
import { startScan, normalizeCode, cameraAvailable } from './scanner.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const PAGE = 60;
const DAY = 864e5;

// ---------- stockage local ----------
const KEY = 'steelbook.v1';
const store = (() => {
  let s;
  try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { s = {}; }
  s.collection ??= []; s.wishlist ??= [];
  return s;
})();
const saveLocal = () => { localStorage.setItem(KEY, JSON.stringify(store)); updateCounts(); };
const save = () => { saveLocal(); cloud.schedulePush(store); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---------- état ----------
let releases = [];
let shown = PAGE;
const today = new Date(); today.setHours(0, 0, 0, 0);
// date locale (toISOString passerait en UTC et décalerait d'un jour en France)
const todayISO = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

// ---------- format ----------
const fmtDay = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
function fmtRelease(r) {
  if (!r.releaseDate) return r.releaseText && !/^\?+$/.test(r.releaseText) ? r.releaseText : 'Date à confirmer';
  const d = new Date(r.releaseDate + 'T00:00:00');
  if (r.datePrecision === 'year') return String(d.getFullYear());
  if (r.datePrecision === 'month') { const m = fmtMonth.format(d); return m[0].toUpperCase() + m.slice(1); }
  return fmtDay.format(d);
}
const isPast = r => {
  if (!r.releaseDate) return false;
  if (r.datePrecision === 'year') return r.releaseDate.slice(0, 4) < todayISO.slice(0, 4);
  if (r.datePrecision === 'month') return r.releaseDate.slice(0, 7) < todayISO.slice(0, 7);
  return r.releaseDate < todayISO;
};
// Une date imprécise (« Juin 2026 », « 2027 ») est rangée en fin de période
const sortKey = (r, none) => !r.releaseDate ? none
  : r.datePrecision === 'year' ? r.releaseDate.slice(0, 4) + '-12-99'
  : r.datePrecision === 'month' ? r.releaseDate.slice(0, 7) + '-99'
  : r.releaseDate;
// Dernière activité connue : nouvel article, mention [MAJ] modifiée, ou fiche modifiée sur steelbook.com
const newsKey = r => r.bumpedAt || r.modified || r.published || '';
const fmtAgo = iso => {
  const h = Math.round((Date.now() - Date.parse(iso)) / 36e5);
  if (h < 1) return "à l'instant";
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'hier' : d < 30 ? `il y a ${d} jours` : fmtDay.format(new Date(iso));
};
const isNew = r => r.published && (Date.now() - Date.parse(r.published)) < 7 * DAY;
const euro = n => n == null || n === '' ? '' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n);

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

// ---------- navigation ----------
function show(view) {
  $$('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.view === view));
  $$('.view').forEach(v => v.hidden = v.id !== 'view-' + view);
  if (view === 'releases') renderReleases(); else renderList(view);
  history.replaceState(null, '', '#' + view);
}
$$('.tabs button').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));

function updateCounts() {
  $('#count-collection').textContent = store.collection.length;
  $('#count-wishlist').textContent = store.wishlist.length;
}

// ---------- carte ----------
function cover(item) {
  const img = item.image
    ? `<img src="${esc(item.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`
    : '';
  return `<div class="ph">${esc(item.title)}</div>${img}`;
}

const findIn = (list, r) => store[list].find(x => x.sourceId === r.id);

function releaseCard(r) {
  const owned = findIn('collection', r), wished = findIn('wishlist', r);
  const deal = r.type === 'deal';
  const meta = deal ? [r.format, r.merchant && '@ ' + r.merchant] : [r.format, r.platform, r.country, r.publisher, r.price];
  const badges = [
    deal && (r.preorder ? '<span class="badge deal">Précommande</span>' : '<span class="badge deal">Bon plan</span>'),
    !deal && r.type === 'news' && '<span class="badge">News</span>',
    !deal && isNew(r) && '<span class="badge new">Nouveau</span>',
    owned && '<span class="badge owned">Possédé</span>',
    !owned && wished && '<span class="badge wish">Wishlist</span>',
    r.finish && `<span class="badge">${esc(r.finish)}</span>`,
  ].filter(Boolean).join('');
  return `<article class="card" data-id="${esc(r.id)}">
    <a class="cover" href="${esc(r.url)}" target="_blank" rel="noopener">${cover(r)}<div class="badges">${badges}</div></a>
    <div class="body">
      ${deal
        ? `<div class="price-line"><strong>${esc(r.price || '')}</strong>${r.oldPrice ? `<del>${esc(r.oldPrice)}</del>` : ''}<span class="ago">${esc(r.published ? fmtAgo(r.published) : '')}</span></div>`
        : `<div class="date ${isPast(r) ? 'past' : ''}">${esc(fmtRelease(r))}</div>`}
      <h3 class="title"><a href="${esc(r.url)}" target="_blank" rel="noopener" title="${esc(r.fullTitle || r.title)}">${esc(r.title)}</a></h3>
      <div class="meta">${meta.filter(Boolean).map(m => `<span>${esc(m)}</span>`).join('')}</div>
      ${r.summary ? `<div class="notes">${esc(r.summary)}…</div>` : ''}
      ${r.lastUpdate ? `<div class="update">MAJ : ${esc(r.lastUpdate)}</div>` : ''}
      <div class="src">${esc(r.source)}${$('#f-period').value === 'news' && newsKey(r) ? ' · actu ' + esc(fmtAgo(newsKey(r))) : ''}</div>
      <div class="card-actions">
        <button data-act="collection" class="${owned ? 'on' : ''}">${owned ? '✓ Collection' : '+ Collection'}</button>
        <button data-act="wishlist" class="${wished ? 'on' : ''}">${wished ? '♥ Wishlist' : '♡ Wishlist'}</button>
      </div>
    </div>
  </article>`;
}

function itemCard(it, list) {
  const meta = [it.format, it.country, it.publisher].filter(Boolean);
  const date = it.releaseDate ? fmtDay.format(new Date(it.releaseDate + 'T00:00:00')) : '';
  const price = list === 'collection' ? euro(it.pricePaid) : it.targetPrice ? 'Prix visé ' + euro(it.targetPrice) : '';
  return `<article class="card" data-uid="${esc(it.uid)}">
    <div class="cover">${cover(it)}<div class="badges">${it.condition ? `<span class="badge">${esc(it.condition)}</span>` : ''}</div></div>
    <div class="body">
      ${date ? `<div class="date ${it.releaseDate < todayISO ? 'past' : ''}">${esc(date)}</div>` : ''}
      <h3 class="title">${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.title)}</a>` : esc(it.title)}</h3>
      <div class="meta">${meta.map(m => `<span>${esc(m)}</span>`).join('')}</div>
      ${price ? `<div class="meta"><span>${esc(price)}</span></div>` : ''}
      ${it.notes ? `<div class="notes">${esc(it.notes)}</div>` : ''}
      <div class="card-actions">
        <button data-act="edit">Modifier</button>
        ${list === 'wishlist' ? '<button data-act="move">✓ Je l\'ai</button>' : ''}
      </div>
    </div>
  </article>`;
}

// ---------- sorties ----------
function filteredReleases() {
  const q = norm($('#q').value.trim());
  const period = $('#f-period').value, source = $('#f-source').value, kind = $('#f-kind').value;
  const format = $('#f-format').value, country = $('#f-country').value;
  let list = releases.filter(r =>
    (!source || r.source === source) &&
    (!kind || r.kind === kind) &&
    (!format || (r.format || '').startsWith(format)) &&
    (!country || (r.country || '').split(', ').includes(country)) &&
    (!q || norm(`${r.title} ${r.fullTitle} ${r.publisher} ${r.country}`).includes(q)));

  // les bons plans ont leur propre vue ; ils restent aussi dans « Dernières actus »
  if (period === 'deals') list = list.filter(r => r.type === 'deal');
  else if (period !== 'news') list = list.filter(r => r.type !== 'deal');

  if (period === 'upcoming') {
    const recentCut = Date.now() - 90 * DAY;
    list = list.filter(r => r.releaseDate ? !isPast(r) : r.published && Date.parse(r.published) > recentCut);
    list.sort((a, b) => sortKey(a, '9999').localeCompare(sortKey(b, '9999')) || (b.published || '').localeCompare(a.published || ''));
  } else if (period === 'news') {
    list.sort((a, b) => newsKey(b).localeCompare(newsKey(a)));
  } else if (period === 'deals') {
    list.sort((a, b) => (b.published || '').localeCompare(a.published || ''));
  } else if (period === 'recent') {
    list.sort((a, b) => (b.published || '').localeCompare(a.published || ''));
  } else {
    list.sort((a, b) => sortKey(b, '0').localeCompare(sortKey(a, '0')));
  }
  return list;
}

function renderReleases() {
  const list = filteredReleases();
  const grid = $('#grid-releases');
  $('#result-count').textContent = `${list.length} steelbook${list.length > 1 ? 's' : ''}`;
  grid.innerHTML = list.length
    ? list.slice(0, shown).map(releaseCard).join('')
    : '<div class="empty"><strong>Aucun résultat</strong>Essayez d\'élargir les filtres.</div>';
  $('#more-releases').hidden = list.length <= shown;
}
const resetAndRender = () => { shown = PAGE; renderReleases(); };
['#q', '#f-period', '#f-source', '#f-kind', '#f-format', '#f-country'].forEach(s =>
  $(s).addEventListener(s === '#q' ? 'input' : 'change', resetAndRender));
$('#more-releases').addEventListener('click', () => { shown += PAGE; renderReleases(); });

function fromRelease(r) {
  return {
    uid: uid(), sourceId: r.id, title: r.title, format: r.format || '', publisher: r.publisher || '',
    country: r.country || '', releaseDate: r.datePrecision === 'day' ? r.releaseDate : '',
    image: r.image || '', url: r.url || '', notes: r.merchant ? `Vu à ${r.price} chez ${r.merchant}` : '',
    addedAt: new Date().toISOString(),
  };
}

$('#grid-releases').addEventListener('click', e => {
  const btn = e.target.closest('button[data-act]'); if (!btn) return;
  const r = releases.find(x => x.id === btn.closest('.card').dataset.id); if (!r) return;
  const list = btn.dataset.act;
  const existing = findIn(list, r);
  if (existing) {
    if (list === 'collection') return openDialog('collection', existing); // déjà possédé : éditer
    store.wishlist = store.wishlist.filter(x => x !== existing); save();
    toast('Retiré de la wishlist');
  } else {
    store[list].unshift(fromRelease(r));
    if (list === 'collection') store.wishlist = store.wishlist.filter(x => x.sourceId !== r.id);
    save();
    toast(list === 'collection' ? `« ${r.title} » ajouté à la collection` : `« ${r.title} » ajouté à la wishlist`);
  }
  btn.closest('.card').outerHTML = releaseCard(r);
});

// ---------- collection / wishlist ----------
function renderList(list) {
  const grid = $('#grid-' + list);
  let items = [...store[list]];
  if (list === 'collection') {
    const q = norm($('#q-collection').value.trim());
    if (q) items = items.filter(i => norm(`${i.title} ${i.publisher} ${i.country} ${i.notes}`).includes(q));
    const sort = $('#sort-collection').value;
    const cmp = {
      added: (a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''),
      title: (a, b) => a.title.localeCompare(b.title, 'fr'),
      release: (a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || ''),
      price: (a, b) => (+b.pricePaid || 0) - (+a.pricePaid || 0),
    }[sort];
    items.sort(cmp);
    renderStats();
  }
  grid.innerHTML = items.length ? items.map(i => itemCard(i, list)).join('') : `<div class="empty"><strong>${list === 'collection' ? 'Votre collection est vide' : 'Votre wishlist est vide'}</strong>Ajoutez des steelbooks depuis l'onglet Sorties ou avec le bouton « Ajouter ».</div>`;
}

function renderStats() {
  const c = store.collection;
  const spent = c.reduce((s, i) => s + (+i.pricePaid || 0), 0);
  const k4 = c.filter(i => /4K/i.test(i.format)).length;
  const games = c.filter(i => /jeu/i.test(i.format)).length;
  $('#stats').innerHTML = [
    [c.length, 'steelbooks'], [k4, '4K UHD'], [c.length - k4 - games, 'Blu-ray & autres'], [games, 'jeux'], [euro(spent) || '0 €', 'dépensés'],
  ].map(([v, l]) => `<div class="stat"><b>${esc(v)}</b><span>${l}</span></div>`).join('');
}
$('#q-collection').addEventListener('input', () => renderList('collection'));
$('#sort-collection').addEventListener('change', () => renderList('collection'));

for (const list of ['collection', 'wishlist']) {
  $('#grid-' + list).addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const it = store[list].find(x => x.uid === btn.closest('.card').dataset.uid); if (!it) return;
    if (btn.dataset.act === 'edit') openDialog(list, it);
    if (btn.dataset.act === 'move') {
      store.wishlist = store.wishlist.filter(x => x !== it);
      store.collection.unshift({ ...it, addedAt: new Date().toISOString() });
      save(); renderList('wishlist'); toast(`« ${it.title} » ajouté à la collection`);
    }
  });
}

// ---------- dialogue ----------
const dlg = $('#dlg'), form = $('#item-form');
let editing = null;
// prefill : valeurs proposées pour un nouvel élément (après un scan, par exemple)
function openDialog(list, item = null, prefill = null) {
  editing = { list, item, prefill };
  form.reset();
  $('#dlg-title').textContent = item ? 'Modifier' : list === 'collection' ? 'Ajouter un steelbook' : 'Ajouter à la wishlist';
  $$('[data-only]').forEach(el => el.hidden = el.dataset.only !== list);
  $('#dlg-delete').hidden = !item;
  const values = item || prefill;
  if (values) for (const el of form.elements) if (el.name && values[el.name] != null && values[el.name] !== '') {
    if (el.tagName === 'SELECT' && ![...el.options].some(o => o.value === values[el.name])) el.add(new Option(values[el.name]));
    el.value = values[el.name];
  }
  dlg.showModal();
  form.elements.title.focus();
}
$$('[data-add]').forEach(b => b.addEventListener('click', () => openDialog(b.dataset.add)));
$('#dlg-cancel').addEventListener('click', () => dlg.close());
form.addEventListener('submit', e => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  data.title = data.title.trim();
  if (!data.title) return;
  const { list, item, prefill } = editing;
  data.ean = normalizeCode(data.ean) || (data.ean || '').replace(/\D/g, '');
  let saved;
  if (item) saved = Object.assign(item, data);
  else store[list].unshift(saved = { uid: uid(), sourceId: prefill?.sourceId || null, addedAt: new Date().toISOString(), ...data });
  save(); dlg.close(); refresh();
  toast(item ? 'Modifications enregistrées' : 'Ajouté');
  // le code-barres est mémorisé pour que le prochain scan le reconnaisse directement
  if (saved.ean) cloud.rememberBarcode({
    ean: saved.ean, title: saved.title, format: saved.format || null, publisher: saved.publisher || null,
    country: saved.country || null, image: saved.image || null, url: saved.url || null, source_id: saved.sourceId || null,
  });
});
$('#dlg-delete').addEventListener('click', () => {
  const { list, item } = editing;
  if (!confirm(`Supprimer « ${item.title} » ?`)) return;
  store[list] = store[list].filter(x => x !== item);
  save(); dlg.close(); refresh(); toast('Supprimé');
});
function refresh() {
  const view = $$('.tabs button').find(b => b.getAttribute('aria-selected') === 'true').dataset.view;
  view === 'releases' ? renderReleases() : renderList(view);
}

// ---------- scan de code-barres ----------
const scanDlg = $('#scan-dlg');
let scanList = 'collection', stopCamera = null, scannedCode = null;

function showScanStep(step) {
  $('#scan-step-camera').hidden = step !== 'camera';
  $('#scan-step-pick').hidden = step !== 'pick';
}

async function openScanner(list) {
  scanList = list;
  $('#scan-title').textContent = list === 'collection' ? 'Scanner un steelbook' : 'Scanner pour la wishlist';
  $('#scan-manual').reset();
  showScanStep('camera');
  if (!scanDlg.open) scanDlg.showModal();
  startCamera();
}

function startCamera() {
  stopCamera?.();
  const hint = $('#scan-hint');
  if (!cameraAvailable()) { hint.textContent = 'Caméra indisponible ici : tapez le code ci-dessous.'; return; }
  hint.textContent = 'Placez le code-barres dans le cadre';
  startScan($('#scan-video'), handleCode, err => {
    hint.textContent = err?.name === 'NotAllowedError'
      ? "Accès à la caméra refusé : autorisez-la dans les réglages, ou tapez le code."
      : 'Caméra indisponible : tapez le code ci-dessous.';
  }).then(stop => { stopCamera = stop; });
}

function closeScanner() { stopCamera?.(); stopCamera = null; if (scanDlg.open) scanDlg.close(); }
$$('[data-scan]').forEach(b => b.addEventListener('click', () => openScanner(b.dataset.scan)));
$('#scan-close').addEventListener('click', closeScanner);
scanDlg.addEventListener('close', () => { stopCamera?.(); stopCamera = null; });
$('#scan-again').addEventListener('click', () => { showScanStep('camera'); startCamera(); });
$('#scan-manual').addEventListener('submit', e => {
  e.preventDefault();
  const code = normalizeCode(e.target.elements.code.value);
  if (!code) return toast('Code-barres invalide (8 ou 13 chiffres)');
  stopCamera?.();
  handleCode(code);
});

async function handleCode(code) {
  scannedCode = code;
  // 1. déjà dans la collection ou la wishlist ?
  const inCollection = store.collection.find(i => i.ean === code);
  if (inCollection) { closeScanner(); toast(`Déjà dans votre collection : ${inCollection.title}`); return openDialog('collection', inCollection); }
  const inWish = store.wishlist.find(i => i.ean === code);
  if (inWish && scanList === 'collection') {
    closeScanner();
    store.wishlist = store.wishlist.filter(x => x !== inWish);
    store.collection.unshift({ ...inWish, addedAt: new Date().toISOString() });
    save(); refresh();
    return toast(`« ${inWish.title} » passé de la wishlist à la collection`);
  }
  // 2. code déjà associé (mémoire partagée)
  $('#scan-hint').textContent = 'Recherche…';
  const known = await cloud.lookupBarcode(code);
  if (known) {
    closeScanner();
    return openDialog(scanList, null, {
      title: known.title, format: known.format, publisher: known.publisher, country: known.country,
      image: known.image, url: known.url, ean: code, sourceId: known.source_id,
    });
  }
  // 3. inconnu : on choisit le steelbook dans le catalogue
  $('#scan-code').textContent = code;
  $('#scan-search').value = '';
  renderPick('');
  showScanStep('pick');
  setTimeout(() => $('#scan-search').focus(), 50);
}

function renderPick(q) {
  const box = $('#scan-results');
  const nq = norm(q.trim());
  if (nq.length < 2) { box.innerHTML = '<div class="pick-empty">Tapez au moins 2 lettres du titre.</div>'; return; }
  const words = nq.split(/\s+/);
  const seen = new Set();
  const hits = releases
    .filter(r => r.type !== 'news' && words.every(w => norm(`${r.title} ${r.fullTitle}`).includes(w)))
    .sort((a, b) => (a.type === 'deal') - (b.type === 'deal') || (b.releaseDate || '').localeCompare(a.releaseDate || ''))
    .filter(r => { const k = norm(r.title) + '|' + (r.country || ''); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 12);
  box.innerHTML = hits.length ? hits.map(r => `
    <button type="button" class="pick" data-id="${esc(r.id)}">
      ${r.image ? `<img src="${esc(r.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="pick-ph"></span>'}
      <span><b>${esc(r.title)}</b><small>${esc([r.format, r.country, r.publisher, fmtRelease(r)].filter(Boolean).join(' · '))}</small></span>
    </button>`).join('')
    : '<div class="pick-empty">Aucun steelbook trouvé. Utilisez « Saisir à la main ».</div>';
}
$('#scan-search').addEventListener('input', e => renderPick(e.target.value));
$('#scan-results').addEventListener('click', e => {
  const b = e.target.closest('.pick'); if (!b) return;
  const r = releases.find(x => x.id === b.dataset.id); if (!r) return;
  closeScanner();
  openDialog(scanList, null, { ...fromRelease(r), ean: scannedCode });
});
$('#scan-manual-add').addEventListener('click', () => {
  closeScanner();
  openDialog(scanList, null, { title: $('#scan-search').value.trim(), ean: scannedCode });
});

// ---------- sauvegarde ----------
$('#menu-btn').addEventListener('click', e => { e.stopPropagation(); $('#menu-pop').hidden = !$('#menu-pop').hidden; });
document.addEventListener('click', e => { if (!e.target.closest('.menu')) $('#menu-pop').hidden = true; });
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
const stamp = () => new Date().toISOString().slice(0, 10);
$('#export').addEventListener('click', () => download(`steelbook-collection-${stamp()}.json`, JSON.stringify(store, null, 2), 'application/json'));
$('#export-csv').addEventListener('click', () => {
  const cols = ['title', 'format', 'publisher', 'country', 'releaseDate', 'pricePaid', 'purchaseDate', 'condition', 'ean', 'notes', 'url'];
  const csv = [cols.join(';'), ...store.collection.map(i => cols.map(c => `"${String(i[c] ?? '').replace(/"/g, '""')}"`).join(';'))].join('\n');
  download(`steelbook-collection-${stamp()}.csv`, '﻿' + csv, 'text/csv');
});
$('#import').addEventListener('change', async e => {
  const file = e.target.files[0]; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.collection)) throw new Error('format');
    const merge = (cur, inc = []) => { const ids = new Set(cur.map(x => x.uid)); return [...cur, ...inc.filter(x => !ids.has(x.uid))]; };
    store.collection = merge(store.collection, data.collection);
    store.wishlist = merge(store.wishlist, data.wishlist);
    save(); refresh(); toast('Import terminé');
  } catch { toast('Fichier invalide'); }
  e.target.value = '';
});

// ---------- compte & synchronisation ----------
const SYNCED = 'steelbook.syncedUser';
const authDlg = $('#auth-dlg'), authForm = $('#auth-form');
let authMode = 'signin'; // signin | signup | forgot | newpass

function setAuthMode(mode) {
  authMode = mode;
  const t = {
    signin: ['Se connecter', 'Connectez-vous pour retrouver votre collection sur tous vos appareils.', 'Se connecter', 'Créer un compte'],
    signup: ['Créer un compte', 'Gratuit. Votre collection actuelle sera ajoutée à votre compte.', 'Créer mon compte', "J'ai déjà un compte"],
    forgot: ['Mot de passe oublié', 'Recevez un lien par e-mail pour choisir un nouveau mot de passe.', 'Envoyer le lien', 'Retour à la connexion'],
    newpass: ['Nouveau mot de passe', 'Choisissez votre nouveau mot de passe.', 'Enregistrer', ''],
  }[mode];
  [$('#auth-title').textContent, $('#auth-intro').textContent, $('#auth-submit').textContent, $('#auth-switch').textContent] = t;
  $('#auth-switch').hidden = mode === 'newpass';
  $('#auth-forgot').hidden = mode !== 'signin';
  $('[data-auth="email"]').hidden = mode === 'newpass';
  authForm.elements.email.required = mode !== 'newpass';
  $('[data-auth="password"]').hidden = mode === 'forgot';
  authForm.elements.password.required = mode !== 'forgot';
  authForm.elements.password.autocomplete = mode === 'signin' ? 'current-password' : 'new-password';
  authMsg('');
}
const authMsg = (text, kind = 'err') => { const m = $('#auth-msg'); m.textContent = text; m.className = 'form-msg ' + kind; };
function openAuth(mode = 'signin') { authForm.reset(); setAuthMode(mode); authDlg.showModal(); }

const ERRORS = {
  'Invalid login credentials': 'E-mail ou mot de passe incorrect.',
  'Email not confirmed': "Adresse e-mail pas encore confirmée : cliquez sur le lien reçu par e-mail.",
  'User already registered': 'Un compte existe déjà avec cet e-mail.',
};
const frError = e => ERRORS[e?.message] || (/password/i.test(e?.message) && /6/.test(e?.message) ? 'Le mot de passe doit faire au moins 6 caractères.' : e?.message || 'Erreur inconnue.');

$('#account-btn').addEventListener('click', e => {
  e.stopPropagation();
  if (!cloud.enabled()) return toast('Connexion indisponible (hors ligne ?)');
  if (cloud.currentUser()) $('#account-pop').hidden = !$('#account-pop').hidden;
  else openAuth('signin');
});
document.addEventListener('click', e => { if (!e.target.closest('.account')) $('#account-pop').hidden = true; });
$('#auth-switch').addEventListener('click', () => setAuthMode(authMode === 'signin' ? 'signup' : 'signin'));
$('#auth-forgot').addEventListener('click', () => setAuthMode('forgot'));
$('#auth-cancel').addEventListener('click', () => authDlg.close());
authForm.addEventListener('submit', async e => {
  e.preventDefault();
  const email = authForm.elements.email.value.trim(), password = authForm.elements.password.value;
  const btn = $('#auth-submit'); btn.disabled = true; authMsg('');
  try {
    if (authMode === 'signin') { await cloud.signIn(email, password); authDlg.close(); }
    else if (authMode === 'signup') {
      const { needsConfirmation } = await cloud.signUp(email, password);
      if (needsConfirmation) authMsg('Compte créé ! Cliquez sur le lien envoyé à ' + email + ' pour l\'activer, puis connectez-vous.', 'ok');
      else authDlg.close();
    } else if (authMode === 'forgot') {
      await cloud.resetPassword(email);
      authMsg('Si un compte existe, un lien vient d\'être envoyé à ' + email + '.', 'ok');
    } else if (authMode === 'newpass') {
      await cloud.updatePassword(password); authDlg.close(); toast('Mot de passe modifié');
    }
  } catch (err) { authMsg(frError(err)); }
  btn.disabled = false;
});
$('#logout').addEventListener('click', async () => {
  $('#account-pop').hidden = true;
  await cloud.signOut();
});

function setSync(state, detail) {
  const el = $('#sync-status');
  el.className = 'sync ' + ({ synced: 'ok', error: 'err' }[state] || '');
  el.textContent = { syncing: 'Synchronisation…', synced: '✓ Collection synchronisée', error: 'Erreur de synchronisation', offline: 'Hors ligne' }[state] || '';
  if (state === 'error') { console.error('Synchro :', detail); if (/relation|does not exist|schema cache/i.test(detail || '')) el.textContent = 'Table absente : exécuter supabase/schema.sql'; }
}
cloud.on('status', setSync);
cloud.on('recovery', () => openAuth('newpass'));

const mergeById = (a, b) => { const ids = new Set(a.map(x => x.uid)); return [...a, ...b.filter(x => !ids.has(x.uid))]; };

cloud.on('auth', async (user, event) => {
  const btn = $('#account-btn');
  if (!user) {
    btn.textContent = 'Se connecter'; btn.classList.remove('signed');
    if (event === 'SIGNED_OUT' && localStorage.getItem(SYNCED)) {
      // on vide la copie locale : elle appartient au compte qui vient de se déconnecter
      store.collection = []; store.wishlist = []; localStorage.removeItem(SYNCED);
      saveLocal(); refresh(); toast('Déconnecté');
    }
    return;
  }
  btn.textContent = user.email; btn.classList.add('signed');
  $('#account-email').textContent = user.email;
  try {
    const remote = await cloud.pull();
    const firstTimeHere = localStorage.getItem(SYNCED) !== user.id;
    if (!remote) {
      await cloud.pushNow(store);                         // premier appareil : on envoie la collection locale
    } else if (firstTimeHere) {
      const before = remote.collection.length + remote.wishlist.length;
      store.collection = mergeById(remote.collection || [], store.collection);
      store.wishlist = mergeById(remote.wishlist || [], store.wishlist);
      if (store.collection.length + store.wishlist.length > before) await cloud.pushNow(store);
    } else {
      store.collection = remote.collection || []; store.wishlist = remote.wishlist || [];
    }
    localStorage.setItem(SYNCED, user.id);
    saveLocal(); refresh();
    if (event === 'SIGNED_IN') toast('Connecté · collection synchronisée');
  } catch { toast('Synchronisation impossible pour le moment'); }
});

// Quand on revient sur l'onglet, on récupère les changements faits sur un autre appareil.
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'hidden') return cloud.flush();
  if (!cloud.currentUser() || cloud.hasPending()) return;
  try {
    const remote = await cloud.pull();
    if (remote && !cloud.hasPending()) {
      store.collection = remote.collection || []; store.wishlist = remote.wishlist || [];
      saveLocal(); if (!dlg.open) refresh();
    }
  } catch { /* hors ligne */ }
});

// ---------- chargement ----------
async function load() {
  try {
    const res = await fetch('data/releases.json', { cache: 'no-cache' });
    const data = await res.json();
    releases = data.releases;
    const d = new Date(data.updatedAt);
    $('#updated').textContent = `${releases.length} fiches · mis à jour le ${d.toLocaleDateString('fr-FR')} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
    // pays les plus fréquents
    const counts = {};
    for (const r of releases) for (const c of (r.country || '').split(', ').filter(Boolean)) counts[c] = (counts[c] || 0) + 1;
    Object.entries(counts).filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1])
      .forEach(([c, n]) => $('#f-country').add(new Option(`${c} (${n})`, c)));
  } catch (e) {
    $('#updated').textContent = 'Impossible de charger les sorties (data/releases.json).';
    console.error(e);
  }
  updateCounts();
  show(['collection', 'wishlist'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'releases');
}
cloud.init();
load();
