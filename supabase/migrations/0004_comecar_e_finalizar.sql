-- O jogo passa a começar quando um anfitrião toca em "Começar partida", e não pelo
-- horário marcado. "Finalizar partida" libera as notas e o comprovante.
-- Nada do que já existe se perde.

begin;

do $$
begin
  if to_regclass('app.rounds') is null then
    raise exception 'Rode primeiro o arquivo 0003_jogo_ao_vivo.sql e depois este.';
  end if;
end $$;

alter table app.matches add column started_at timestamptz;

-- Partidas que já rolaram, ou que já têm rodada ou número lançado, contam como começadas.
update app.matches m set started_at = least(m.starts_at, now())
where m.cancelled_at is null and (
  m.finished_at is not null
  or m.starts_at + make_interval(mins => m.duration_min) <= now()
  or exists (select 1 from app.rounds r where r.match_id = m.id)
  or exists (select 1 from app.sheet s where s.match_id = m.id));

-- Se ninguém finalizar, a partida fecha sozinha 3 horas depois do tempo previsto,
-- para as notas e o nível não ficarem presos. Sem começar, ela nunca termina.
create or replace function app.ends_at(m app.matches) returns timestamptz
language sql stable set search_path = '' as $$
  select coalesce(m.finished_at,
    greatest(m.started_at, m.starts_at) + make_interval(mins => m.duration_min, hours => 3))
  where m.started_at is not null;
$$;

create or replace function app.is_over(m app.matches) returns boolean
language sql stable set search_path = '' as $$
  select m.cancelled_at is null and coalesce(app.ends_at(m) <= now(), false);
$$;

create or replace function app.require_open(m app.matches) returns void
language plpgsql stable set search_path = '' as $$
begin
  if m.started_at is null then
    raise exception 'Toque em Começar partida antes.' using errcode = '22023';
  end if;
end $$;

-- p_start falso desfaz um toque por engano, enquanto não houver rodada.
create function public.start_match(p_match uuid, p_start boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare m app.matches; d app.draws;
begin
  perform app.require_creator(p_match);
  select * into m from app.matches where id = p_match;
  if m.finished_at is not null or app.pin_expires(m.starts_at) <= now() then
    raise exception 'Essa partida já terminou.' using errcode = '22023';
  end if;
  if not p_start then
    if exists (select 1 from app.rounds where match_id = p_match) then
      raise exception 'A partida já tem rodada. Apague as rodadas antes de desfazer o início.' using errcode = '22023';
    end if;
    update app.matches set started_at = null where id = p_match;
    return;
  end if;
  select * into d from app.draws where match_id = p_match order by seq desc limit 1;
  if d.id is null or app.draw_ids(d.teams, d.keepers) is distinct from array(select i from app.playing_ids(p_match) i order by 1) then
    raise exception 'Sorteie os times antes de começar.' using errcode = '22023';
  end if;
  update app.matches set started_at = coalesce(started_at, now()) where id = p_match;
end $$;
revoke execute on function public.start_match(uuid, boolean) from public, anon;
grant execute on function public.start_match(uuid, boolean) to authenticated;

-- Só muda a condição: agora vale o início de verdade.
create or replace function public.save_stats(p_match uuid, p_entry uuid, p_stats jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := app.uid();
  m app.matches;
  e app.entries;
  own boolean;
  src text;
  j jsonb;
begin
  perform app.require_access(p_match);
  select * into m from app.matches where id = p_match;
  perform app.require_active(m);
  select * into e from app.entries where id = p_entry and match_id = p_match;
  own := e.player_id is not distinct from u;
  if e.id is null or not (own or app.is_boss(m, u)) then
    raise exception 'Você só pode preencher os seus números.' using errcode = '42501';
  end if;
  if not exists (select 1 from app.playing_ids(p_match) x where x = p_entry) then
    raise exception 'Só quem jogou tem números nesta partida.' using errcode = '22023';
  end if;
  if m.started_at is null then
    raise exception 'Os números abrem quando a partida começar.' using errcode = '22023';
  end if;
  if not app.is_over(m) and p_stats ?| array['dribbles', 'passes', 'intercepts', 'steals'] then
    raise exception 'As notas abrem no fim do jogo.' using errcode = '22023';
  end if;
  if not app.is_boss(m, u) and app.pin_expires(m.starts_at) <= now() then
    raise exception 'O prazo para preencher terminou. Fale com quem organizou.' using errcode = '22023';
  end if;
  src := case when own then 'self' else 'boss' end;
  j := coalesce((select to_jsonb(s) from app.stats s where s.entry_id = p_entry and s.source = src), '{}'::jsonb) || p_stats;
  insert into app.stats as s (entry_id, source, goals, assists, dribbles, passes, intercepts, steals)
  values (p_entry, src, (j ->> 'goals')::smallint, (j ->> 'assists')::smallint, (j ->> 'dribbles')::smallint,
    (j ->> 'passes')::smallint, (j ->> 'intercepts')::smallint, (j ->> 'steals')::smallint)
  on conflict (entry_id, source) do update set goals = excluded.goals, assists = excluded.assists,
    dribbles = excluded.dribbles, passes = excluded.passes, intercepts = excluded.intercepts,
    steals = excluded.steals, updated_at = now();
end $$;

create or replace function public.leave_match(p_match uuid, p_late boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); m app.matches; s app.suspensions; nxt uuid;
begin
  perform app.require_access(p_match);
  select * into m from app.matches where id = p_match for update;
  perform app.require_active(m);
  if m.starts_at <= now() or m.started_at is not null then
    raise exception 'O jogo já começou. Fale com quem organizou a partida.' using errcode = '22023';
  end if;
  if m.creator_id <> u and m.starts_at < now() + interval '2 hours' and exists (
    select 1 from app.playing_ids(p_match) x join app.entries e on e.id = x where e.player_id = u) then
    if not p_late then
      raise exception 'Faltam menos de 2 horas para o jogo. Sair agora dá 1 jogo de gancho.' using errcode = '22023';
    end if;
    insert into app.suspensions (organizer_id, player_id, match_id) values (m.creator_id, u, p_match)
    on conflict (match_id, player_id) do update set forgiven_at = null, created_at = now()
    returning * into s;
    -- Se já estava na lista do próximo jogo, perde o lugar.
    nxt := app.next_match(s);
    if nxt is not null then
      delete from app.entries where match_id = nxt and player_id = u;
      if found then -- continua vendo a partida, para entender por que saiu
        insert into app.match_access (match_id, user_id) values (nxt, u) on conflict do nothing;
      end if;
      perform app.refresh_three(nxt);
    end if;
  end if;
  delete from app.entries where match_id = p_match and player_id = u;
  insert into app.match_access (match_id, user_id) values (p_match, u) on conflict do nothing;
  perform app.refresh_three(p_match);
end $$;

create or replace function public.my_matches() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(x) order by x.starts_at), '[]'::jsonb) from (
      select m.id, m.place, m.field_number, m.starts_at, m.duration_min,
             app.is_boss(m, u) as is_creator,
             n.total as confirmed,
             app.playing_count(n.total, m.three_teams) as playing,
             exists (select 1 from app.entries e where e.match_id = m.id and e.player_id = u) as joined,
             m.cancelled_at is not null as cancelled, m.finished_at is not null as finished, m.started_at is not null as started
      from app.matches m
      cross join lateral (select count(*)::int as total from app.entries e where e.match_id = m.id) n
      where (app.is_boss(m, u)
         or exists (select 1 from app.match_access a where a.match_id = m.id and a.user_id = u)
         or exists (select 1 from app.entries e where e.match_id = m.id and e.player_id = u))
      order by m.starts_at desc
      limit 100
    ) x);
end $$;

create or replace function public.live(p_match uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_access(p_match);
  return (select jsonb_build_object('now', now(), 'rounds', app.rounds_json(p_match),
    'started_at', started_at, 'finished_at', finished_at) from app.matches where id = p_match);
end $$;

-- A leitura da partida é a mesma de antes, com o início junto.
alter function public.get_match(uuid) rename to match_data;
alter function public.match_data(uuid) set schema app;
revoke execute on function app.match_data(uuid) from public, anon, authenticated;

create function public.get_match(p_match uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select app.match_data(p_match)
    || jsonb_build_object('started_at', (select started_at from app.matches where id = p_match));
$$;
revoke execute on function public.get_match(uuid) from public, anon;
grant execute on function public.get_match(uuid) to authenticated;

commit;

-- Avisa a API do Supabase que há funções novas.
notify pgrst, 'reload schema';
