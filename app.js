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
    music: 'retro2048.music',
    musicVol: 'retro2048.musicVolume',
    sfxVol: 'retro2048.sfxVolume',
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

  function clamp01(v) {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.7;
  }

  /* ---------- DOM ---------- */
  const $ = (id) => document.getElementById(id);
  const el = {
    tiles: $('tiles'), board: $('board'), score: $('score'), best: $('best'),
    overlay: $('overlay'), overlayTitle: $('overlay-title'), overlaySub: $('overlay-sub'),
    overlayContinue: $('overlay-continue'), overlaySubmit: $('overlay-submit'), overlayRetry: $('overlay-retry'),
    btnNew: $('btn-new'), btnSave: $('btn-save'), btnTop: $('btn-top'), btnOptions: $('btn-options'),
    opts: $('options-modal'), optMusic: $('opt-music'), optMusicVol: $('opt-music-vol'), optMusicVal: $('opt-music-val'),
    optSfx: $('opt-sfx'), optSfxVol: $('opt-sfx-vol'), optSfxVal: $('opt-sfx-val'), optCrt: $('opt-crt'), optClose: $('opt-close'),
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
    let volume = clamp01(store.get(KEYS.sfxVol, 0.8));
    const sfxLevel = () => 0.6 * volume;

    function ac() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try {
          ctx = new AC();
          master = ctx.createGain();
          master.gain.value = sfxLevel();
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
      context: ac,
      get ready() { return ctx !== null; },
      get muted() { return muted; },
      setMuted(v) { muted = v; store.set(KEYS.muted, v); },
      get volume() { return volume; },
      setVolume(v) {
        volume = clamp01(v);
        store.set(KEYS.sfxVol, volume);
        if (ctx && master) master.gain.setTargetAtTime(sfxLevel(), ctx.currentTime, 0.02);
      },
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
     BACKGROUND MUSIC — original 8-bar chiptune loop, sequenced live with
     Web Audio (square lead, triangle bass, noise drums). No audio files.
     ======================================================================= */
  const Music = (() => {
    let enabled = store.get(KEYS.music, true) !== false;
    let volume = clamp01(store.get(KEYS.musicVol, 0.6));
    const level = () => 0.9 * volume;
    let playing = false;
    let timer = null;
    let out = null;
    let noiseBuf = null;
    let step = 0;
    let nextTime = 0;

    const BPM = 132;
    const STEP = 60 / BPM / 4;            // one 16th note, in seconds
    const LOOKAHEAD = 0.15;               // schedule this far ahead
    const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

    // chord roots per bar: Am  F  C  G   (bass, MIDI note numbers)
    const BASS = [45, 41, 48, 43];

    // lead melody, 8 bars x 16 steps; 0 = rest (note holds until the next one)
    const LEAD = [
      // A section
      69, 0, 72, 0, 76, 0, 74, 72, 74, 0, 72, 0, 69, 0, 0, 0,
      65, 0, 69, 0, 72, 0, 74, 0, 72, 0, 69, 0, 65, 0, 0, 0,
      67, 0, 72, 0, 76, 0, 79, 0, 76, 0, 74, 0, 72, 0, 0, 0,
      71, 0, 74, 0, 79, 0, 77, 76, 74, 0, 71, 0, 74, 0, 0, 0,
      // B section
      76, 0, 0, 76, 74, 0, 72, 0, 74, 0, 76, 0, 81, 0, 0, 0,
      77, 0, 76, 0, 74, 0, 72, 0, 74, 0, 0, 72, 69, 0, 0, 0,
      72, 0, 76, 0, 79, 0, 0, 79, 81, 0, 79, 0, 76, 0, 0, 0,
      74, 0, 0, 74, 76, 0, 74, 0, 71, 0, 67, 0, 69, 0, 0, 0,
    ];
    const TOTAL = LEAD.length;

    function ensureOut(c) {
      if (out) return;
      out = c.createGain();
      out.gain.value = level();
      out.connect(c.destination);
      const len = Math.floor(c.sampleRate * 0.2);
      noiseBuf = c.createBuffer(1, len, c.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }

    function osc(c, type, freq, t, dur, vol, slideTo) {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
      g.gain.setValueAtTime(vol, t + dur * 0.6);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + dur + 0.02);
    }

    function noise(c, t, dur, vol, hp) {
      const s = c.createBufferSource();
      const f = c.createBiquadFilter();
      const g = c.createGain();
      s.buffer = noiseBuf;
      f.type = 'highpass';
      f.frequency.value = hp;
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f).connect(g).connect(out);
      s.start(t);
      s.stop(t + dur + 0.02);
    }

    function playStep(c, i, t) {
      const inBar = i % 16;
      const bar = Math.floor(i / 16) % 4;

      // lead: hold until the next note (max 4 steps)
      const note = LEAD[i];
      if (note) {
        let len = 1;
        while (len < 4 && !LEAD[(i + len) % TOTAL]) len++;
        osc(c, 'square', midi(note), t, len * STEP * 0.92, 0.045);
      }
      // bass: octave bounce on 8th notes
      if (inBar % 2 === 0) {
        const root = BASS[bar] + (inBar % 4 === 2 ? 12 : 0);
        osc(c, 'triangle', midi(root), t, STEP * 1.7, 0.16);
      }
      // drums
      if (inBar === 0 || inBar === 8 || inBar === 10) osc(c, 'sine', 140, t, 0.12, 0.22, 45);   // kick
      if (inBar === 4 || inBar === 12) noise(c, t, 0.11, 0.09, 1200);                            // snare
      if (inBar % 2 === 1) noise(c, t, 0.03, 0.035, 7000);                                       // hi-hat
    }

    function tick() {
      const c = Sound.context();
      if (!c) return;
      if (nextTime < c.currentTime) nextTime = c.currentTime + 0.05;   // after a suspend
      while (nextTime < c.currentTime + LOOKAHEAD) {
        playStep(c, step, nextTime);
        nextTime += STEP;
        step = (step + 1) % TOTAL;
      }
    }

    function start() {
      if (!enabled || playing) return;
      const c = Sound.context();
      if (!c) return;
      ensureOut(c);
      out.gain.cancelScheduledValues(c.currentTime);
      out.gain.setValueAtTime(level(), c.currentTime);
      nextTime = c.currentTime + 0.06;
      playing = true;
      tick();
      timer = setInterval(tick, 25);
    }

    function stop() {
      if (!playing) return;
      playing = false;
      clearInterval(timer);
      timer = null;
      const c = Sound.context();
      if (c && out) {              // quick fade so already-scheduled notes don't click
        out.gain.cancelScheduledValues(c.currentTime);
        out.gain.setValueAtTime(out.gain.value, c.currentTime);
        out.gain.linearRampToValueAtTime(0.0001, c.currentTime + 0.15);
      }
    }

    return {
      start, stop,
      restart() { stop(); step = 0; setTimeout(start, 180); },
      get enabled() { return enabled; },
      setEnabled(v) { enabled = v; store.set(KEYS.music, v); if (!v) stop(); },
      get volume() { return volume; },
      setVolume(v) {
        volume = clamp01(v);
        store.set(KEYS.musicVol, volume);
        const c = Sound.ready ? Sound.context() : null;
        if (c && out && playing) out.gain.setTargetAtTime(level(), c.currentTime, 0.03);
      },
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
  let submittedScore = 0;   // highest score already sent for THIS game
  let nextId = 1;
  const tileEls = new Map();   // id -> element

  const emptyGrid = () => Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  // each game gets a secret random UUID; the server uses it to update the
  // same leaderboard row when you save again later in the same game
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  function newGameId() {
    if (window.crypto && typeof crypto.randomUUID === 'function') {
      try { return crypto.randomUUID(); } catch { /* insecure context */ }
    }
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  const canSubmitMore = () => score > submittedScore;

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
    Music.stop();
    Sound.gameOver();
    el.board.classList.remove('shake');
    void el.board.offsetWidth;
    el.board.classList.add('shake');
    showOverlay('over');
    if (score > 0 && canSubmitMore()) {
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
    el.overlaySubmit.classList.toggle('hidden', score <= 0 || !canSubmitMore());
  }

  function hideOverlay() { el.overlay.classList.add('hidden'); }

  function newGame() {
    grid = emptyGrid();
    score = 0;
    won = false;
    paused = false;
    over = false;
    gameId = newGameId();
    submittedScore = 0;
    clearTiles();
    hideOverlay();
    updateScore();
    addRandomTile();
    addRandomTile();
    saveState();
    if (Sound.ready) Music.restart();   // only once audio was unlocked by a tap/key
  }

  /* ---------- persistence of the current game ---------- */
  function saveState() {
    store.set(KEYS.state, {
      cells: grid.map((row) => row.map((t) => (t ? t.value : 0))),
      score, won, over, gameId, submittedScore,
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
    if (typeof s.gameId === 'string' && UUID_RE.test(s.gameId)) {
      gameId = s.gameId;
      submittedScore = Number(s.submittedScore) || 0;
    } else {                      // save from an older version of the game
      gameId = newGameId();
      submittedScore = 0;
    }
    clearTiles();
    for (const row of grid) for (const t of row) if (t) createTileEl(t, 'new');
    updateScore();
    if (!canMove()) { over = true; showOverlay('over'); }
    return true;
  }

  // music plays while a game is in progress and the page is visible
  function ensureMusic() {
    if (!over && !document.hidden) Music.start();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) Music.stop(); else ensureMusic();
  });

  /* =======================================================================
     INPUT — keyboard + touch swipe
     ======================================================================= */
  const KEY_DIR = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',   // e.code => works on Thai layout too
  };

  // the leaderboard only blocks input when it is shown as a pop-up (narrow screens)
  const lbIsPopup = () => el.lbPanel.classList.contains('open') && getComputedStyle(el.lbPanel).position === 'fixed';
  const modalOpen = () => !el.modal.classList.contains('hidden') || !el.opts.classList.contains('hidden') || lbIsPopup();

  document.addEventListener('keydown', (e) => {
    Sound.unlock();
    ensureMusic();
    if (e.key === 'Escape') { closeSubmit(); closeLeaderboard(); closeOptions(); return; }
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
    ensureMusic();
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
    } else if (!canSubmitMore()) {
      el.submitMsg.textContent = 'ALREADY SAVED. SCORE MORE TO UPDATE IT.';
      el.submitSend.disabled = true;
    } else {
      el.submitSend.disabled = false;
      if (submittedScore > 0) {
        el.submitMsg.className = 'submit-msg ok';
        el.submitMsg.textContent = 'UPDATES YOUR SAVED SCORE (' + submittedScore + ')';
      }
    }
    el.submitSend.textContent = submittedScore > 0 ? 'UPDATE' : 'SEND';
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
    const wasUpdate = submittedScore > 0;

    sending = true;
    el.submitSend.disabled = true;
    el.submitMsg.className = 'submit-msg';
    el.submitMsg.textContent = 'SENDING...';
    try {
      const client = await getClient();
      if (!client) throw new Error('Supabase not available');
      // insert this game's row, or raise its score if it's higher (see supabase.sql)
      const { data, error } = await client.rpc('submit_score', {
        p_name: name,
        p_score: submitScore,
        p_token: submitGame,
      });
      if (error) throw error;

      highlightId = typeof data === 'number' ? data : null;
      if (submitGame === gameId) submittedScore = Math.max(submittedScore, submitScore);
      saveState();
      Sound.coin();
      el.submitMsg.className = 'submit-msg ok';
      el.submitMsg.textContent = (wasUpdate ? 'SCORE UPDATED! GG ' : 'SCORE SAVED! GG ') + name;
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
  /* ---------- OPTIONS panel (music / sfx volume, CRT) ---------- */
  const pct = (v) => Math.round(v * 100);

  function setToggle(btn, on) {
    btn.textContent = on ? 'ON' : 'OFF';
    btn.setAttribute('aria-pressed', String(on));
  }

  function renderOptions() {
    setToggle(el.optMusic, Music.enabled);
    setToggle(el.optSfx, !Sound.muted);
    setToggle(el.optCrt, document.body.classList.contains('crt-on'));
    el.optMusicVol.value = pct(Music.volume);
    el.optSfxVol.value = pct(Sound.volume);
    el.optMusicVal.textContent = pct(Music.volume);
    el.optSfxVal.textContent = pct(Sound.volume);
    el.optMusicVol.disabled = !Music.enabled;
    el.optSfxVol.disabled = Sound.muted;
    paintSlider(el.optMusicVol);
    paintSlider(el.optSfxVol);
  }

  // filled part of the slider track
  function paintSlider(input) {
    input.style.setProperty('--fill', input.value + '%');
  }

  function openOptions() {
    renderOptions();
    el.opts.classList.remove('hidden');
  }
  function closeOptions() { el.opts.classList.add('hidden'); }

  function applyCrt(on) {
    document.body.classList.toggle('crt-on', on);
  }

  const onClick = (node, fn) => node.addEventListener('click', (e) => { Sound.unlock(); fn(e); ensureMusic(); node.blur(); });

  onClick(el.btnNew, () => { Sound.click(); newGame(); });
  onClick(el.btnSave, () => { Sound.click(); openSubmit('SAVE SCORE'); });
  onClick(el.btnTop, () => { Sound.click(); openLeaderboard(); });
  onClick(el.btnOptions, () => { Sound.click(); openOptions(); });
  onClick(el.optClose, closeOptions);
  el.opts.addEventListener('click', (e) => { if (e.target === el.opts) closeOptions(); });

  onClick(el.optMusic, () => {
    Music.setEnabled(!Music.enabled);
    renderOptions();
    Sound.click();
  });
  onClick(el.optSfx, () => {
    Sound.setMuted(!Sound.muted);
    renderOptions();
    Sound.click();
  });
  onClick(el.optCrt, () => {
    const on = !document.body.classList.contains('crt-on');
    store.set(KEYS.crt, on);
    applyCrt(on);
    renderOptions();
    Sound.click();
  });

  // live volume changes while dragging
  el.optMusicVol.addEventListener('input', () => {
    Sound.unlock();
    Music.setVolume(el.optMusicVol.value / 100);
    el.optMusicVal.textContent = el.optMusicVol.value;
    paintSlider(el.optMusicVol);
    ensureMusic();
  });
  el.optSfxVol.addEventListener('input', () => {
    Sound.setVolume(el.optSfxVol.value / 100);
    el.optSfxVal.textContent = el.optSfxVol.value;
    paintSlider(el.optSfxVol);
  });
  el.optSfxVol.addEventListener('change', () => { Sound.unlock(); Sound.merge(16); });   // preview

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
  applyCrt(store.get(KEYS.crt, true) !== false);
  if (!loadState()) newGame();
  updateScore();
  loadLeaderboard();
})();
