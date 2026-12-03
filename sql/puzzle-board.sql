-- Global puzzle leaderboard (v119). Run once in the Supabase SQL editor.
--
-- 1. The puzzle rating column is written ONLY by hc_puzzle_attempt (security
--    definer). Until now the "update own profile" policy let a signed-in client
--    PATCH its own puzzle_rating straight through the REST API, which is fine for
--    a private number and not for a public leaderboard. So INSERT and UPDATE on
--    profiles are granted column by column, everything except puzzle_rating.
--    NOTE: a column added to profiles later must be added to both grants below,
--    or the client's profile upsert will fail on it.
-- 2. hc_puzzle_board(): the top N by puzzle rating, your own rank, and the total.
--    Listed: accounts with at least 3 rated (first) attempts, so nobody sits on
--    the board at the default 1000 without having played.

revoke insert, update on public.profiles from anon, authenticated;
grant insert (id, name, elo, wins, losses, draws, updated_at, dob, chess_level, puzzles, chesscom, lichess)
  on public.profiles to authenticated;
-- id is in the UPDATE list on purpose: the client's upsert runs
-- ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id, ... and fails without it.
-- RLS "update own profile" (auth.uid() = id) still pins every row to its owner.
grant update (id, name, elo, wins, losses, draws, updated_at, dob, chess_level, puzzles, chesscom, lichess)
  on public.profiles to authenticated;

create or replace function hc_puzzle_board(p_limit int default 10)
returns json
language sql
stable
security definer
set search_path = public
as $$
  with counts as (
    select user_id,
           count(distinct puzzle_id)                          as rated_n,
           count(distinct puzzle_id) filter (where solved)    as solved_n
    from puzzle_attempts group by user_id
  ),
  players as (
    select p.id,
           case when lower(coalesce(trim(p.name), '')) in ('', 'you', 'anonymous') then 'Anonymous'
                else p.name end                                as name,
           p.puzzle_rating                                     as rating,
           coalesce(c.rated_n, 0)                              as rated_n,
           coalesce(c.solved_n, 0)                             as solved_n
    from profiles p left join counts c on c.user_id = p.id
  ),
  listed as (
    select *, rank() over (order by rating desc, solved_n desc) as rk
    from players where rated_n >= 3
  )
  select json_build_object(
    'top', coalesce((
      select json_agg(json_build_object('rank', rk, 'name', name, 'rating', rating,
                                        'solved', solved_n, 'me', id = auth.uid()) order by rk, name)
      from (select * from listed order by rk, name limit greatest(1, least(coalesce(p_limit, 10), 100))) t
    ), '[]'::json),
    'total', (select count(*) from listed),
    'me', (select json_build_object('rank', rk, 'rating', rating, 'solved', solved_n) from listed where id = auth.uid()),
    'me_rated', (select rated_n from players where id = auth.uid()),
    'need', 3
  );
$$;

revoke all on function hc_puzzle_board(int) from public;
grant execute on function hc_puzzle_board(int) to anon, authenticated;
