-- Rodadas ao vivo, números de cada jogador, nível que acompanha os resultados,
-- gancho para quem desiste em cima da hora, segundo anfitrião e cancelamento. Nada do que já existe se perde.

begin;

-- ───────────────────────── Tabelas ─────────────────────────

alter table app.matches
  add column finished_at timestamptz,
  add column cancelled_at timestamptz,
  add column goal_limit smallint not null default 3 check (goal_limit between 1 and 10),
  add column round_min smallint not null default 7 check (round_min between 1 and 60),
  -- Regras escritas pelo anfitrião. Vazio quer dizer as regras padrão do app.
  add column rules text check (char_length(rules) <= 3000),
  -- Ajuda quem criou: faz tudo, menos escolher ou tirar anfitrião.
  add column co_id uuid references app.profiles (id) on delete set null;
create index on app.matches (co_id);

create table app.rounds (
  id            uuid primary key default gen_random_uuid(),
  match_id      uuid not null references app.matches (id) on delete cascade,
  -- Os times daquela rodada. Um sorteio já usado não muda mais: troca vira sorteio novo.
  draw_id       uuid not null references app.draws (id) on delete cascade,
  a             smallint not null check (a between 0 and 2),
  b             smallint not null check (b between 0 and 2),
  score_a       smallint not null default 0 check (score_a between 0 and 50),
  score_b       smallint not null default 0 check (score_b between 0 and 50),
  keepers       jsonb not null default '[]'::jsonb,
  elapsed_ms    int not null default 0 check (elapsed_ms >= 0),
  running_since timestamptz,
  ended_at      timestamptz,
  seq           bigint generated always as identity,
  check (a <> b)
);
create index on app.rounds (match_id, seq);
create index on app.rounds (draw_id);
create unique index one_open_round on app.rounds (match_id) where ended_at is null;

-- "self" é o que o jogador disse. "boss" é a correção de quem organiza, e ela vale mais.
create table app.stats (
  entry_id   uuid not null references app.entries (id) on delete cascade,
  source     text not null check (source in ('self', 'boss')),
  goals      smallint check (goals between 0 and 50),
  assists    smallint check (assists between 0 and 50),
  dribbles   smallint check (dribbles between 1 and 10),
  passes     smallint check (passes between 1 and 10),
  intercepts smallint check (intercepts between 1 and 10),
  steals     smallint check (steals between 1 and 10),
  updated_at timestamptz not null default now(),
  primary key (entry_id, source)
);

create table app.suspensions (
  id           uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references app.profiles (id) on delete cascade,
  player_id    uuid not null references app.profiles (id) on delete cascade,
  match_id     uuid not null references app.matches (id) on delete cascade, -- de qual jogo a pessoa saiu
  forgiven_at  timestamptz,
  created_at   timestamptz not null default now(),
  unique (match_id, player_id)
);
create index on app.suspensions (organizer_id, player_id);

alter table app.rounds      enable row level security;
alter table app.stats       enable row level security;
alter table app.suspensions enable row level security;

create view app.sheet with (security_invoker = true) as
  select e.id as entry_id,
    coalesce(b.goals, s.goals) as goals, coalesce(b.assists, s.assists) as assists,
    coalesce(b.dribbles, s.dribbles) as dribbles, coalesce(b.passes, s.passes) as passes,
    coalesce(b.intercepts, s.intercepts) as intercepts, coalesce(b.steals, s.steals) as steals,
    e.match_id
  from app.entries e
  left join app.stats s on s.entry_id = e.id and s.source = 'self'
  left join app.stats b on b.entry_id = e.id and b.source = 'boss'
  where s.entry_id is not null or b.entry_id is not null;

-- ───────────────────────── Funções internas ─────────────────────────

create function app.ends_at(m app.matches) returns timestamptz
language sql stable set search_path = '' as $$
  select coalesce(m.finished_at, m.starts_at + make_interval(mins => m.duration_min));
$$;

create function app.is_over(m app.matches) returns boolean
language sql stable set search_path = '' as $$
  select m.cancelled_at is null and app.ends_at(m) <= now();
$$;

create function app.is_boss(m app.matches, u uuid) returns boolean
language sql immutable set search_path = '' as $$
  select m.creator_id = u or m.co_id is not distinct from u;
$$;

create function app.require_active(m app.matches) returns void
language plpgsql stable set search_path = '' as $$
begin
  if m.cancelled_at is not null then
    raise exception 'Esta partida foi cancelada.' using errcode = '22023';
  end if;
end $$;

-- Toda ação de quem organiza passa por aqui: vale para os dois anfitriões e trava se cancelada.
create or replace function app.require_creator(m uuid) returns void
language plpgsql set search_path = '' as $$
declare x app.matches; u uuid := app.uid();
begin
  -- "for update" enfileira mudanças simultâneas na mesma partida.
  select * into x from app.matches where id = m for update;
  if x.id is null or not app.is_boss(x, u) then
    raise exception 'Só quem organiza a partida pode fazer isso.' using errcode = '42501';
  end if;
  perform app.require_active(x);
end $$;

create or replace function app.require_access(m uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from app.matches x where x.id = m and app.is_boss(x, app.uid()))
     and not exists (select 1 from app.match_access where match_id = m and user_id = app.uid())
     and not exists (select 1 from app.entries where match_id = m and player_id = app.uid()) then
    raise exception 'Digite o PIN para entrar nesta partida.' using errcode = '42501';
  end if;
end $$;

-- As rodadas e os números abrem 1 hora antes do horário marcado.
create function app.require_open(m app.matches) returns void
language plpgsql stable set search_path = '' as $$
begin
  if m.starts_at > now() + interval '1 hour' then
    raise exception 'As rodadas abrem 1 hora antes do jogo.' using errcode = '22023';
  end if;
end $$;

/*
  O nível de um jogador para um organizador.

  Começa na última nota que o organizador deu ou, sem ela, nas estrelas do cadastro.
  Cada jogo terminado depois disso empurra o nível no máximo 0,4 estrela:
    60% vem das rodadas ganhas e perdidas,
    25% das notas de drible, passe e defesa,
    15% dos gols e assistências, que só somam.
*/
create function app.level(p_org uuid, p_player uuid, p_before timestamptz) returns numeric
language plpgsql stable set search_path = '' as $$
declare
  v numeric;
  since timestamptz;
  g record;
begin
  select r.stars, r.updated_at into v, since from app.ratings r
  where r.organizer_id = p_org and r.player_id = p_player;
  if v is null then
    select p.stars, '-infinity'::timestamptz into v, since from app.profiles p where p.id = p_player;
  end if;
  for g in
    select r.played, r.balance, coalesce(s.goals, 0) as goals, coalesce(s.assists, 0) as assists,
      (select avg(x) from unnest(array[s.dribbles, s.passes, s.intercepts, s.steals]) x) as grade
    from app.entries e
    join app.matches m on m.id = e.match_id
    left join app.sheet s on s.entry_id = e.id
    cross join lateral (
      select count(*)::numeric as played,
        coalesce(sum(sign(o.score_a - o.score_b) * case when d.teams -> o.a::int ? e.id::text then 1 else -1 end), 0) as balance
      from app.rounds o join app.draws d on d.id = o.draw_id
      where o.match_id = m.id and o.ended_at is not null
        and (d.teams -> o.a::int ? e.id::text or d.teams -> o.b::int ? e.id::text)) r
    where e.player_id = p_player and app.ends_at(m) > since and m.starts_at < p_before and app.is_over(m)
      and (r.played > 0 or s.entry_id is not null)
    order by m.starts_at
  loop
    v := least(5, greatest(1, v + 0.4 * (
      0.60 * case when g.played > 0 then g.balance / g.played else 0 end
      + 0.25 * coalesce((g.grade - 5.5) / 4.5, 0)
      + 0.15 * least(1, (g.goals + g.assists * 0.5) / greatest(g.played, 1)))));
  end loop;
  return round(v, 2);
end $$;

-- O gancho vale para o jogo seguinte do mesmo organizador.
create function app.next_match(s app.suspensions) returns uuid
language sql stable set search_path = '' as $$
  select n.id from app.matches n join app.matches o on o.id = s.match_id
  where n.creator_id = s.organizer_id and n.starts_at > o.starts_at
    and n.cancelled_at is null and o.cancelled_at is null -- jogo cancelado não dá nem cumpre gancho
  order by n.starts_at, n.id limit 1;
$$;

create function app.is_suspended(m uuid, player uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from app.suspensions s join app.matches x on x.id = m and x.creator_id = s.organizer_id
    where s.player_id = player and s.forgiven_at is null and app.next_match(s) = m);
$$;

create function app.rounds_json(m uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'draw_id', r.draw_id, 'a', r.a, 'b', r.b, 'score_a', r.score_a, 'score_b', r.score_b,
    'keepers', r.keepers, 'elapsed_ms', r.elapsed_ms, 'running_since', r.running_since,
    'ended', r.ended_at is not null) order by r.seq), '[]'::jsonb)
  from app.rounds r where r.match_id = m;
$$;

create function app.ran(r app.rounds) returns int
language sql stable set search_path = '' as $$
  select r.elapsed_ms + coalesce(least(86400000, extract(epoch from now() - r.running_since) * 1000)::int, 0);
$$;

create function app.end_round(m uuid) returns void
language sql set search_path = '' as $$
  update app.rounds r set elapsed_ms = app.ran(r), running_since = null, ended_at = now()
  where r.match_id = m and r.ended_at is null;
$$;

-- ───────────────────────── Rodadas ─────────────────────────

create function public.start_round(p_match uuid, p_a int, p_b int, p_keepers uuid[], p_turns uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare m app.matches; d app.draws; x uuid;
begin
  perform app.require_creator(p_match);
  select * into m from app.matches where id = p_match;
  perform app.require_open(m);
  if m.finished_at is not null or app.pin_expires(m.starts_at) <= now() then
    raise exception 'Esse jogo já foi encerrado.' using errcode = '22023';
  end if;
  if exists (select 1 from app.rounds where match_id = p_match and ended_at is null) then
    raise exception 'Encerre a rodada atual antes de começar outra.' using errcode = '22023';
  end if;
  if (select count(*) from app.rounds where match_id = p_match) >= 100 then
    raise exception 'O jogo chegou ao limite de 100 rodadas.' using errcode = '22023';
  end if;
  select * into d from app.draws where match_id = p_match order by seq desc limit 1;
  if d.id is null or app.draw_ids(d.teams, d.keepers) is distinct from array(select i from app.playing_ids(p_match) i order by 1) then
    raise exception 'Sorteie os times antes de começar.' using errcode = '22023';
  end if;
  if greatest(p_a, p_b) >= jsonb_array_length(d.teams)
     or not (coalesce(p_keepers, '{}') || coalesce(p_turns, '{}') <@ app.draw_ids(d.teams, d.keepers)) then
    raise exception 'Os times mudaram. Tente de novo.' using errcode = '22023';
  end if;
  foreach x in array coalesce(p_turns, '{}') loop
    update app.draws set goal_turns = jsonb_set(goal_turns, array[x::text],
      to_jsonb(coalesce((goal_turns ->> x::text)::int, 0) + 1)) where id = d.id;
  end loop;
  insert into app.rounds (match_id, draw_id, a, b, keepers, running_since)
  values (p_match, d.id, p_a, p_b, to_jsonb(coalesce(p_keepers, '{}')), now());
end $$;

-- Soma (ou tira) gols. No limite de gols da partida, a rodada em andamento acaba sozinha.
create function public.add_goal(p_match uuid, p_round uuid, p_a int, p_b int) returns void
language plpgsql security definer set search_path = '' as $$
declare r app.rounds;
begin
  perform app.require_creator(p_match);
  update app.rounds set score_a = greatest(0, score_a + p_a), score_b = greatest(0, score_b + p_b)
  where id = p_round and match_id = p_match returning * into r;
  if r.id is null then
    raise exception 'Essa rodada não existe mais.' using errcode = '22023';
  end if;
  if r.ended_at is null and p_a + p_b > 0 and greatest(r.score_a, r.score_b) >= (select goal_limit from app.matches where id = p_match) then
    perform app.end_round(p_match);
  end if;
end $$;

create function public.round_clock(p_match uuid, p_action text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_creator(p_match);
  if p_action = 'pause' then
    update app.rounds r set elapsed_ms = app.ran(r), running_since = null
    where r.match_id = p_match and r.ended_at is null;
  elsif p_action = 'resume' then
    update app.rounds set running_since = now()
    where match_id = p_match and ended_at is null and running_since is null;
  elsif p_action = 'end' then
    perform app.end_round(p_match);
  elsif p_action = 'reopen' then
    if exists (select 1 from app.matches where id = p_match and finished_at is not null) then
      raise exception 'Esse jogo já foi encerrado.' using errcode = '22023';
    end if;
    if not exists (select 1 from app.rounds where match_id = p_match and ended_at is null) then
      update app.rounds set ended_at = null, running_since = now()
      where id = (select id from app.rounds where match_id = p_match order by seq desc limit 1);
    end if;
  else
    raise exception 'Ação desconhecida.' using errcode = '22023';
  end if;
end $$;

-- Para lançar depois uma rodada que ninguém marcou na hora.
create function public.add_round(p_match uuid, p_a int, p_b int, p_score_a int, p_score_b int) returns void
language plpgsql security definer set search_path = '' as $$
declare m app.matches; d app.draws;
begin
  perform app.require_creator(p_match);
  select * into m from app.matches where id = p_match;
  perform app.require_open(m);
  if (select count(*) from app.rounds where match_id = p_match) >= 100 then
    raise exception 'O jogo chegou ao limite de 100 rodadas.' using errcode = '22023';
  end if;
  select * into d from app.draws where match_id = p_match order by seq desc limit 1;
  if d.id is null or greatest(p_a, p_b) >= jsonb_array_length(d.teams) then
    raise exception 'Sorteie os times antes de lançar o placar.' using errcode = '22023';
  end if;
  insert into app.rounds (match_id, draw_id, a, b, score_a, score_b, ended_at)
  values (p_match, d.id, p_a, p_b, p_score_a, p_score_b, now());
end $$;

create function public.delete_round(p_match uuid, p_round uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_creator(p_match);
  delete from app.rounds where match_id = p_match and id = p_round;
end $$;

create function public.finish_match(p_match uuid, p_done boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare m app.matches;
begin
  perform app.require_creator(p_match);
  select * into m from app.matches where id = p_match;
  perform app.require_open(m);
  if p_done then perform app.end_round(p_match); end if;
  update app.matches set finished_at = case when p_done then now() end where id = p_match;
end $$;

-- Resposta pequena, para o placar ao vivo atualizar a cada poucos segundos.
create function public.live(p_match uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_access(p_match);
  return jsonb_build_object('now', now(), 'rounds', app.rounds_json(p_match),
    'finished_at', (select finished_at from app.matches where id = p_match));
end $$;

-- ───────────────────────── Números de cada jogador ─────────────────────────

create function public.save_stats(p_match uuid, p_entry uuid, p_stats jsonb) returns void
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
  if m.starts_at > now() and not exists (select 1 from app.rounds where match_id = p_match) then
    raise exception 'Os números abrem quando o jogo começar.' using errcode = '22023';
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

-- ───────────────────────── Nível ─────────────────────────

-- Antes a nota era copiada para cada partida nova e parava no tempo. Agora ela é o
-- ponto de partida, e "level" fica só para o ajuste feito naquela partida.
drop trigger racha_suggest_level on app.entries;
drop function app.suggest_level();

-- p_stars vazio desfaz o ajuste e volta para o nível calculado.
create or replace function public.set_level(p_match uuid, p_entry uuid, p_stars int) returns void
language plpgsql security definer set search_path = '' as $$
declare who uuid; org uuid;
begin
  perform app.require_creator(p_match);
  -- Os dois anfitriões mexem na mesma nota, a de quem criou a partida.
  select creator_id into org from app.matches where id = p_match;
  update app.entries set level = p_stars where id = p_entry and match_id = p_match
  returning player_id into who;
  if not found then
    raise exception 'Esse jogador não está mais na lista.' using errcode = '22023';
  end if;
  if who is null then return; end if; -- convidado não tem cadastro para lembrar
  if p_stars is null then
    delete from app.ratings where organizer_id = org and player_id = who;
  else
    insert into app.ratings (organizer_id, player_id, stars) values (org, who, p_stars)
    on conflict (organizer_id, player_id) do update set stars = excluded.stars, updated_at = now();
  end if;
end $$;

-- ───────────────────────── Presença e gancho ─────────────────────────

create or replace function public.join_match(p_match uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); m app.matches;
begin
  perform app.require_access(p_match);
  select * into m from app.matches where id = p_match for update;
  perform app.require_active(m);
  if m.finished_at is not null or app.pin_expires(m.starts_at) <= now() then
    raise exception 'Essa partida já terminou.' using errcode = '22023';
  end if;
  if app.is_suspended(p_match, u) then
    raise exception 'Você está de gancho nesta partida. Fale com quem organiza.' using errcode = '22023';
  end if;
  if (select count(*) from app.entries where match_id = p_match) >= 60 then
    raise exception 'A lista desta partida está cheia.' using errcode = '22023';
  end if;
  insert into app.entries (match_id, player_id) values (p_match, u) on conflict do nothing;
  perform app.refresh_three(p_match);
end $$;

drop function public.leave_match(uuid);
-- p_late confirma que a pessoa viu o aviso do gancho antes de sair.
create function public.leave_match(p_match uuid, p_late boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); m app.matches; s app.suspensions; nxt uuid;
begin
  perform app.require_access(p_match);
  select * into m from app.matches where id = p_match for update;
  perform app.require_active(m);
  if m.starts_at <= now() or exists (select 1 from app.rounds where match_id = p_match) then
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

create function public.forgive(p_suspension uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update app.suspensions s set forgiven_at = now()
  where s.id = p_suspension and s.player_id <> app.uid() and (s.organizer_id = app.uid()
    or exists (select 1 from app.matches m where m.co_id = app.uid() and m.id in (s.match_id, app.next_match(s))));
  if not found then
    raise exception 'Só quem organiza pode perdoar o gancho.' using errcode = '42501';
  end if;
end $$;

create or replace function public.add_entries(p_match uuid, p_people jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare x jsonb;
begin
  perform app.require_creator(p_match);
  if jsonb_array_length(p_people) + (select count(*) from app.entries where match_id = p_match) > 60 then
    raise exception 'A lista aceita no máximo 60 nomes.' using errcode = '22023';
  end if;
  for x in select value from jsonb_array_elements(p_people) with ordinality order by ordinality loop
    if x ->> 'player_id' is not null then
      if app.is_suspended(p_match, (x ->> 'player_id')::uuid) then
        raise exception '% está de gancho nesta partida. Perdoe o gancho para incluir.',
          (select full_name from app.profiles where id = (x ->> 'player_id')::uuid) using errcode = '22023';
      end if;
      insert into app.entries (match_id, player_id) values (p_match, (x ->> 'player_id')::uuid)
      on conflict do nothing;
    else
      insert into app.entries (match_id, guest_name, guest_stars, guest_position)
      values (p_match, btrim(x ->> 'name'), (x ->> 'stars')::smallint, x ->> 'position');
    end if;
  end loop;
  perform app.refresh_three(p_match);
end $$;

create or replace function public.remove_entry(p_match uuid, p_entry uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_creator(p_match);
  if exists (select 1 from app.rounds r join app.draws d on d.id = r.draw_id
             where r.match_id = p_match and p_entry = any (app.draw_ids(d.teams, d.keepers))) then
    raise exception 'Esse jogador está nos times de uma rodada já jogada e não pode sair da lista.' using errcode = '22023';
  end if;
  delete from app.entries where match_id = p_match and id = p_entry;
  perform app.refresh_three(p_match);
end $$;

create or replace function public.swap_players(p_match uuid, p_a uuid, p_b uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare d app.draws; a text := p_a::text; b text := p_b::text;
begin
  perform app.require_creator(p_match);
  select * into d from app.draws where match_id = p_match order by seq desc limit 1;
  if d.id is null or not (array[p_a, p_b] <@ app.draw_ids(d.teams, d.keepers)) then
    raise exception 'Esses jogadores não estão no sorteio atual.' using errcode = '22023';
  end if;
  if exists (select 1 from app.rounds where match_id = p_match and ended_at is null) then
    raise exception 'Espere a rodada acabar para trocar jogadores.' using errcode = '22023';
  end if;
  if exists (select 1 from app.rounds where draw_id = d.id) then
    insert into app.draws (match_id, teams, keepers, turn_order, goal_turns)
    values (p_match, d.teams, d.keepers, d.turn_order, d.goal_turns) returning * into d;
  end if;
  update app.draws set
    teams = replace(replace(replace(d.teams::text, a, '#'), b, a), '#', b)::jsonb,
    keepers = replace(replace(replace(d.keepers::text, a, '#'), b, a), '#', b)::jsonb
  where id = d.id;
end $$;

-- ───────────────────────── Anfitriões, regra e cancelamento ─────────────────────────

-- p_player vazio tira o segundo anfitrião.
create function public.set_co_host(p_match uuid, p_player uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_creator(p_match);
  if not exists (select 1 from app.matches where id = p_match and creator_id = app.uid()) then
    raise exception 'Só quem criou a partida escolhe o outro anfitrião.' using errcode = '42501';
  end if;
  if p_player is not null and (p_player = app.uid()
     or not exists (select 1 from app.entries where match_id = p_match and player_id = p_player)) then
    raise exception 'Escolha alguém cadastrado que esteja na lista.' using errcode = '22023';
  end if;
  update app.matches set co_id = p_player where id = p_match;
end $$;

create function public.set_rules(p_match uuid, p_goals int, p_minutes int, p_rules text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_creator(p_match);
  update app.matches set goal_limit = p_goals, round_min = p_minutes, rules = nullif(btrim(p_rules), '') where id = p_match;
end $$;

create function public.cancel_match(p_match uuid, p_cancel boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare m app.matches;
begin
  select * into m from app.matches where id = p_match for update;
  if m.id is null or not app.is_boss(m, app.uid()) then
    raise exception 'Só quem organiza a partida pode fazer isso.' using errcode = '42501';
  end if;
  if p_cancel and (app.is_over(m) or exists (select 1 from app.rounds where match_id = p_match)) then
    raise exception 'Esse jogo já aconteceu e não pode mais ser cancelado.' using errcode = '22023';
  end if;
  if not p_cancel and m.starts_at <= now() then
    raise exception 'O horário desse jogo já passou. Crie outra partida.' using errcode = '22023';
  end if;
  update app.matches set cancelled_at = case when p_cancel then now() end where id = p_match;
end $$;

create or replace function public.enter_pin(p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); m uuid;
begin
  if (select count(*) from app.attempts
      where kind = 'pin' and who = u::text and at > now() - interval '15 minutes') >= 10 then
    return jsonb_build_object('blocked', true);
  end if;
  select id into m from app.matches
  where pin = p_pin and cancelled_at is null and app.pin_expires(starts_at) > now();
  if m is null then
    insert into app.attempts (kind, who) values ('pin', u::text);
  else
    insert into app.match_access (match_id, user_id) values (m, u) on conflict do nothing;
  end if;
  return jsonb_build_object('blocked', false, 'match_id', m);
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
             m.cancelled_at is not null as cancelled, m.finished_at is not null as finished
      from app.matches m
      cross join lateral (select count(*)::int as total from app.entries e where e.match_id = m.id) n
      where (app.is_boss(m, u)
         or exists (select 1 from app.match_access a where a.match_id = m.id and a.user_id = u)
         or exists (select 1 from app.entries e where e.match_id = m.id and e.player_id = u))
      order by m.starts_at desc
      limit 100
    ) x);
end $$;

-- ───────────────────────── Leitura da partida ─────────────────────────

create or replace function public.get_match(p_match uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  u uuid := app.uid();
  m app.matches;
  boss boolean;
  playing uuid[];
  d app.draws;
begin
  perform app.require_access(p_match);
  select * into m from app.matches where id = p_match;
  boss := app.is_boss(m, u);
  playing := array(select app.playing_ids(p_match));
  select * into d from app.draws where match_id = p_match order by seq desc limit 1;
  return jsonb_build_object(
    'id', m.id, 'place', m.place, 'field_number', m.field_number, 'starts_at', m.starts_at,
    'duration_min', m.duration_min, 'three_teams', m.three_teams, 'is_creator', boss,
    'is_owner', m.creator_id = u, 'goal_limit', m.goal_limit, 'round_min', m.round_min, 'rules', m.rules, 'cancelled', m.cancelled_at is not null,
    'co_id', m.co_id, 'co_name', (select full_name from app.profiles where id = m.co_id),
    'creator_name', (select full_name from app.profiles where id = m.creator_id),
    'pin_expires_at', app.pin_expires(m.starts_at),
    'pin', case when boss then m.pin end,
    'total_cents', case when boss then m.total_cents end,
    'pix_key', case when boss then m.pix_key end,
    'my_entry', (select id from app.entries where match_id = m.id and player_id = u),
    'entries', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'player_id', e.player_id, 'guest', e.player_id is null,
        'name', coalesce(p.full_name, e.guest_name), 'username', p.username,
        -- Só quem organiza recebe o nível. Para os outros ele nem sai do banco.
        'stars', case when boss then round(coalesce(e.level, l.auto)) end,
        'level', case when boss then coalesce(e.level, l.auto) end,
        'auto', case when boss then l.auto end,
        'manual', case when boss then e.level is not null end,
        'self_stars', case when boss then p.stars end,
        'position', coalesce(p.position, e.guest_position),
        'photo_version', coalesce(p.photo_version, 0), 'playing', e.id = any (playing),
        'phone', case when boss then c.phone end) order by e.seq), '[]'::jsonb)
      from app.entries e
      left join app.profiles p on p.id = e.player_id
      left join app.contacts c on c.player_id = e.player_id
      left join lateral (select case when not boss then null when e.player_id is null then e.guest_stars::numeric
        else app.level(m.creator_id, e.player_id, m.starts_at) end as auto) l on true
      where e.match_id = m.id),
    'draw', case when d.id is not null then jsonb_build_object(
      'id', d.id, 'teams', d.teams, 'keepers', d.keepers, 'turn_order', d.turn_order,
      'goal_turns', d.goal_turns,
      -- O sorteio perde a validade quando muda quem está jogando.
      'stale', app.draw_ids(d.teams, d.keepers) is distinct from array(select unnest(playing) order by 1)
    ) end,
    'now', now(), 'finished_at', m.finished_at, 'over', app.is_over(m),
    'rounds', app.rounds_json(m.id),
    'lineups', (
      select coalesce(jsonb_object_agg(x.id, x.teams), '{}'::jsonb) from app.draws x
      where x.id in (select draw_id from app.rounds where match_id = m.id)),
    'stats', (
      select coalesce(jsonb_object_agg(s.entry_id, to_jsonb(s) - 'entry_id' - 'match_id' || jsonb_build_object(
        'fixed', (select coalesce(jsonb_agg(k.key), '[]'::jsonb) from app.stats b
          cross join lateral jsonb_each(to_jsonb(b) - 'entry_id' - 'source' - 'updated_at') k
          where b.entry_id = s.entry_id and b.source = 'boss' and k.value <> 'null'::jsonb))), '{}'::jsonb)
      from app.sheet s where s.match_id = m.id),
    'suspended', app.is_suspended(m.id, u),
    -- "here": cumpre nesta partida. Senão, saiu desta e cumpre na próxima.
    'suspensions', case when boss then (
      select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'player_id', s.player_id, 'name', p.full_name,
        'here', s.match_id <> m.id) order by p.full_name), '[]'::jsonb)
      from app.suspensions s join app.profiles p on p.id = s.player_id
      where s.organizer_id = m.creator_id and s.forgiven_at is null and m.cancelled_at is null and (s.match_id = m.id or app.next_match(s) = m.id)) end);
end $$;

-- ───────────────────────── Permissões ─────────────────────────

revoke execute on all functions in schema app from public;

do $$
declare f text;
begin
  foreach f in array array[
    'start_round(uuid,int,int,uuid[],uuid[])', 'add_goal(uuid,uuid,int,int)', 'round_clock(uuid,text)',
    'add_round(uuid,int,int,int,int)', 'delete_round(uuid,uuid)', 'finish_match(uuid,boolean)', 'live(uuid)',
    'save_stats(uuid,uuid,jsonb)', 'leave_match(uuid,boolean)', 'forgive(uuid)',
    'set_co_host(uuid,uuid)', 'set_rules(uuid,int,int,text)', 'cancel_match(uuid,boolean)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;

-- Avisa a API do Supabase que há funções novas.
notify pgrst, 'reload schema';
