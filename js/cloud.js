// Comptes utilisateurs et synchronisation de la collection via Supabase.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const TABLE = 'steelbook_collections';
let sb = null;
let user = null;
let pushTimer = null;
let pending = null;
const listeners = { auth: [], status: [], recovery: [] };

const emit = (ev, ...a) => listeners[ev].forEach(f => f(...a));
export const on = (ev, f) => listeners[ev].push(f);
export const currentUser = () => user;
export const enabled = () => !!sb;

export async function init() {
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, detectSessionInUrl: true } });
  } catch (e) {
    console.warn('Supabase indisponible, mode local uniquement.', e);
    emit('status', 'offline');
    return;
  }
  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') setTimeout(() => emit('recovery'), 0);
    const next = session?.user || null;
    if (next?.id === user?.id) return;
    user = next;
    // laisse la main à Supabase avant d'appeler l'API (évite un blocage interne)
    setTimeout(() => emit('auth', user, event), 0);
  });
}

export async function signIn(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signUp(email, password) {
  const { data, error } = await sb.auth.signUp({
    email, password,
    options: { emailRedirectTo: location.origin + location.pathname },
  });
  if (error) throw error;
  return { needsConfirmation: !data.session };
}

export async function resetPassword(email) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) throw error;
}

export async function updatePassword(password) {
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw error;
}

export async function signOut() {
  await flush();
  await sb.auth.signOut();
}

// Lit la collection stockée en ligne : { collection, wishlist, updatedAt } ou null si aucune.
export async function pull() {
  if (!user) return null;
  emit('status', 'syncing');
  const { data, error } = await sb.from(TABLE).select('data, updated_at').eq('user_id', user.id).maybeSingle();
  if (error) { emit('status', 'error', error.message); throw error; }
  emit('status', 'synced');
  return data ? { ...data.data, updatedAt: data.updated_at } : null;
}

async function push(doc) {
  if (!user) return;
  emit('status', 'syncing');
  const { error } = await sb.from(TABLE).upsert({
    user_id: user.id,
    data: { collection: doc.collection, wishlist: doc.wishlist },
    updated_at: new Date().toISOString(),
  });
  if (error) { emit('status', 'error', error.message); throw error; }
  emit('status', 'synced');
}

// Envoi groupé : on attend une seconde sans modification avant d'écrire.
export function schedulePush(doc) {
  if (!user) return;
  pending = doc;
  emit('status', 'syncing');
  clearTimeout(pushTimer);
  pushTimer = setTimeout(flush, 1000);
}

export async function flush() {
  clearTimeout(pushTimer);
  if (!pending) return;
  const doc = pending; pending = null;
  try { await push(doc); } catch { pending = pending || doc; }
}
export const hasPending = () => !!pending;
export const pushNow = doc => { pending = doc; return flush(); };

// ---------- mémoire partagée des codes-barres ----------
// Table steelbook_barcodes (voir supabase/schema.sql). Si elle n'existe pas encore, on ignore.
export async function lookupBarcode(ean) {
  if (!sb || !user) return null;
  try {
    const { data, error } = await sb.from('steelbook_barcodes').select('*').eq('ean', ean).maybeSingle();
    if (error) return null;
    return data;
  } catch { return null; }
}

export async function rememberBarcode(row) {
  if (!sb || !user || !row?.ean) return;
  try {
    await sb.from('steelbook_barcodes').upsert(row, { onConflict: 'ean', ignoreDuplicates: true });
  } catch { /* facultatif */ }
}
