-- Prize arenas. Applied 2026-12-09.
--
-- An ordinary Sunday Arena becomes a prize arena when a row for its week is put
-- in arena_events (by hand, in the SQL editor). Two kinds of prize:
--   * the winner: top of the standings among signed-in players
--   * the draw:   picked from every signed-in player who finished min_games,
--                 so there is nothing to gain from an engine: turning up wins
-- Only accounts can win (a guest cannot be paid), which the arena sheet says.
--
-- The draw is run by hand after the hour, with a seed chosen at that moment:
--   select hc_arena_draw(3, 'any words');
-- Players are ordered by md5(who || seed), so the same seed always gives the
-- same result and the row keeps the seed that was used. Nothing here is callable
-- by the site's users except the read-only board.

create table if not exists arena_events (
  week        integer primary key,
  title       text not null,
  min_games   integer not null default 3,
  top_prize   integer not null default 0,      -- to the winner, in rupees
  draw_prizes integer not null default 0,      -- how many names are drawn
  draw_amount integer not null default 0,      -- each, in rupees
  seed        text,
  drawn_at    timestamptz
);
alter table arena_events enable row level security;

create table if not exists arena_prizes (
  week   integer not null references arena_events on delete cascade,
  who    text not null,
  name   text not null,
  kind   text not null check (kind in ('winner', 'draw')),
  amount integer not null,
  primary key (week, who, kind)
);
alter table arena_prizes enable row level security;
revoke all on arena_events, arena_prizes from anon, authenticated;

create or replace function hc_arena_draw(p_week integer, p_seed text) returns json
language plpgsql security definer set search_path = public as $$
declare
  ev arena_events%rowtype;
  top text;
begin
  select * into ev from arena_events where week = p_week;
  if not found then raise exception 'no prize event for arena %', p_week; end if;
  if ev.drawn_at is not null then raise exception 'arena % was already drawn', p_week; end if;
  if coalesce(p_seed, '') = '' then raise exception 'give a seed'; end if;
  if ev.top_prize > 0 then
    select a.who into top from arena_scores a
      where a.week = p_week and a.uid is not null and a.games >= 1
      order by a.pts desc, a.games asc, a.last_at asc limit 1;
    if top is not null then
      insert into arena_prizes (week, who, name, kind, amount)
      select p_week, a.who, coalesce(nullif(p.name, ''), 'Player'), 'winner', ev.top_prize
      from arena_scores a left join profiles p on p.id = a.uid where a.week = p_week and a.who = top;
    end if;
  end if;
  insert into arena_prizes (week, who, name, kind, amount)
  select p_week, a.who, coalesce(nullif(p.name, ''), 'Player'), 'draw', ev.draw_amount
  from arena_scores a left join profiles p on p.id = a.uid
  where a.week = p_week and a.uid is not null and a.games >= ev.min_games and a.who is distinct from top
  order by md5(a.who || p_seed) limit ev.draw_prizes;
  update arena_events set seed = p_seed, drawn_at = now() where week = p_week;
  return (select coalesce(json_agg(json_build_object('name', name, 'kind', kind, 'amount', amount)), '[]'::json) from arena_prizes where week = p_week);
end $$;
revoke all on function hc_arena_draw(integer, text) from public, anon, authenticated;

-- what the arena sheet needs to know about a prize arena: the terms, how many
-- have qualified, and the names once drawn. Null when that week has no event.
create or replace function hc_arena_event(p_week integer) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'week', e.week, 'title', e.title, 'min_games', e.min_games,
    'top_prize', e.top_prize, 'draw_prizes', e.draw_prizes, 'draw_amount', e.draw_amount,
    'drawn', e.drawn_at is not null,
    'eligible', (select count(*) from arena_scores a where a.week = e.week and a.uid is not null and a.games >= e.min_games),
    'prizes', (select coalesce(json_agg(json_build_object('name', z.name, 'kind', z.kind, 'amount', z.amount) order by z.kind desc, z.name), '[]'::json)
               from arena_prizes z where z.week = e.week))
  from arena_events e where e.week = p_week;
$$;
revoke all on function hc_arena_event(integer) from public, anon, authenticated;

-- standings: the open arena, or the last one played when none is open.
-- Same as before, plus `event` (the week shown) and `next_event` (the one coming).
create or replace function hc_arena_board(p_who text default null) returns json
language plpgsql stable security definer set search_path = public as $$
declare
  c  json := hc_arena_clock();
  w  integer := case when (c->>'live')::boolean then (c->>'week')::integer else (c->>'week')::integer - 1 end;
  me text := coalesce(auth.uid()::text, p_who);
begin
  return json_build_object(
    'live', (c->>'live')::boolean, 'next_week', (c->>'week')::integer, 'starts', c->'starts', 'ends', c->'ends',
    'week', w,
    'players', (select count(*) from arena_scores where week = w),
    'registered', (select count(distinct coalesce(uid::text, who)) from arena_reminders),
    'reg', (select json_build_object('push', r.endpoint is not null) from arena_reminders r where r.who = p_who),
    'rows', (select coalesce(json_agg(x), '[]'::json) from (
        select coalesce(nullif(p.name, ''), 'Guest') as name, a.pts, a.games, a.wins, (a.who = me) as you
        from arena_scores a left join profiles p on p.id = a.uid
        where a.week = w order by a.pts desc, a.games asc, a.last_at asc limit 10) x),
    'you', (select json_build_object('pts', y.pts, 'games', y.games, 'wins', y.wins,
              'rank', (select count(*) + 1 from arena_scores o where o.week = w and (o.pts > y.pts or (o.pts = y.pts and o.games < y.games))))
            from arena_scores y where y.week = w and y.who = me),
    'event', hc_arena_event(w),
    'next_event', case when (c->>'live')::boolean then null else hc_arena_event((c->>'week')::integer) end
  );
end $$;
revoke all on function hc_arena_board(text) from public;
grant execute on function hc_arena_board(text) to anon, authenticated;
