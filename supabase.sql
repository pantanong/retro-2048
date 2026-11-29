-- =====================================================================
-- RETRO 2048 — Supabase leaderboard setup
-- Paste this whole file into Supabase > SQL Editor > New query > RUN.
-- Safe to run more than once.
-- =====================================================================

-- 1) Table -------------------------------------------------------------
create table if not exists public.leaderboard (
  id          bigint generated always as identity primary key,
  player_name text        not null
              check (char_length(player_name) between 3 and 10
                     and player_name ~ '^[A-Z0-9_-]+$'),
  score       integer     not null
              check (score > 0 and score <= 4000000 and score % 2 = 0),
  created_at  timestamptz not null default now()
);

-- Fast "top 10" query
create index if not exists leaderboard_score_idx
  on public.leaderboard (score desc, created_at asc);

-- 2) Row Level Security ----------------------------------------------
alter table public.leaderboard enable row level security;

-- Anyone (not logged in) may read the leaderboard
drop policy if exists "Leaderboard is public" on public.leaderboard;
create policy "Leaderboard is public"
  on public.leaderboard
  for select
  to anon, authenticated
  using (true);

-- Anyone (not logged in) may add a score — no update / delete policies,
-- so existing rows can never be changed or removed from the browser.
drop policy if exists "Anyone can submit a score" on public.leaderboard;
create policy "Anyone can submit a score"
  on public.leaderboard
  for insert
  to anon, authenticated
  with check (
    char_length(player_name) between 3 and 10
    and score > 0
    and score <= 4000000
  );

-- 3) Table privileges -------------------------------------------------
-- Browsers may only read, and insert just the name + score columns
-- (id and created_at are always filled in by the database).
revoke all on public.leaderboard from anon, authenticated;
grant select on public.leaderboard to anon, authenticated;
grant insert (player_name, score) on public.leaderboard to anon, authenticated;
