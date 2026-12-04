-- Event names the site may log anonymously. The policy is an allowlist, so a
-- new WCSTATS.track('name') does NOTHING until its name is added here: the
-- insert is rejected silently (stats.js swallows errors by design). Applied
-- 2026-11-12 (signup_prompt* added 2026-11-14, share 2026-11-19; synced with the live list and daily_past* added 2026-12-04, v120); before that game_leave, first_move, puzzle_* etc. never landed.
drop policy if exists "anon can log events" on public.events;
create policy "anon can log events" on public.events for insert to anon, authenticated
with check (name = any (array[
  'visit','enter','tutorial_start','tutorial_done','game_start','game_end','signup','signin',
  'game_leave','game_return','game_resume','first_move',
  'puzzle_start','puzzle_solved','puzzle_rated','feedback','skip_wait','support_click',
  'signup_prompt','signup_prompt_click','share',
  'daily_start','daily_solved','arena_open','arena_game','arena_register','intro','signup_gate',
  'badge','streak_remind','puzzle_nudge','daily_cta','short_open','short_solved',
  'daily_past','daily_past_solved'
]::text[]));
