-- =====================================================================
-- RETRO 2048 — Supabase leaderboard setup
-- Paste this whole file into Supabase > SQL Editor > New query > RUN.
-- Safe to run more than once.
--
-- One row per game: every game gets a secret random game_token in the
-- browser. Saving again in the same game updates that row (only if the
-- new score is higher). game_token can't be read back by anyone, so other
-- players can't touch your row.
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

alter table public.leaderboard add column if not exists game_token uuid;
alter table public.leaderboard add column if not exists updated_at timestamptz not null default now();
create unique index if not exists leaderboard_game_token_key on public.leaderboard (game_token);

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

-- No insert / update / delete policies: browsers write only through
-- the submit_score() function below.
drop policy if exists "Anyone can submit a score" on public.leaderboard;

-- 3) Table privileges -------------------------------------------------
-- Browsers may read every column except the secret game_token.
revoke all on public.leaderboard from anon, authenticated;
grant select (id, player_name, score, created_at, updated_at)
  on public.leaderboard to anon, authenticated;

-- 4) submit_score(): insert a game's score, or raise it if it's higher -
create or replace function public.submit_score(
  p_name  text,
  p_score integer,
  p_token uuid
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id   bigint;
  v_name text := upper(trim(coalesce(p_name, '')));
begin
  if p_token is null then
    raise exception 'game token required';
  end if;
  if v_name !~ '^[A-Z0-9_-]{3,10}$' then
    raise exception 'invalid player name';
  end if;
  if p_score is null or p_score <= 0 or p_score > 4000000 or p_score % 2 <> 0 then
    raise exception 'invalid score';
  end if;

  insert into public.leaderboard as l (player_name, score, game_token)
  values (v_name, p_score, p_token)
  on conflict (game_token) do update
    set score       = excluded.score,
        player_name = excluded.player_name,
        updated_at  = now()
    where excluded.score > l.score
  returning l.id into v_id;

  -- same or lower score than already saved: keep the row, return its id
  if v_id is null then
    select l.id into v_id from public.leaderboard l where l.game_token = p_token;
  end if;

  return v_id;
end;
$$;

revoke all on function public.submit_score(text, integer, uuid) from public;
grant execute on function public.submit_score(text, integer, uuid) to anon, authenticated;
