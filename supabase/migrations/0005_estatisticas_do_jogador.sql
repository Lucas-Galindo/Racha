-- Estatísticas de um jogador somando todos os jogos. Só leitura: não muda nada do que existe.

begin;

do $$
begin
  if to_regprocedure('public.start_match(uuid, boolean)') is null then
    raise exception 'Rode primeiro o arquivo 0004_comecar_e_finalizar.sql e depois este.';
  end if;
end $$;

-- Cada um vê os próprios jogos. Dos outros, só os jogos que também pode abrir.
-- O nível vai apenas para quem organizou a partida.
create function public.player_stats(p_player uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid(); seen uuid[]; org uuid; games jsonb;
begin
  seen := array(
    select m.id from app.matches m join app.entries e on e.match_id = m.id and e.player_id = p_player
    where p_player = u or app.is_boss(m, u)
      or exists (select 1 from app.match_access a where a.match_id = m.id and a.user_id = u)
      or exists (select 1 from app.entries x where x.match_id = m.id and x.player_id = u));
  if p_player <> u and cardinality(seen) = 0 then
    raise exception 'Vocês ainda não estiveram na mesma partida.' using errcode = '42501';
  end if;
  select m.creator_id into org from app.matches m
  where m.id = any (seen) and app.is_boss(m, u) order by m.starts_at desc limit 1;

  select coalesce(jsonb_agg(to_jsonb(g) order by g.starts_at desc), '[]'::jsonb) into games from (
    select m.id, m.place, m.field_number, m.starts_at, r.wins, r.draws, r.losses,
      s.goals, s.assists, s.dribbles, s.passes, s.intercepts, s.steals
    from app.matches m
    join app.entries e on e.match_id = m.id and e.player_id = p_player
    left join app.sheet s on s.entry_id = e.id
    cross join lateral (
      select count(*) filter (where x.own > x.other)::int as wins,
        count(*) filter (where x.own = x.other)::int as draws,
        count(*) filter (where x.own < x.other)::int as losses
      from (
        select case when d.teams -> o.a::int ? e.id::text then o.score_a else o.score_b end as own,
          case when d.teams -> o.a::int ? e.id::text then o.score_b else o.score_a end as other
        from app.rounds o join app.draws d on d.id = o.draw_id
        where o.match_id = m.id and o.ended_at is not null
          and (d.teams -> o.a::int ? e.id::text or d.teams -> o.b::int ? e.id::text)) x) r
    where m.id = any (seen) and app.is_over(m)
      and (r.wins + r.draws + r.losses > 0 or s.entry_id is not null)
    order by m.starts_at desc limit 200) g;

  return (
    select jsonb_build_object('id', p.id, 'name', p.full_name, 'username', p.username, 'position', p.position,
      'photo_version', p.photo_version, 'games', games,
      'level', case when org is not null then app.level(org, p_player, now()) end,
      -- O nível antes do jogo mais antigo da lista, para mostrar quanto andou.
      'level_before', case when org is not null and jsonb_array_length(games) > 0
        then app.level(org, p_player, (games -> -1 ->> 'starts_at')::timestamptz) end)
    from app.profiles p where p.id = p_player);
end $$;
revoke execute on function public.player_stats(uuid) from public, anon;
grant execute on function public.player_stats(uuid) to authenticated;

commit;

-- Avisa a API do Supabase que há funções novas.
notify pgrst, 'reload schema';
