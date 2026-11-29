/* =========================================================================
   RETRO 2048 — app.js
   =========================================================================

   SUPABASE SETUP (optional — the game works fully without it)
   -------------------------------------------------------------------------
   1. Create a free project at https://supabase.com
   2. Open  SQL Editor  -> New query, paste the contents of  supabase.sql
      (in this folder) and press RUN. It creates the `leaderboard` table and
      the Row Level Security policies.
   3. Open  Project Settings -> API  (or  Connect  button at the top):
        - "Project URL"                       -> paste into SUPABASE_URL
        - "anon public" key  (legacy keys tab)
          or the "Publishable key" (sb_publishable_...) -> SUPABASE_ANON_KEY
   4. Save, commit, push to GitHub Pages. Done.

   The anon / publishable key is MEANT to be public (it ships to browsers).
   Never put the "service_role" / secret key here.
   Leave both strings empty ('') to play in offline mode.
   ========================================================================= */
const SUPABASE_URL = 'https://zgkhtuzydsepwyaboasg.supabase.co';        // e.g. 'https://abcdefghijklmnop.supabase.co'
const SUPABASE_ANON_KEY = 'sb_publishable_MWyQ7qeHajRPtdz_buziQA_jH78MqyW';   // e.g. 'eyJhbGciOi...'  or  'sb_publishable_...'

const LEADERBOARD_TABLE = 'leaderboard';
const SUPABASE_SDK_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';

/* ========================================================================= */

(() => {
  'use strict';

  const SIZE = 4;
  const WIN_VALUE = 2048;
  const MOVE_MS = 110;                   // keep in sync with --move-ms in CSS
  const NAME_RE = /^[A-Z0-9_-]{3,10}$/;
  const OFFLINE_MSG = 'OFFLINE MODE. SET SUPABASE KEYS IN APP.JS TO ENABLE. YOUR BEST: ';
  const KEYS = {
    state: 'retro2048.state',
    best: 'retro2048.best',
    muted: 'retro2048.muted',
    crt: 'retro2048.crt',
    name: 'retro2048.nickname',
  };

  /* ---------- safe localStorage ---------- */
  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode / quota */ }
    },
    remove(key) {
      try { localStorage.removeItem(key); } catch { /* ignore */ }
    },
  };

  /* ---------- DOM ---------- */
  const $ = (id) => document.getElementById(id);
  const el = {
    tiles: $('tiles'), board: $('board'), score: $('score'), best: $('best'),
    overlay: $('overlay'), overlayTitle: $('overlay-title'), overlaySub: $('overlay-sub'),
    overlayContinue: $('overlay-continue'), overlaySubmit: $('overlay-submit'), overlayRetry: $('overlay-retry'),
    btnNew: $('btn-new'), btnSave: $('btn-save'), btnTop: $('btn-top'), btnSound: $('btn-sound'), btnCrt: $('btn-crt'),
    lbPanel: $('lb-panel'), lbList: $('lb-list'), lbStatus: $('lb-status'), lbClose: $('lb-close'), lbRefresh: $('lb-refresh'),
    modal: $('submit-modal'), form: $('submit-form'), submitTitle: $('submit-title'), submitScore: $('submit-score'),
    nickname: $('nickname'), submitMsg: $('submit-msg'), submitSend: $('submit-send'), submitSkip: $('submit-skip'),
  };

  /* =======================================================================
     SOUND — tiny 8-bit synth on the Web Audio API (no audio files)
     ======================================================================= */
  const Sound = (() => {
    let ctx = null;
    let master = null;
    let muted = store.get(KEYS.muted, false) === true;

    function ac() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try {
          ctx = new AC();
          master = ctx.createGain();
          master.gain.value = 0.5;
          master.connect(ctx.destination);
        } catch { ctx = null; return null; }
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }

    // one square/triangle "blip" with a hard envelope and optional pitch slide
    function tone(freq, dur, { type = 'square', vol = 0.12, at = 0, slide = null } = {}) {
      if (muted) return;
      const c = ac();
      if (!c) return;
      const t0 = c.currentTime + at;
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slide) osc.frequency.exponentialRampToValueAtTime(slide, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g).connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }

    // short burst of white noise (for the game-over crunch)
    function noise(dur, { vol = 0.1, at = 0 } = {}) {
      if (muted) return;
      const c = ac();
      if (!c) return;
      const len = Math.floor(c.sampleRate * dur);
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = c.createBufferSource();
      const g = c.createGain();
      g.gain.value = vol;
      src.buffer = buf;
      src.connect(g).connect(master);
      src.start(c.currentTime + at);
    }

    const NOTES = [262, 294, 330, 392, 440, 523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760, 2093];

    return {
      unlock: ac,
      get muted() { return muted; },
      setMuted(v) { muted = v; store.set(KEYS.muted, v); },
      move() { tone(180, 0.06, { type: 'triangle', vol: 0.18, slide: 120 }); },
      bump() { tone(90, 0.05, { type: 'square', vol: 0.05 }); },
      merge(value) {
        const step = Math.min(NOTES.length - 2, Math.max(0, Math.log2(value) - 2));
        tone(NOTES[step], 0.07, { vol: 0.09 });
        tone(NOTES[step + 1] * 1.5, 0.09, { vol: 0.08, at: 0.05 });
      },
      win() { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 0.12, { vol: 0.1, at: i * 0.1 })); },
      gameOver() {
        [392, 330, 262, 196].forEach((f, i) => tone(f, 0.22, { vol: 0.11, at: i * 0.18, slide: f * 0.94 }));
        noise(0.35, { vol: 0.06, at: 0.75 });
      },
      coin() { tone(988, 0.07, { vol: 0.08 }); tone(1319, 0.25, { vol: 0.08, at: 0.07 }); },
      click() { tone(660, 0.03, { vol: 0.05 }); },
    };
  })();

  /* =======================================================================
     GAME STATE
     ======================================================================= */
  let grid;            // grid[r][c] = tile | null ; tile = { id, value, r, c }
  let score = 0;
  let best = Number(store.get(KEYS.best, 0)) || 0;
  let won = false;     // reached 2048 at least once
  let paused = false;  // win overlay is up
  let over = false;
  let gameId = '';
  let submittedGameId = '';
  let nextId = 1;
  const tileEls = new Map();   // id -> element

  const emptyGrid = () => Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  const newGameId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  /* ---------- rendering helpers ---------- */
  function setPos(node, r, c) {
    node.style.setProperty('--r', r);
    node.style.setProperty('--c', c);
  }

  function createTileEl(tile, anim) {
    const node = document.createElement('div');
    node.className = 'tile';
    node.dataset.v = tile.value > 8192 ? 'super' : String(tile.value);
    setPos(node, tile.r, tile.c);
    const inner = document.createElement('div');
    inner.className = 'tile-inner' + (anim ? ' anim-' + anim : '');
    inner.dataset.len = String(tile.value).length;
    inner.textContent = tile.value;
    node.appendChild(inner);
    if (anim === 'merge') node.classList.add('is-merged');
    el.tiles.appendChild(node);
    tileEls.set(tile.id, node);
    return node;
  }

  function removeTileEl(id, delay = 0) {
    const node = tileEls.get(id);
    if (!node) return;
    tileEls.delete(id);
    if (delay) setTimeout(() => node.remove(), delay);
    else node.remove();
  }

  function clearTiles() {
    tileEls.clear();
    el.tiles.textContent = '';
  }

  function updateScore(gained = 0) {
    el.score.textContent = score;
    if (score > best) {
      best = score;
      store.set(KEYS.best, best);
      el.best.parentElement.classList.remove('bump');
      void el.best.offsetWidth;
      el.best.parentElement.classList.add('bump');
    }
    el.best.textContent = best;
    if (!isConfigured()) el.lbStatus.textContent = OFFLINE_MSG + best;
    if (gained > 0) {
      const pop = document.createElement('span');
      pop.className = 'score-pop';
      pop.textContent = '+' + gained;
      el.score.parentElement.appendChild(pop);
      setTimeout(() => pop.remove(), 750);
    }
  }

  /* ---------- core ---------- */
  function emptyCells() {
    const out = [];
    for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) if (!grid[r][c]) out.push([r, c]);
    return out;
  }

  function addRandomTile() {
    const cells = emptyCells();
    if (!cells.length) return;
    const [r, c] = cells[(Math.random() * cells.length) | 0];
    const tile = { id: nextId++, value: Math.random() < 0.9 ? 2 : 4, r, c };
    grid[r][c] = tile;
    createTileEl(tile, 'new');
  }

  function canMove() {
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const t = grid[r][c];
        if (!t) return true;
        if (c + 1 < SIZE && grid[r][c + 1] && grid[r][c + 1].value === t.value) return true;
        if (r + 1 < SIZE && grid[r + 1][c] && grid[r + 1][c].value === t.value) return true;
      }
    }
    return false;
  }

  const VECTORS = {
    up: { dr: -1, dc: 0 },
    down: { dr: 1, dc: 0 },
    left: { dr: 0, dc: -1 },
    right: { dr: 0, dc: 1 },
  };

  function move(dir) {
    if (over || paused) return;
    const { dr, dc } = VECTORS[dir];
    const rows = [0, 1, 2, 3];
    const cols = [0, 1, 2, 3];
    if (dr === 1) rows.reverse();
    if (dc === 1) cols.reverse();

    const mergedIds = new Set();
    let moved = false;
    let gained = 0;
    let topMerge = 0;
    let reachedWin = false;

    for (const r of rows) {
      for (const c of cols) {
        const tile = grid[r][c];
        if (!tile) continue;

        // slide as far as possible
        let pr = r, pc = c;
        let nr = r + dr, nc = c + dc;
        while (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && !grid[nr][nc]) {
          pr = nr; pc = nc;
          nr += dr; nc += dc;
        }
        const next = (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE) ? grid[nr][nc] : null;

        if (next && next.value === tile.value && !mergedIds.has(next.id)) {
          // merge into `next`
          const merged = { id: nextId++, value: tile.value * 2, r: nr, c: nc };
          grid[r][c] = null;
          grid[nr][nc] = merged;
          mergedIds.add(merged.id);

          const movingEl = tileEls.get(tile.id);
          if (movingEl) setPos(movingEl, nr, nc);
          removeTileEl(tile.id, MOVE_MS + 20);
          removeTileEl(next.id, MOVE_MS + 20);
          createTileEl(merged, 'merge');

          gained += merged.value;
          topMerge = Math.max(topMerge, merged.value);
          if (merged.value === WIN_VALUE && !won) reachedWin = true;
          moved = true;
        } else if (pr !== r || pc !== c) {
          grid[r][c] = null;
          grid[pr][pc] = tile;
          tile.r = pr; tile.c = pc;
          const node = tileEls.get(tile.id);
          if (node) setPos(node, pr, pc);
          moved = true;
        }
      }
    }

    if (!moved) { Sound.bump(); return; }

    score += gained;
    updateScore(gained);
    if (topMerge) Sound.merge(topMerge); else Sound.move();

    addRandomTile();

    if (reachedWin) {
      won = true;
      paused = true;
      setTimeout(() => { Sound.win(); showOverlay('win'); }, MOVE_MS + 120);
    } else if (!canMove()) {
      over = true;
      setTimeout(onGameOver, MOVE_MS + 260);
    }
    saveState();
  }

  function onGameOver() {
    Sound.gameOver();
    el.board.classList.remove('shake');
    void el.board.offsetWidth;
    el.board.classList.add('shake');
    showOverlay('over');
    if (score > 0 && submittedGameId !== gameId) {
      setTimeout(() => { if (over && el.modal.classList.contains('hidden')) openSubmit('GAME OVER'); }, 1100);
    }
  }

  function showOverlay(kind) {
    el.overlay.classList.remove('hidden', 'win');
    if (kind === 'win') {
      el.overlay.classList.add('win');
      el.overlayTitle.textContent = 'YOU WIN!';
      el.overlayContinue.classList.remove('hidden');
    } else {
      el.overlayTitle.textContent = 'GAME OVER';
      el.overlayContinue.classList.add('hidden');
    }
    el.overlaySub.textContent = 'SCORE ' + score;
    el.overlaySubmit.classList.toggle('hidden', score <= 0 || submittedGameId === gameId);
  }

  function hideOverlay() { el.overlay.classList.add('hidden'); }

  function newGame() {
    grid = emptyGrid();
    score = 0;
    won = false;
    paused = false;
    over = false;
    gameId = newGameId();
    clearTiles();
    hideOverlay();
    updateScore();
    addRandomTile();
    addRandomTile();
    saveState();
  }

  /* ---------- persistence of the current game ---------- */
  function saveState() {
    store.set(KEYS.state, {
      cells: grid.map((row) => row.map((t) => (t ? t.value : 0))),
      score, won, over, gameId, submittedGameId,
    });
  }

  function loadState() {
    const s = store.get(KEYS.state, null);
    if (!s || !Array.isArray(s.cells) || s.cells.length !== SIZE || s.over) return false;
    const g = emptyGrid();
    let count = 0;
    for (let r = 0; r < SIZE; r++) {
      if (!Array.isArray(s.cells[r]) || s.cells[r].length !== SIZE) return false;
      for (let c = 0; c < SIZE; c++) {
        const v = Number(s.cells[r][c]);
        if (v > 0 && Number.isInteger(Math.log2(v))) { g[r][c] = { id: nextId++, value: v, r, c }; count++; }
      }
    }
    if (!count) return false;
    grid = g;
    score = Number(s.score) || 0;
    won = !!s.won;
    over = false;
    paused = false;
    gameId = typeof s.gameId === 'string' && s.gameId ? s.gameId : newGameId();
    submittedGameId = typeof s.submittedGameId === 'string' ? s.submittedGameId : '';
    clearTiles();
    for (const row of grid) for (const t of row) if (t) createTileEl(t, 'new');
    updateScore();
    if (!canMove()) { over = true; showOverlay('over'); }
    return true;
  }

  /* =======================================================================
     INPUT — keyboard + touch swipe
     ======================================================================= */
  const KEY_DIR = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',   // e.code => works on Thai layout too
  };

  // the leaderboard only blocks input when it is shown as a pop-up (narrow screens)
  const lbIsPopup = () => el.lbPanel.classList.contains('open') && getComputedStyle(el.lbPanel).position === 'fixed';
  const modalOpen = () => !el.modal.classList.contains('hidden') || lbIsPopup();

  document.addEventListener('keydown', (e) => {
    Sound.unlock();
    if (e.key === 'Escape') { closeSubmit(); closeLeaderboard(); return; }
    if (modalOpen() || e.target instanceof HTMLInputElement) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const dir = KEY_DIR[e.code] || KEY_DIR[e.key];
    if (!dir) return;
    e.preventDefault();
    move(dir);
  });

  // Swipe: fire as soon as the finger passes the threshold (feels instant),
  // with a fallback on touchend for short quick flicks.
  let touch = null;
  const SWIPE_MIN = 22;

  function swipeDir(dx, dy) {
    const ax = Math.abs(dx), ay = Math.abs(dy);
    if (Math.max(ax, ay) < SWIPE_MIN) return null;
    if (ax > ay * 1.15) return dx > 0 ? 'right' : 'left';
    if (ay > ax * 1.15) return dy > 0 ? 'down' : 'up';
    return null;
  }

  function isUiTarget(t) {
    return t instanceof Element && !!t.closest('button, input, .modal, .lb-panel');
  }

  document.addEventListener('touchstart', (e) => {
    Sound.unlock();
    if (e.touches.length !== 1 || modalOpen() || isUiTarget(e.target)) { touch = null; return; }
    const t = e.touches[0];
    touch = { x: t.clientX, y: t.clientY, fired: false };
  }, { passive: true });

  document.addEventListener('touchmove', (e) => {
    if (!touch) {
      // never let the page rubber-band outside scrollable UI
      if (!isUiTarget(e.target)) e.preventDefault();
      return;
    }
    e.preventDefault();
    if (touch.fired || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dir = swipeDir(t.clientX - touch.x, t.clientY - touch.y);
    if (dir) { touch.fired = true; move(dir); }
  }, { passive: false });

  document.addEventListener('touchend', (e) => {
    if (!touch) return;
    if (!touch.fired) {
      const t = e.changedTouches[0];
      const dir = swipeDir(t.clientX - touch.x, t.clientY - touch.y);
      if (dir) move(dir);
    }
    touch = null;
  }, { passive: true });

  document.addEventListener('touchcancel', () => { touch = null; });

  // iOS Safari pinch-zoom / double-tap zoom guards
  // (double-tap zoom is already disabled via CSS touch-action)
  ['gesturestart', 'gesturechange'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault()));

  /* =======================================================================
     LEADERBOARD — Supabase (lazy-loaded; game never depends on it)
     ======================================================================= */
  const isConfigured = () =>
    typeof SUPABASE_URL === 'string' && /^https:\/\/[^\s]+$/.test(SUPABASE_URL.trim()) &&
    typeof SUPABASE_ANON_KEY === 'string' && SUPABASE_ANON_KEY.trim().length > 20;

  let clientPromise = null;
  let highlightId = null;

  function getClient() {
    if (clientPromise) return clientPromise;
    if (!isConfigured()) { clientPromise = Promise.resolve(null); return clientPromise; }

    clientPromise = new Promise((resolve) => {
      const make = () => {
        try {
          return window.supabase.createClient(SUPABASE_URL.trim(), SUPABASE_ANON_KEY.trim(), {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          });
        } catch (err) {
          console.warn('[2048] Supabase client error:', err);
          return null;
        }
      };
      if (window.supabase && window.supabase.createClient) { resolve(make()); return; }

      const timer = setTimeout(() => { console.warn('[2048] Supabase SDK load timed out'); resolve(null); }, 10000);
      const s = document.createElement('script');
      s.src = SUPABASE_SDK_URL;
      s.async = true;
      s.onload = () => { clearTimeout(timer); resolve(window.supabase ? make() : null); };
      s.onerror = () => { clearTimeout(timer); console.warn('[2048] Could not load Supabase SDK'); resolve(null); };
      document.head.appendChild(s);
    }).then((client) => {
      if (!client) clientPromise = null; // allow a retry later (e.g. network back)
      return client;
    });
    return clientPromise;
  }

  function renderLeaderboard(rows) {
    el.lbList.textContent = '';
    for (let i = 0; i < 10; i++) {
      const row = rows[i];
      const li = document.createElement('li');
      const rank = document.createElement('span');
      const name = document.createElement('span');
      const pts = document.createElement('span');
      rank.className = 'rank'; name.className = 'name'; pts.className = 'pts';
      rank.textContent = String(i + 1).padStart(2, '0') + '.';
      if (row) {
        name.textContent = String(row.player_name || '???');   // textContent => no HTML injection
        pts.textContent = Number(row.score) || 0;
        if (highlightId !== null && row.id === highlightId) li.classList.add('me');
      } else {
        li.classList.add('empty');
        name.textContent = '----------';
        pts.textContent = '0';
      }
      li.append(rank, name, pts);
      el.lbList.appendChild(li);
    }
  }

  let lbLoading = false;
  async function loadLeaderboard() {
    if (lbLoading) return;
    if (!isConfigured()) {
      renderLeaderboard([]);
      el.lbStatus.textContent = OFFLINE_MSG + best;
      return;
    }
    lbLoading = true;
    el.lbStatus.textContent = 'LOADING...';
    try {
      const client = await getClient();
      if (!client) throw new Error('no client');
      const { data, error } = await client
        .from(LEADERBOARD_TABLE)
        .select('id, player_name, score, created_at')
        .order('score', { ascending: false })
        .order('created_at', { ascending: true })
        .limit(10);
      if (error) throw error;
      renderLeaderboard(data || []);
      el.lbStatus.textContent = 'YOUR BEST: ' + best;
    } catch (err) {
      console.warn('[2048] Leaderboard load failed:', err);
      renderLeaderboard([]);
      el.lbStatus.textContent = 'CONNECTION ERROR. TRY REFRESH.';
    } finally {
      lbLoading = false;
    }
  }

  function openLeaderboard() {
    el.lbPanel.classList.add('open');
    loadLeaderboard();
  }
  function closeLeaderboard() { el.lbPanel.classList.remove('open'); }

  /* ---------- submit modal ---------- */
  let sending = false;

  function openSubmit(title) {
    el.submitTitle.textContent = title;
    el.submitScore.textContent = score;
    el.nickname.value = store.get(KEYS.name, '') || '';
    el.submitMsg.className = 'submit-msg';
    el.submitMsg.textContent = '';

    if (!isConfigured()) {
      el.submitMsg.textContent = 'ONLINE BOARD NOT SET UP. SCORE SAVED ON THIS DEVICE ONLY.';
      el.submitSend.disabled = true;
    } else if (score <= 0) {
      el.submitMsg.textContent = 'SCORE SOME POINTS FIRST!';
      el.submitSend.disabled = true;
    } else if (submittedGameId === gameId) {
      el.submitMsg.textContent = 'THIS GAME WAS ALREADY SUBMITTED.';
      el.submitSend.disabled = true;
    } else {
      el.submitSend.disabled = false;
    }
    el.modal.classList.remove('hidden');
    // focusing opens the on-screen keyboard; only do it on non-touch devices
    if (!matchMedia('(pointer: coarse)').matches) setTimeout(() => el.nickname.focus(), 50);
  }

  function closeSubmit() {
    el.modal.classList.add('hidden');
    el.nickname.blur();
  }

  el.nickname.addEventListener('input', () => {
    const clean = el.nickname.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 10);
    if (clean !== el.nickname.value) el.nickname.value = clean;
  });

  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sending || el.submitSend.disabled) return;
    const name = el.nickname.value.trim().toUpperCase();
    if (!NAME_RE.test(name)) {
      el.submitMsg.className = 'submit-msg';
      el.submitMsg.textContent = 'NAME MUST BE 3-10 CHARS (A-Z 0-9 _ -)';
      Sound.bump();
      return;
    }
    store.set(KEYS.name, name);
    const submitScore = score;
    const submitGame = gameId;

    sending = true;
    el.submitSend.disabled = true;
    el.submitMsg.className = 'submit-msg';
    el.submitMsg.textContent = 'SENDING...';
    try {
      const client = await getClient();
      if (!client) throw new Error('Supabase not available');
      const { data, error } = await client
        .from(LEADERBOARD_TABLE)
        .insert({ player_name: name, score: submitScore })
        .select('id')
        .single();
      if (error) throw error;

      highlightId = data ? data.id : null;
      submittedGameId = submitGame;
      saveState();
      Sound.coin();
      el.submitMsg.className = 'submit-msg ok';
      el.submitMsg.textContent = 'SCORE SAVED! GG ' + name;
      el.overlaySubmit.classList.add('hidden');
      setTimeout(() => { closeSubmit(); openLeaderboard(); }, 900);
    } catch (err) {
      console.warn('[2048] Submit failed:', err);
      el.submitMsg.className = 'submit-msg';
      el.submitMsg.textContent = 'SEND FAILED. CHECK CONNECTION & TRY AGAIN.';
      el.submitSend.disabled = false;
    } finally {
      sending = false;
    }
  });

  /* =======================================================================
     BUTTONS & TOGGLES
     ======================================================================= */
  function applySoundBtn() {
    el.btnSound.textContent = Sound.muted ? 'SND:OFF' : 'SND:ON';
    el.btnSound.setAttribute('aria-pressed', String(!Sound.muted));
  }
  function applyCrt(on) {
    document.body.classList.toggle('crt-on', on);
    el.btnCrt.textContent = on ? 'CRT:ON' : 'CRT:OFF';
    el.btnCrt.setAttribute('aria-pressed', String(on));
  }

  const onClick = (node, fn) => node.addEventListener('click', (e) => { Sound.unlock(); fn(e); node.blur(); });

  onClick(el.btnNew, () => { Sound.click(); newGame(); });
  onClick(el.btnSave, () => { Sound.click(); openSubmit('SAVE SCORE'); });
  onClick(el.btnTop, () => { Sound.click(); openLeaderboard(); });
  onClick(el.btnSound, () => { Sound.setMuted(!Sound.muted); applySoundBtn(); Sound.click(); });
  onClick(el.btnCrt, () => {
    const on = !document.body.classList.contains('crt-on');
    store.set(KEYS.crt, on);
    applyCrt(on);
    Sound.click();
  });

  onClick(el.overlayContinue, () => { Sound.click(); paused = false; hideOverlay(); });
  onClick(el.overlaySubmit, () => { Sound.click(); openSubmit(over ? 'GAME OVER' : 'SAVE SCORE'); });
  onClick(el.overlayRetry, () => { Sound.click(); newGame(); });

  onClick(el.lbClose, closeLeaderboard);
  onClick(el.lbRefresh, () => { Sound.click(); loadLeaderboard(); });
  el.lbPanel.addEventListener('click', (e) => { if (e.target === el.lbPanel) closeLeaderboard(); });

  onClick(el.submitSkip, closeSubmit);
  el.modal.addEventListener('click', (e) => { if (e.target === el.modal) closeSubmit(); });

  /* =======================================================================
     BOOT
     ======================================================================= */
  applySoundBtn();
  applyCrt(store.get(KEYS.crt, true) !== false);
  if (!loadState()) newGame();
  updateScore();
  loadLeaderboard();
})();
