-- v116 events: 'puzzle_nudge' (help arrived by itself in a puzzle), 'daily_cta'
-- (today's puzzle opened from the banner or a puzzle run), 'short_open' and
-- 'short_solved' (hollowchess.com/p/N). Applied 2026-11-29. Until then these
-- four were sent by the site and refused here: the insert policy is an allowlist.
drop policy if exists "anon can log events" on public.events;
create policy "anon can log events" on public.events for insert to anon, authenticated
with check (name = any (array[
  'visit','enter','tutorial_start','tutorial_done','game_start','game_end','signup','signin',
  'game_leave','game_return','game_resume','first_move',
  'puzzle_start','puzzle_solved','puzzle_rated','feedback','skip_wait','support_click',
  'signup_prompt','signup_prompt_click','share','daily_start','daily_solved','arena_open','arena_game',
  'arena_register','intro','signup_gate','badge','streak_remind',
  'puzzle_nudge','daily_cta','short_open','short_solved'
]::text[]));
