// Steelbook — veille & collection. JavaScript sans dépendance.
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
const save = () => { localStorage.setItem(KEY, JSON.stringify(store)); updateCounts(); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---------- état ----------
let releases = [];
let shown = PAGE;
const today = new Date(); today.setHours(0, 0, 0, 0);
const todayISO = today.toISOString().slice(0, 10);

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
  const meta = [r.format, r.platform, r.country, r.publisher, r.price].filter(Boolean);
  const badges = [
    isNew(r) && '<span class="badge new">Nouveau</span>',
    owned && '<span class="badge owned">Possédé</span>',
    !owned && wished && '<span class="badge wish">Wishlist</span>',
    r.finish && `<span class="badge">${esc(r.finish)}</span>`,
  ].filter(Boolean).join('');
  return `<article class="card" data-id="${esc(r.id)}">
    <a class="cover" href="${esc(r.url)}" target="_blank" rel="noopener">${cover(r)}<div class="badges">${badges}</div></a>
    <div class="body">
      <div class="date ${isPast(r) ? 'past' : ''}">${esc(fmtRelease(r))}</div>
      <h3 class="title"><a href="${esc(r.url)}" target="_blank" rel="noopener" title="${esc(r.fullTitle || r.title)}">${esc(r.title)}</a></h3>
      <div class="meta">${meta.map(m => `<span>${esc(m)}</span>`).join('')}</div>
      ${r.lastUpdate ? `<div class="update">MAJ : ${esc(r.lastUpdate)}</div>` : ''}
      <div class="src">${esc(r.source)}</div>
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

  if (period === 'upcoming') {
    const recentCut = Date.now() - 90 * DAY;
    list = list.filter(r => r.releaseDate ? !isPast(r) : r.published && Date.parse(r.published) > recentCut);
    list.sort((a, b) => sortKey(a, '9999').localeCompare(sortKey(b, '9999')) || (b.published || '').localeCompare(a.published || ''));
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
    image: r.image || '', url: r.url || '', notes: '', addedAt: new Date().toISOString(),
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
function openDialog(list, item = null) {
  editing = { list, item };
  form.reset();
  $('#dlg-title').textContent = item ? 'Modifier' : list === 'collection' ? 'Ajouter un steelbook' : 'Ajouter à la wishlist';
  $$('[data-only]').forEach(el => el.hidden = el.dataset.only !== list);
  $('#dlg-delete').hidden = !item;
  if (item) for (const el of form.elements) if (el.name && item[el.name] != null) {
    if (el.tagName === 'SELECT' && ![...el.options].some(o => o.value === item[el.name])) el.add(new Option(item[el.name]));
    el.value = item[el.name];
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
  const { list, item } = editing;
  if (item) Object.assign(item, data);
  else store[list].unshift({ uid: uid(), sourceId: null, addedAt: new Date().toISOString(), ...data });
  save(); dlg.close(); refresh();
  toast(item ? 'Modifications enregistrées' : 'Ajouté');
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
  const cols = ['title', 'format', 'publisher', 'country', 'releaseDate', 'pricePaid', 'purchaseDate', 'condition', 'notes', 'url'];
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
load();
