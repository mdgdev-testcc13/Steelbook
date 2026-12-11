// Récupère les sorties steelbook depuis steelbookpro.fr (flux RSS), steelbook.com (API WordPress),
// chocobonplan.com et dealabs.com (bons plans steelbook), blu-ray.com (flux RSS filtrés) et hidefninja.com (actus)
// et les fusionne dans data/releases.json. Node >= 18, aucune dépendance.
//
// Usage : node scripts/scrape.mjs [--pages-fr=N] [--pages-com=N] [--pages-cbp=N] [--pages-hdn=N] [--enrich=N]
//   Par défaut : mise à jour incrémentale (premières pages seulement).
//   Pour un premier remplissage : --pages-fr=40 --pages-com=10 --enrich=2000

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'releases.json');
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; SteelbookWatch/1.0; veille personnelle)' };

const args = Object.fromEntries(process.argv.slice(2).map(a => a.replace(/^--/, '').split('=')));
const PAGES_FR = Number(args['pages-fr'] ?? 5);   // 10 articles par page
const PAGES_COM = Number(args['pages-com'] ?? 2); // 100 fiches par page
const ENRICH = Number(args['enrich'] ?? 150);     // pages steelbook.com lues au maximum par exécution
const PAGES_CBP = Number(args['pages-cbp'] ?? 2); // ~20 bons plans par page
const PAGES_HDN = Number(args['pages-hdn'] ?? 1); // 20 articles par page

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, { json = false, retries = 2 } = {}) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (r.status === 404 || r.status === 400) return null; // fin de pagination
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return { body: json ? await r.json() : await r.text(), headers: r.headers };
    } catch (e) {
      if (i >= retries) throw e;
      await sleep(2000 * (i + 1));
    }
  }
}

// ---------- utilitaires texte ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', ndash: '–', mdash: '—', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç' };
export function decode(s = '') {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}
const strip = html => decode(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const MONTHS = {
  janvier: 1, fevrier: 2, février: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, août: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12, décembre: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};
const pad = n => String(n).padStart(2, '0');

// Renvoie { date: 'YYYY-MM-DD', precision: 'day'|'month'|'year' } ou null
export function parseDate(text = '') {
  const t = text.toLowerCase().replace(/1er/g, '1');
  let m = t.match(/(\d{1,2})\s+([a-zéûè]+)\.?\s+(20\d\d)/);
  if (m && MONTHS[m[2]]) return { date: `${m[3]}-${pad(MONTHS[m[2]])}-${pad(m[1])}`, precision: 'day' };
  m = t.match(/([a-zéûè]+)\s+(\d{1,2}),?\s+(20\d\d)/); // "December 14, 2026"
  if (m && MONTHS[m[1]]) return { date: `${m[3]}-${pad(MONTHS[m[1]])}-${pad(m[2])}`, precision: 'day' };
  m = t.match(/([a-zéûè]+)\s+(20\d\d)/);
  if (m && MONTHS[m[1]]) return { date: `${m[2]}-${pad(MONTHS[m[1]])}-01`, precision: 'month' };
  m = t.match(/\b(20\d\d)\b/);
  if (m) return { date: `${m[1]}-01-01`, precision: 'year' };
  return null;
}

const GAME_RE = /ps5|ps4|playstation|xbox|switch|nintendo|\bpc\b|jeu vid|video ?game|games?\b/i;
function detectFormat(s) {
  if (/4k|uhd/i.test(s)) return '4K UHD';
  if (/blu-?ray|\bbd\b/i.test(s)) return 'Blu-ray';
  if (GAME_RE.test(s)) return 'Jeu vidéo';
  return null;
}
const kindOf = (format, extra = '') => (format === 'Jeu vidéo' || GAME_RE.test(extra)) ? 'Jeu vidéo' : 'Film / Série';

// ---------- steelbookpro.fr ----------
const COUNTRY_TAGS = { US: 'États-Unis', UK: 'Royaume-Uni', IT: 'Italie', DE: 'Allemagne', ES: 'Espagne', JP: 'Japon', CA: 'Canada', AU: 'Australie', NL: 'Pays-Bas', KR: 'Corée' };

function parseProItem(it) {
  const g = re => (it.match(re) || [])[1];
  const rawTitle = decode(g(/<title>([\s\S]*?)<\/title>/) || '').trim();
  const url = g(/<link>([\s\S]*?)<\/link>/)?.trim();
  const guid = g(/<guid[^>]*>([\s\S]*?)<\/guid>/)?.trim();
  const pub = g(/<pubDate>([\s\S]*?)<\/pubDate>/);
  const cats = [...it.matchAll(/<category><!\[CDATA\[(.*?)\]\]><\/category>/g)].map(m => decode(m[1]));
  const html = g(/<content:encoded><!\[CDATA\[([\s\S]*?)\]\]><\/content:encoded>/) || '';
  const txt = strip(html);

  const update = (rawTitle.match(/\[MAJ\s*:?\s*([^\]]*)\]/i) || [])[1]?.trim() || null;
  const title = rawTitle.replace(/\s*\[MAJ[^\]]*\]/i, '').trim();
  const name = title.split(/\s+:\s+/)[0].trim();

  // Date de sortie : cellule à côté de "Sortie" dans le tableau
  let releaseText = null;
  const cell = html.match(/Sortie[\s\S]{0,200}?<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/i);
  if (cell) releaseText = strip(cell[1]);
  else releaseText = (txt.match(/Sortie\s*:?\s*(.{0,40}?)(?:\s+Audio|\s+Sous-titres|$)/i) || [])[1]?.trim() || null;
  const d = parseDate(releaseText || '');

  const publisher = (txt.match(/[ÉE]diteur\s*:\s*(.+?)\s+(?:Prix|Sortie|VOIR|Audio)/i) || [])[1]?.trim() || null;
  const price = (txt.match(/Prix\s*:?\s*([\d]+(?:[,.]\d+)?\s?€)/i) || [])[1]?.replace(/\s/g, ' ') || null;

  const tag = (title.match(/\[([A-Z]{2})\]/) || [])[1];
  const country = tag ? (COUNTRY_TAGS[tag] || tag) : /en France/i.test(title) ? 'France' : null;

  const image = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map(m => m[1])
    .find(s => !/drapeau|flag|bouton|acheter|logo|icon|emoji|\.gif$/i.test(s)) || null;

  // Les articles promo / bons plans ne sont pas des fiches steelbook
  if (!/steel|futurepak|mediabook/i.test(title)) return null;
  const format = detectFormat(title + ' ' + (txt.slice(0, 600)));

  return {
    id: 'pro-' + ((guid || '').match(/p=(\d+)/)?.[1] || url),
    source: 'steelbookpro.fr',
    title: name,
    fullTitle: title,
    url,
    image,
    releaseDate: d?.date || null,
    datePrecision: d?.precision || null,
    releaseText,
    publisher,
    price,
    country,
    kind: kindOf(format, title),
    format,
    finish: null,
    category: cats[0] || null,
    lastUpdate: update,
    published: pub ? new Date(pub).toISOString() : null,
  };
}

async function scrapePro(pages) {
  const out = [];
  for (let p = 1; p <= pages; p++) {
    const r = await get(`https://steelbookpro.fr/feed/?paged=${p}`);
    if (!r) break;
    const items = r.body.split('<item>').slice(1);
    if (!items.length) break;
    for (const it of items) {
      try { const r = parseProItem(it); if (r) out.push(r); } catch (e) { console.warn('pro: item ignoré', e.message); }
    }
    process.stdout.write(`\rsteelbookpro.fr : page ${p}/${pages} (${out.length})`);
    await sleep(800);
  }
  console.log();
  return out;
}

// Pour les articles sans image exploitable dans le flux, on lit og:image de la page.
async function fillProImages(list, max = 40) {
  let n = 0;
  for (const r of list) {
    if (r.source !== 'steelbookpro.fr' || r.image || r._ogTried || n >= max) continue;
    n++; r._ogTried = true;
    try {
      const page = await get(r.url, { retries: 0 });
      const og = page?.body.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i)?.[1];
      if (og) r.image = og;
    } catch { /* ignore */ }
    await sleep(800);
  }
}

// ---------- steelbook.com ----------
export const COUNTRY_FR = {
  'United Kingdom': 'Royaume-Uni', 'United States': 'États-Unis', Germany: 'Allemagne', Italy: 'Italie', Spain: 'Espagne',
  Americas: 'Amériques', 'Hong Kong': 'Hong Kong', Australia: 'Australie', 'South Korea': 'Corée du Sud', Japan: 'Japon',
  'Czech Republic': 'Tchéquie', China: 'Chine', 'Asia Pacific': 'Asie-Pacifique', Nordics: 'Pays nordiques', Belgium: 'Belgique',
  Thailand: 'Thaïlande', Netherlands: 'Pays-Bas', Taiwan: 'Taïwan', Poland: 'Pologne', Hungary: 'Hongrie', Switzerland: 'Suisse',
  Austria: 'Autriche', Romania: 'Roumanie', Greece: 'Grèce', Sweden: 'Suède', Norway: 'Norvège', 'Middle East': 'Moyen-Orient',
  India: 'Inde', Slovakia: 'Slovaquie', 'New Zealand': 'Nouvelle-Zélande', Ireland: 'Irlande', Denmark: 'Danemark', Finland: 'Finlande',
  Turkey: 'Turquie', Mexico: 'Mexique', Brazil: 'Brésil', Singapore: 'Singapour', Worldwide: 'Monde', Global: 'Monde',
  Canada: 'Canada', Luxembourg: 'Luxembourg', Portugal: 'Portugal', EMEA: 'EMEA', Czechia: 'Tchéquie', 'South Africa': 'Afrique du Sud',
  Israel: 'Israël', Philippines: 'Philippines', Indonesia: 'Indonésie', Malaysia: 'Malaisie', Argentina: 'Argentine', Chile: 'Chili',
  Bulgaria: 'Bulgarie', Croatia: 'Croatie', Slovenia: 'Slovénie', Serbia: 'Serbie', Ukraine: 'Ukraine', Russia: 'Russie',
  Iceland: 'Islande', Estonia: 'Estonie', Latvia: 'Lettonie', Lithuania: 'Lituanie', Vietnam: 'Viêt Nam', Europe: 'Europe',
};
const frCountry = c => COUNTRY_FR[c] || c;

function parseComItem(x) {
  const txt = strip(x.content?.rendered || '');
  const terms = (x._embedded?.['wp:term'] || []).flat();
  const byTax = tax => terms.filter(t => t.taxonomy === tax).map(t => decode(t.name));
  const relText = (txt.match(/Release Date\s+(\d{1,2}\s+\w+\.?\s+20\d\d|\w+\s+\d{1,2},?\s+20\d\d|\w+\s+20\d\d|20\d\d|TBA|TBC)/i) || [])[1] || null;
  const d = parseDate(relText || '');
  const title = decode(x.title?.rendered || '').trim();
  let publisher = (txt.match(/Publisher\s+(.+?)\s+(?:Explore|Where to buy|Make the story)/i) || [])[1]?.trim() || null;
  if (publisher) {
    const cut = publisher.indexOf(title.slice(0, 12));
    if (cut > 0) publisher = publisher.slice(0, cut).trim();
    if (publisher.length > 60) publisher = publisher.slice(0, 60).trim() + '…';
  }
  const locations = byTax('steelbook_location').filter(l => !/^(Europe|Worldwide|Global)$/i.test(l));
  const formats = byTax('format');
  const genre = byTax('genre')[0] || null;
  const media = x._embedded?.['wp:featuredmedia']?.[0];
  const contentImg = (x.content?.rendered || '').match(/<img[^>]+src="(https:\/\/steelbook\.com\/wp-content\/uploads\/[^"]+)"/)?.[1];
  const image = media?.media_details?.sizes?.medium_large?.source_url || media?.source_url || contentImg || null;
  const intro = (txt.match(/Explore More\s+(.{0,140}?)\s+Official release date/i) || [])[1] || null;
  const isGame = /game/i.test(genre || '') || GAME_RE.test(formats.join(' '));
  const format = isGame ? 'Jeu vidéo' : formats.map(f => /4k|ultra/i.test(f) ? '4K UHD' : f)[0] || null;

  return {
    id: 'com-' + x.id,
    source: 'steelbook.com',
    title,
    platform: isGame ? formats.join(', ') || null : null,
    kind: isGame ? 'Jeu vidéo' : 'Film / Série',
    fullTitle: intro,
    url: x.link,
    image,
    releaseDate: d?.date || null,
    datePrecision: d?.precision || null,
    releaseText: relText,
    publisher,
    price: null,
    country: (locations.length ? locations : byTax('steelbook_location')).map(frCountry).join(', ') || null,
    format,
    finish: byTax('finish').join(', ') || null,
    category: genre,
    lastUpdate: null,
    published: x.date_gmt ? new Date(x.date_gmt + 'Z').toISOString() : null,
    modified: x.modified_gmt ? new Date(x.modified_gmt + 'Z').toISOString() : null,
  };
}

async function scrapeCom(pages) {
  const out = [];
  for (let p = 1; p <= pages; p++) {
    const r = await get(`https://steelbook.com/wp-json/wp/v2/steelbook?per_page=100&page=${p}&orderby=modified&_embed=wp:featuredmedia,wp:term`, { json: true });
    if (!r || !Array.isArray(r.body) || !r.body.length) break;
    for (const x of r.body) {
      try { out.push(parseComItem(x)); } catch (e) { console.warn('com: item ignoré', e.message); }
    }
    const total = Number(r.headers.get('x-wp-totalpages') || pages);
    process.stdout.write(`\rsteelbook.com : page ${p}/${Math.min(pages, total)} (${out.length})`);
    if (p >= total) break;
    await sleep(800);
  }
  console.log();
  return out;
}

// ---------- chocobonplan.com (bons plans steelbook) ----------
const CBP_CAT = 'https://www.chocobonplan.com/bons-plans/c/steelbook-blu-ray-4k-pas-cher-en-promo-qualite';
const euroFmt = s => s ? s.replace(/\s|€/g, '').replace('.', ',') + ' €' : null;

function parseCbpCard(a, idx, pageDate) {
  const g = re => (a.match(re) || [])[1];
  const id = g(/^[^>]*data-id="(\d+)"/);
  const rawTitle = strip(g(/box-corner__title">([\s\S]*?)<\/h2>/) || '');
  if (!id || !/steel/i.test(rawTitle)) return null;
  const preorder = /pr[ée]commande/i.test(rawTitle);
  const fullTitle = rawTitle.replace(/\[\s*pr[ée]commande\s*\]\s*/i, '').trim();
  const title = fullTitle
    .replace(/\s*(blu[- ]?ray\s*)?(4k\s*)?(uhd\s*)?steelbook(\s*4k)?/i, '')
    .replace(/\s*[ée]dition limit[ée]e/i, '').replace(/\s{2,}/g, ' ').trim() || fullTitle;
  const date = g(/datetime="(\d{4}-\d\d-\d\d)/);
  return {
    id: 'cbp-' + id,
    source: 'chocobonplan.com',
    type: 'deal',
    title,
    fullTitle,
    url: g(/<a href="(https:\/\/www\.chocobonplan\.com\/bons-plans\/[^"]+)">\s*<h2/) || CBP_CAT,
    image: g(/<img src="(https:\/\/cdn\.chocobonplan\.com\/medias\/[^"]+)"/) || null,
    price: euroFmt(g(/price__promotion[^>]*>([^<]+)</)),
    oldPrice: euroFmt(g(/price__del[^>]*>([^<]+)</)),
    merchant: strip(g(/box-corner__subtitle">([\s\S]*?)<span/) || '').replace(/^@\s*/, '') || null,
    preorder,
    releaseDate: null, datePrecision: null, releaseText: null,
    publisher: null, country: 'France',
    kind: 'Film / Série',
    format: detectFormat(fullTitle) || '4K UHD',
    finish: null, category: 'Bon plan', lastUpdate: null,
    // même jour : on décale de quelques minutes pour garder l'ordre de la page
    published: date ? new Date(Date.parse(date + 'T12:00:00Z') - (pageDate + idx) * 60000).toISOString() : null,
  };
}

async function scrapeCbp(pages) {
  const out = [];
  for (let p = 1; p <= pages; p++) {
    const r = await get(p === 1 ? CBP_CAT : `${CBP_CAT}/page/${p}`);
    if (!r) break;
    const cards = r.body.split(/<article class="box-corner\s+box-bp/).slice(1).map(a => a.slice(0, a.indexOf('</article>')));
    if (!cards.length) break;
    for (const c of cards) {
      try { const d = parseCbpCard(c, out.length, 0); if (d) out.push(d); } catch (e) { console.warn('cbp: carte ignorée', e.message); }
    }
    process.stdout.write(`\rchocobonplan.com : page ${p}/${pages} (${out.length})`);
    await sleep(1000);
  }
  console.log();
  return out;
}

// ---------- blu-ray.com (flux RSS, filtrés sur « steelbook ») ----------
// Leurs pages HTML refusent les scripts : seuls les flux RSS publics sont lus.
const BR_FEEDS = ['https://www.blu-ray.com/rss/newsfeed.xml', 'https://www.blu-ray.com/rss/newreleasesfeed.xml'];

// Dates de sortie dans un texte anglais, sans année : « on the market on February 23 », « Out Nov 3rd »,
// « Releases July 28th », « Coming In October ». L'année est déduite de la date de l'article.
const EN_MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const CUE = '(?:on|out|releases?|released|available|arrives?|arriving|coming|due|street date)';
function inferDate(text, pub) {
  const base = new Date(pub);
  const withYear = (month, y) => {
    if (y) return +y;
    let year = base.getUTCFullYear();
    if (month < base.getUTCMonth() + 1 - 1) year++; // un mois passé = l'année suivante
    return year;
  };
  const monthNum = name => MONTHS[name.toLowerCase()] || MONTHS[name.toLowerCase().slice(0, 3)];
  let m = text.match(new RegExp(`\\b${CUE}(?:\\s+(?:on|in|the market on))?\\s+${EN_MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(20\\d\\d))?`, 'i'));
  if (m) { const mo = monthNum(m[1]); return { date: `${withYear(mo, m[3])}-${pad(mo)}-${pad(m[2])}`, precision: 'day' }; }
  m = text.match(new RegExp(`\\b${CUE}\\s+(?:in|this)\\s+${EN_MONTH}\\b(?:\\s+(20\\d\\d))?`, 'i'));
  if (m) { const mo = monthNum(m[1]); return { date: `${withYear(mo, m[2])}-${pad(mo)}-01`, precision: 'month' }; }
  return null;
}

async function scrapeBluray() {
  const out = [];
  for (const feed of BR_FEEDS) {
    const r = await get(feed);
    if (!r) continue;
    const isReleases = /newreleases/.test(feed);
    for (const it of r.body.split('<item>').slice(1)) {
      const g = re => (it.match(re) || [])[1];
      const title = decode(g(/<title>([\s\S]*?)<\/title>/) || '').trim();
      const desc = strip(decode(g(/<description>([\s\S]*?)<\/description>/) || ''));
      if (!/steel\s?book/i.test(title + ' ' + desc)) continue;
      const url = g(/<link>([\s\S]*?)<\/link>/)?.trim();
      const pub = g(/<pubDate>([\s\S]*?)<\/pubDate>/);
      const published = pub ? new Date(pub).toISOString() : null;
      // fiche « nouvelle sortie » : « Studio | 2025 | 197 mins | Rated PG-13 | Dec 08, 2026 »
      const meta = isReleases ? desc.split(/\s*\|\s*/) : [];
      const d = isReleases ? parseDate(desc.match(/\b[A-Z][a-z]{2}\s+\d{1,2},\s+20\d\d\b/)?.[0] || '') : inferDate(desc, published || Date.now());
      out.push({
        id: 'br-' + (url?.match(/(\d+)\/?$/)?.[1] || url?.match(/id=(\d+)/)?.[1] || url),
        source: 'blu-ray.com',
        type: isReleases ? 'release' : 'news',
        title: title.replace(/\s*\((?:Blu-ray|4K|SteelBook)[^)]*\)/gi, '').replace(/\s+(4K|Blu-ray|SteelBook)\b/gi, '').trim() || title,
        fullTitle: title,
        url,
        image: null,
        releaseDate: d?.date || null, datePrecision: d?.precision || null, releaseText: null,
        publisher: isReleases ? meta[0] || null : null,
        price: null, country: null,
        kind: GAME_RE.test(title) ? 'Jeu vidéo' : 'Film / Série',
        format: detectFormat(title) || null,
        finish: null, category: isReleases ? 'Nouvelle sortie' : 'News', lastUpdate: null,
        summary: desc.replace(/Read full article at Blu-ray\.com/i, '').slice(0, 220),
        published,
      });
    }
    await sleep(1000);
  }
  console.log(`blu-ray.com : ${out.length} entrées steelbook`);
  return out;
}

// ---------- dealabs.com (bons plans de la communauté, flux RSS des groupes Blu-ray) ----------
const DEALABS_FEEDS = ['https://www.dealabs.com/rss/groupe/blu-ray', 'https://www.dealabs.com/rss/groupe/blu-ray-4k'];

function cleanDealTitle(t) {
  return t
    .replace(/\((?:vendeur tiers|via [^)]*)\)/gi, '')
    .replace(/,?\s*(?:en\s+)?[ée]dition\s+(?:bo[iî]tier\s+)?(?:limit[ée]e\s+)?steel\s?book/gi, '')
    .replace(/\b(?:coffret|steel\s?book|blu-?ray|4k|ultra[- ]?hd|uhd|dvd|[ée]dition limit[ée]e|\+ goodies|goodies)\b/gi, '')
    .replace(/^[\s:+\-–;,]+|[\s:+\-–;,]+$/g, '')
    .replace(/\s*[+;]\s*(?=[+;]|$)/g, '')
    .replace(/^\s*-\s*/, '').replace(/\s{2,}/g, ' ').trim();
}

async function scrapeDealabs() {
  const out = [], seen = new Set();
  for (const feed of DEALABS_FEEDS) {
    const r = await get(feed);
    if (!r) continue;
    for (const it of r.body.split('<item>').slice(1)) {
      const g = re => (it.match(re) || [])[1];
      const fullTitle = decode(g(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>/) || g(/<title>([\s\S]*?)<\/title>/) || '').trim();
      if (!/steel\s?book/i.test(fullTitle)) continue;
      const link = decode(g(/<link>([\s\S]*?)<\/link>/) || '').trim().replace(/\?utm_.*$/, '');
      const num = link.match(/-(\d+)$/)?.[1];
      if (!num || seen.has(num)) continue;
      seen.add(num);
      const merchant = it.match(/<pepper:merchant[^>]*name="([^"]*)"/)?.[1];
      const price = it.match(/<pepper:merchant[^>]*price="([^"]*)"/)?.[1];
      const img = g(/<media:content[^>]*url="([^"]+)"/);
      const pub = g(/<pubDate>([\s\S]*?)<\/pubDate>/);
      out.push({
        id: 'dlb-' + num,
        source: 'dealabs.com',
        type: 'deal',
        title: cleanDealTitle(fullTitle) || fullTitle,
        fullTitle,
        url: link,
        image: img ? img.replace(/\/re\/\d+x\d+\/qt\/\d+\//, '/re/768x768/qt/60/') : null,
        price: price ? decode(price).replace(/\s*€$/, '').trim() + ' €' : null,
        oldPrice: null,
        merchant: merchant ? decode(merchant) : null,
        preorder: /pr[ée]co/i.test(fullTitle),
        releaseDate: null, datePrecision: null, releaseText: null,
        publisher: null, country: 'France',
        kind: GAME_RE.test(fullTitle) && !/blu-?ray|4k|dvd/i.test(fullTitle) ? 'Jeu vidéo' : 'Film / Série',
        format: detectFormat(fullTitle),
        finish: null, category: 'Bon plan', lastUpdate: null,
        published: pub ? new Date(pub).toISOString() : null,
      });
    }
    await sleep(1000);
  }
  console.log(`dealabs.com : ${out.length} bons plans steelbook`);
  return out;
}

// ---------- hidefninja.com (actus steelbook, API WordPress publique) ----------
async function scrapeHdn(pages) {
  const out = [];
  for (let p = 1; p <= pages; p++) {
    let r;
    try {
      r = await get(`https://www.hidefninja.com/wp-json/wp/v2/posts?search=steelbook&per_page=20&page=${p}&_embed=wp:featuredmedia`, { json: true, retries: 0 });
    } catch (e) {
      // le site limite les requêtes : on garde ce qui a déjà été lu, et on réessaiera au prochain passage
      if (p === 1) throw e;
      console.warn(`\nhidefninja.com : page ${p} refusée (${e.message.split(' ')[0]}), arrêt`);
      break;
    }
    if (!r || !Array.isArray(r.body) || !r.body.length) break;
    for (const x of r.body) {
      const title = decode(x.title?.rendered || '').trim();
      if (!/steel\s?book/i.test(title + ' ' + (x.excerpt?.rendered || ''))) continue;
      const published = x.date_gmt ? new Date(x.date_gmt + 'Z').toISOString() : null;
      const excerpt = strip(x.excerpt?.rendered || '').replace(/\s*(?:Read More|Continue reading).*$/i, '');
      const d = inferDate(title, published || Date.now()) || inferDate(excerpt, published || Date.now());
      const media = x._embedded?.['wp:featuredmedia']?.[0];
      out.push({
        id: 'hdn-' + x.id,
        source: 'hidefninja.com',
        type: 'news',
        title,
        fullTitle: title,
        url: x.link,
        image: media?.media_details?.sizes?.medium_large?.source_url || media?.source_url || null,
        releaseDate: d?.date || null, datePrecision: d?.precision || null, releaseText: null,
        publisher: null, price: null, country: null,
        kind: GAME_RE.test(title) ? 'Jeu vidéo' : 'Film / Série',
        format: detectFormat(title),
        finish: null, category: 'News', lastUpdate: null,
        summary: excerpt.slice(0, 220),
        published,
        modified: x.modified_gmt ? new Date(x.modified_gmt + 'Z').toISOString() : null,
      });
    }
    const total = Number(r.headers.get('x-wp-totalpages') || pages);
    process.stdout.write(`\rhidefninja.com : page ${p}/${Math.min(pages, total)} (${out.length})`);
    if (p >= total) break;
    await sleep(1000);
  }
  console.log();
  return out;
}

// Les anciennes fiches steelbook.com ont un contenu vide dans l'API : on lit la page publique.
async function enrichCom(list, max) {
  let n = 0;
  for (const r of list) {
    if (r.source !== 'steelbook.com' || r.releaseDate || r._pageTried || n >= max) continue;
    n++; r._pageTried = true;
    try {
      const page = await get(r.url, { retries: 0 });
      if (!page) continue;
      const txt = strip(page.body);
      const relText = (txt.match(/Release Date\s+(\d{1,2}\s+\w+\.?\s+20\d\d|\w+\s+20\d\d|20\d\d)/i) || [])[1];
      const d = parseDate(relText || '');
      if (d) Object.assign(r, { releaseDate: d.date, datePrecision: d.precision, releaseText: relText });
      const pub = (txt.match(/Publisher\s+(.+?)\s+(?:Where to buy|Explore|Browse|Make the story)/i) || [])[1];
      if (pub && !r.publisher) r.publisher = pub.length > 60 ? pub.slice(0, 60) + '…' : pub;
      const where = (txt.match(/Where to buy\s+(.+?)\s+Browse/i) || [])[1];
      if (where && !r.country) {
        const found = ['France', ...Object.keys(COUNTRY_FR)].filter(c => where.includes(c));
        if (found.length) r.country = [...new Set(found.map(frCountry))].join(', ');
      }
      if (!r.image) r.image = page.body.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i)?.[1] || null;
    } catch { /* ignore */ }
    if (n % 25 === 0) process.stdout.write(`\rsteelbook.com : pages enrichies ${n}`);
    await sleep(500);
  }
  if (n) console.log(`\rsteelbook.com : pages enrichies ${n}`);
}

// ---------- fusion ----------
async function main() {
  const RUN_AT = Date.now();
  let existing = { releases: [] };
  try { existing = JSON.parse(await readFile(OUT, 'utf8')); } catch { /* premier lancement */ }
  const map = new Map(existing.releases.map(r => [r.id, r]));
  const before = map.size;

  const SOURCES = ['steelbookpro.fr', 'steelbook.com', 'chocobonplan.com', 'blu-ray.com', 'dealabs.com', 'hidefninja.com'];
  const results = await Promise.allSettled([scrapePro(PAGES_FR), scrapeCom(PAGES_COM), scrapeCbp(PAGES_CBP), scrapeBluray(), scrapeDealabs(), scrapeHdn(PAGES_HDN)]);
  const errors = [];
  for (const [i, res] of results.entries()) {
    if (res.status === 'rejected') { errors.push(`${SOURCES[i]}: ${res.reason?.message}`); continue; }
    for (const [idx, r] of res.value.entries()) {
      const old = map.get(r.id);
      // garde les infos trouvées précédemment (enrichissement) si la nouvelle valeur est vide
      const merged = { ...old };
      for (const [k, v] of Object.entries(r)) if (v != null || merged[k] == null) merged[k] = v;
      merged.firstSeen = old?.firstSeen || new Date(RUN_AT).toISOString();
      // « Dernières actus » : un article steelbookpro remonte quand il est nouveau ou que sa mention
      // [MAJ : …] change. On décale d'une seconde par position pour garder l'ordre du flux.
      if (r.source === 'steelbookpro.fr') {
        const changed = !old || !old.bumpedAt || (r.lastUpdate && r.lastUpdate !== old.lastUpdate);
        if (changed) merged.bumpedAt = new Date(RUN_AT - idx * 1000).toISOString();
      } else {
        merged.bumpedAt = r.modified || r.published || merged.bumpedAt || null;
      }
      map.set(r.id, merged);
    }
  }

  const all = [...map.values()];
  await fillProImages(all);
  await enrichCom(all, ENRICH);
  all.sort((a, b) => (b.published || '').localeCompare(a.published || ''));

  const data = {
    updatedAt: new Date().toISOString(),
    sources: SOURCES,
    count: all.length,
    errors,
    releases: all,
  };
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(data, null, 1));
  console.log(`OK : ${all.length} fiches (${all.length - before} nouvelles).`);
  if (errors.length) { console.error('Erreurs :', errors); if (errors.length === SOURCES.length) process.exit(1); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
