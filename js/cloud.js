// Wildcard Chess — Supabase back end (optional).
//
// Turns on: Google sign-in, ratings that follow you between devices, a global
// leaderboard, and a matchmaking queue that persists. The queue only carries a
// PeerJS id — once two players are introduced the game still runs directly
// between the browsers over WebRTC, so no moves ever touch the server.
//
// If js/config.js has no keys, every function here reports "off" and the game
// falls back to local ratings and peer-to-peer matchmaking.
//
// Exposed as window.WCCLOUD.

(function () {
  'use strict';

  const cfg = window.WCCONFIG || {};
  const QUEUE_TTL_MS = 120000;        // ignore queue rows older than two minutes

  let client = null;
  let user = null;
  let ready = false;
  let providers = [];             // which sign-in methods the project actually has
  const listeners = [];

  const configured = () => !!(cfg.supabaseUrl && cfg.supabaseKey);
  const enabled = () => !!client;
  const currentUser = () => user;
  const onChange = (fn) => { listeners.push(fn); };
  const fire = () => listeners.forEach((fn) => { try { fn(user); } catch (e) {} });

  async function init() {
    if (ready) return enabled();
    ready = true;
    if (!configured()) return false;
    if (typeof window.supabase === 'undefined' || !window.supabase.createClient) {
      console.warn('[cloud] Supabase library did not load; staying local.');
      return false;
    }
    try {
      client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
      // Ask the project which providers are switched on, so the UI can offer
      // Google when it exists and fall back to an email link when it does not.
      try {
        const r = await fetch(cfg.supabaseUrl + '/auth/v1/settings', { headers: { apikey: cfg.supabaseKey } });
        const j = await r.json();
        providers = (j && j.external) ? Object.keys(j.external).filter(k => j.external[k]) : [];
      } catch (e) { providers = []; }
      const { data } = await client.auth.getSession();
      user = (data && data.session && data.session.user) || null;
      client.auth.onAuthStateChange(function (_event, session) {
        user = (session && session.user) || null;
        fire();
      });
      fire();
      return true;
    } catch (e) {
      console.warn('[cloud] init failed:', e && e.message);
      client = null;
      return false;
    }
  }

  // Google refuses to sign people in from inside an app's embedded web view,
  // so the Android and iOS apps offer email sign-in only.
  const hasGoogle = () => providers.indexOf('google') >= 0 && !(window.HC && (HC.native || HC.embedded));
  const providerList = () => providers.slice();

  // Passwordless email link. Works with no provider setup at all, so accounts
  // are usable before Google OAuth has been wired up.
  async function signInWithEmail(email) {
    if (!client) return { ok: false, error: 'cloud off' };
    const redirectTo = (window.HC ? HC.publicBase : location.origin + location.pathname);
    const { error } = await client.auth.signInWithOtp({
      email: String(email || '').trim(),
      options: { emailRedirectTo: redirectTo },
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  }

  // Email + password. Supabase hashes and stores the password server-side; it
  // never touches our code beyond this call.
  async function signInWithPassword(email, password) {
    if (!client) return { ok: false, error: 'cloud off' };
    const { error } = await client.auth.signInWithPassword({
      email: String(email || '').trim(), password: String(password || ''),
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  }

  async function signUpWithPassword(email, password) {
    if (!client) return { ok: false, error: 'cloud off' };
    const { data, error } = await client.auth.signUp({
      email: String(email || '').trim(), password: String(password || ''),
      options: { emailRedirectTo: (window.HC ? HC.publicBase : location.origin + location.pathname) },
    });
    if (error) return { ok: false, error: error.message };
    // With "confirm email" on, a session is null until they click the link.
    return { ok: true, needsConfirm: !(data && data.session) };
  }

  async function resetPassword(email) {
    if (!client) return { ok: false, error: 'cloud off' };
    const { error } = await client.auth.resetPasswordForEmail(String(email || '').trim(), {
      redirectTo: (window.HC ? HC.publicBase : location.origin + location.pathname),
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  }

  async function signIn() {
    if (!client) return false;
    // Land back on this exact page; Supabase recovers the session from the URL.
    const redirectTo = (window.HC ? HC.publicBase : location.origin + location.pathname);
    const { error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: redirectTo },
    });
    if (error) { console.warn('[cloud] sign-in failed:', error.message); return false; }
    return true;
  }

  // Permanently delete the signed-in account (server function: the browser is
  // not allowed to delete users). Returns { ok, error }.
  async function deleteAccount() {
    if (!client || !user) return { ok: false, error: 'not signed in' };
    try {
      const { error } = await client.functions.invoke('delete-account', { method: 'POST' });
      if (error) return { ok: false, error: error.message || String(error) };
    } catch (e) { return { ok: false, error: e && e.message ? e.message : String(e) }; }
    try { await client.auth.signOut({ scope: 'local' }); } catch (e) {}
    user = null;
    fire();
    return { ok: true };
  }

  async function signOut() {
    if (!client) return;
    try { await client.auth.signOut(); } catch (e) {}
    user = null;
    fire();
  }

  // ---- profile -------------------------------------------------------------

  // Read this account's stored profile, or null if they have none yet.
  async function loadProfile() {
    if (!client || !user) return null;
    const { data, error } = await client
      .from('profiles').select('*').eq('id', user.id).maybeSingle();
    if (error) { console.warn('[cloud] loadProfile:', error.message); return null; }
    return data || null;
  }

  async function saveProfile(p) {
    if (!client || !user) return false;
    const row = {
      id: user.id,
      name: String(p.name || 'Anonymous').slice(0, 16),
      elo: Math.round(p.elo) || 500,
      wins: p.wins | 0, losses: p.losses | 0, draws: p.draws | 0,
      updated_at: new Date().toISOString(),
    };
    // onboarding extras — the table may predate these columns, so on a schema
    // error retry with the base row rather than losing the rating sync
    if (p.dob) row.dob = p.dob;
    if (p.chessLevel) row.chess_level = p.chessLevel;
    if (p.puzzles) row.puzzles = p.puzzles;          // solved set + streaks, one jsonb blob
    // linked chess.com / Lichess usernames (null clears one)
    const handle = function (v) { return /^[A-Za-z0-9_-]{2,30}$/.test(v || '') ? v : null; };
    if ('chesscom' in p) row.chesscom = handle(p.chesscom);
    if ('lichess' in p) row.lichess = handle(p.lichess);
    let { error } = await client.from('profiles').upsert(row);
    if (error && /column|schema/i.test(error.message || '')) {
      delete row.dob; delete row.chess_level; delete row.puzzles; delete row.chesscom; delete row.lichess;
      ({ error } = await client.from('profiles').upsert(row));
      if (!error) console.warn('[cloud] profiles table is missing dob/chess_level/puzzles — run the ALTER TABLE in SUPABASE_SETUP.md');
    }
    if (error) { console.warn('[cloud] saveProfile:', error.message); return false; }
    return true;
  }

  async function leaderboard(limit) {
    if (!client) return null;
    const { data, error } = await client
      .from('profiles').select('name, elo, wins, losses, draws')
      .order('elo', { ascending: false }).limit(limit || 25);
    if (error) { console.warn('[cloud] leaderboard:', error.message); return null; }
    return data || [];
  }

  // ---- matchmaking queue ---------------------------------------------------
  // We publish only a PeerJS id. Whoever picks it up connects directly.

  async function joinQueue(elo, peerId) {
    if (!client || !user) return false;
    const { error } = await client.from('queue').upsert({
      id: user.id, elo: Math.round(elo), peer_id: String(peerId),
      created_at: new Date().toISOString(),
    });
    if (error) { console.warn('[cloud] joinQueue:', error.message); return false; }
    return true;
  }

  async function leaveQueue() {
    if (!client || !user) return;
    try { await client.from('queue').delete().eq('id', user.id); } catch (e) {}
  }

  // Find someone else waiting, nearest rating first. Returns { peer_id, elo } or null.
  async function findWaiting(elo, band) {
    if (!client || !user) return null;
    const since = new Date(Date.now() - QUEUE_TTL_MS).toISOString();
    const { data, error } = await client
      .from('queue').select('id, elo, peer_id')
      .neq('id', user.id)
      .gte('created_at', since)
      .gte('elo', Math.round(elo - (band || 200)))
      .lte('elo', Math.round(elo + (band || 200)))
      .limit(20);
    if (error) { console.warn('[cloud] findWaiting:', error.message); return null; }
    if (!data || !data.length) return null;
    data.sort((a, b) => Math.abs(a.elo - elo) - Math.abs(b.elo - elo));
    return data[0];
  }

  // ---- games -------------------------------------------------------------------
  // A finished game, saved against the account. `at` is the sync key, so
  // re-sending the same game (a retry, a second device that already had it
  // locally) is a no-op rather than a duplicate.
  async function saveGame(e) {
    if (!client || !user || !e || !e.acts || !e.acts.length) return false;
    const row = {
      user_id: user.id, at: Math.round(e.at || Date.now()),
      opponent: e.botName || null, bot: e.bot || null, you_color: e.youColor || null,
      score: e.score, reason: e.reason || null, plies: e.plies | 0, rated: !!e.rated,
      elo_before: typeof e.before === 'number' ? e.before : null,
      elo_after: typeof e.after === 'number' ? e.after : null,
      acts: e.acts,
    };
    const { error } = await client.from('games').upsert(row, { onConflict: 'user_id,at', ignoreDuplicates: true });
    if (error) {
      if (/relation|schema|does not exist|find the table/i.test(error.message || '')) {
        console.warn('[cloud] games table is not installed — run sql/games.sql (history stays local)');
      } else console.warn('[cloud] saveGame:', error.message);
      return false;
    }
    return true;
  }

  // Newest first, in the same shape the local log uses so they merge cleanly.
  async function loadGames(limit) {
    if (!client || !user) return [];
    const { data, error } = await client.from('games').select('*')
      .eq('user_id', user.id).order('at', { ascending: false }).limit(limit || 200);
    if (error) { console.warn('[cloud] loadGames:', error.message); return []; }
    return (data || []).map(function (r) {
      const e = { at: Number(r.at), botName: r.opponent || undefined, bot: r.bot || undefined,
        youColor: r.you_color || undefined, score: r.score == null ? undefined : Number(r.score),
        reason: r.reason || undefined, plies: r.plies || undefined, rated: !!r.rated, acts: r.acts || [] };
      if (r.elo_before != null) e.before = r.elo_before;
      if (r.elo_after != null) e.after = r.elo_after;
      return e;
    });
  }

  // ---- puzzles ---------------------------------------------------------------
  // Live puzzle ratings (calibrated from everyone's first attempts). Public read.
  async function puzzleRatings() {
    if (!client) return {};
    const { data, error } = await client.from('puzzles').select('id, rating, attempts, solves');
    if (error) { console.warn('[cloud] puzzleRatings:', error.message); return {}; }
    const map = {};
    for (const r of data || []) map[r.id] = r.rating;
    return map;
  }

  // Report an attempt; the server does the Elo maths and rates only the first
  // attempt per puzzle. Returns {rated, player_rating, puzzle_rating, delta}
  // or null when the function is not installed yet (see sql/puzzles.sql).
  async function recordPuzzleAttempt(a) {
    if (!client || !user) return null;
    const { data, error } = await client.rpc('hc_puzzle_attempt', {
      p_puzzle: a.puzzleId, p_seed: Math.round(a.seed) || 1000,
      p_solved: !!a.solved, p_clean: !!a.clean, p_hinted: !!a.hinted,
      p_ms: a.ms != null ? Math.min(2147483647, Math.round(a.ms)) : null,
    });
    if (error) {
      if (/function|schema|does not exist/i.test(error.message || '')) {
        console.warn('[cloud] hc_puzzle_attempt is not installed — run sql/puzzles.sql (rating stays local)');
      } else console.warn('[cloud] recordPuzzleAttempt:', error.message);
      return null;
    }
    return data || null;
  }

  // ---- short game links ------------------------------------------------------
  // A game link carries the whole game, which makes it long. The server keeps the
  // code under an 8-character id (derived from the code, so the same game always
  // gets the same link). No account needed. See sql/shared-games.sql.
  async function shareGame(code) {
    if (!client) return null;
    try { const { data, error } = await client.rpc('hc_share_game', { p_code: code }); return error ? null : (data || null); }
    catch (e) { return null; }
  }
  async function sharedGame(id) {
    if (!client) return null;
    try { const { data, error } = await client.rpc('hc_shared_game', { p_id: id }); return error ? null : (data || null); }
    catch (e) { return null; }
  }

  // Global puzzle leaderboard: { top:[{rank,name,rating,solved,me}], total, me:{rank,rating,solved}|null,
  // me_rated, need }. Readable signed out too (me is then null). See sql/puzzle-board.sql.
  async function puzzleBoard(limit) {
    if (!client) return null;
    const { data, error } = await client.rpc('hc_puzzle_board', { p_limit: limit || 10 });
    if (error) { console.warn('[cloud] puzzleBoard:', error.message); return null; }
    return data || null;
  }

  // ---- daily puzzle ------------------------------------------------------
  // Counts for today's puzzle (and your own solve, if any). `who` is the
  // anonymous device id; signed in, the server uses the account instead.
  async function dailyStats(who) {
    if (!client) return null;
    try { const { data, error } = await client.rpc('hc_daily_stats', { p_who: who || null }); return error ? null : (data || null); }
    catch (e) { return null; }
  }
  async function dailySolve(who, ms, clean, tries) {
    if (!client) return null;
    try { const { data, error } = await client.rpc('hc_daily_solve', { p_who: who || null, p_ms: Math.round(ms), p_clean: !!clean, p_tries: tries > 0 ? Math.round(tries) : null }); return error ? null : (data || null); }
    catch (e) { return null; }
  }

  // ---- Sunday Arena --------------------------------------------------------
  async function arenaBoard(who) {
    if (!client) return null;
    try { const { data, error } = await client.rpc('hc_arena_board', { p_who: who || null }); return error ? null : (data || null); }
    catch (e) { return null; }
  }
  async function arenaReport(who, score) {
    if (!client) return null;
    try { const { data, error } = await client.rpc('hc_arena_report', { p_who: who || null, p_score: score }); return error ? null : (data || null); }
    catch (e) { return null; }
  }
  // register this device for the reminder; sub is a push subscription (or null)
  async function arenaRegister(who, sub) {
    if (!client) return null;
    try { const { data, error } = await client.rpc('hc_arena_register', { p_who: who || null, p_sub: sub || null }); return error ? null : (data || null); }
    catch (e) { return null; }
  }
  async function arenaUnregister(who) {
    if (!client) return null;
    try { const { data, error } = await client.rpc('hc_arena_unregister', { p_who: who || null }); return error ? null : (data || null); }
    catch (e) { return null; }
  }

  // streak reminders: a push address and/or an email opt-in for this identity
  async function streakRemind(who, sub, email) {
    if (!client) return null;
    try { const { data, error } = await client.rpc('hc_streak_remind', { p_who: who || null, p_sub: sub || null, p_email: !!email }); return error ? null : (data || null); }
    catch (e) { return null; }
  }
  async function streakUnremind(who) {
    if (!client) return null;
    try { const { data, error } = await client.rpc('hc_streak_unremind', { p_who: who || null }); return error ? null : (data || null); }
    catch (e) { return null; }
  }

  // ---- feedback ------------------------------------------------------------
  // Insert-only, no account required. Context (version, screen, signed-in) is
  // attached automatically so a bug report is actionable without interrogating
  // the reporter.
  async function sendFeedback(entry) {
    if (!configured()) return { ok: false, error: 'cloud off' };
    const row = {
      kind: String(entry.kind || 'other').slice(0, 24),
      body: String(entry.body || '').slice(0, 1200),
      contact: String(entry.contact || '').slice(0, 120) || null,
      context: entry.context || {},
    };
    // Feedback is deliberately anonymous, including when an account is signed in.
    // Its insert-only RLS policy is TO anon; never attach the player's session.
    const controller = new AbortController();
    const timeout = setTimeout(function () { controller.abort(); }, 10000);
    try {
      const headers = { apikey: cfg.supabaseKey, 'Content-Type': 'application/json', Prefer: 'return=minimal' };
      // Legacy anon keys are JWTs. New publishable keys use only the apikey header.
      if (!cfg.supabaseKey.startsWith('sb_publishable_')) headers.Authorization = 'Bearer ' + cfg.supabaseKey;
      const response = await fetch(cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/feedback', {
        method: 'POST', headers: headers, body: JSON.stringify(row), signal: controller.signal,
      });
      return response.ok ? { ok: true } : { ok: false, error: 'Feedback could not be saved.' };
    } catch (_) {
      return { ok: false, error: 'Please check your connection and try again.' };
    } finally { clearTimeout(timeout); }
  }

  window.WCCLOUD = {
    sendFeedback,
    configured, enabled, init, signIn, signInWithEmail, hasGoogle, providerList,
    signInWithPassword, signUpWithPassword, resetPassword,
    signOut, deleteAccount, currentUser, onChange,
    loadProfile, saveProfile, leaderboard,
    joinQueue, leaveQueue, findWaiting,
    puzzleRatings, recordPuzzleAttempt, puzzleBoard, shareGame, sharedGame, dailyStats, dailySolve, arenaBoard, arenaReport, arenaRegister, arenaUnregister, streakRemind, streakUnremind,
    saveGame, loadGames,
  };
})();
