-- Racha: cadastro, partidas, presença com lista de espera e sorteio.
--
-- As tabelas ficam no schema "app", que a API do Supabase não expõe. O site só
-- enxerga as funções do schema public, e cada uma confere quem está chamando.
-- Assim não existe caminho para ler telefone ou PIN direto da tabela.

create schema if not exists app;
revoke all on schema app from public;

-- ───────────────────────── Tabelas ─────────────────────────

create table app.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  full_name     text not null check (char_length(btrim(full_name)) between 2 and 80),
  username      text not null unique check (username ~ '^[a-z][a-z0-9_.]{2,19}$'),
  stars         smallint not null check (stars between 1 and 5),
  position      text not null check (position in ('goleiro', 'defesa', 'meio', 'ataque', 'livre')),
  photo_version int not null default 0,
  created_at    timestamptz not null default now()
);

-- Dados privados: só o próprio jogador e o organizador da partida dele.
create table app.contacts (
  player_id uuid primary key references app.profiles (id) on delete cascade,
  phone     text not null unique check (phone ~ '^[0-9]{10,13}$'),
  email     text unique check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);

create table app.photos (
  player_id uuid primary key references app.profiles (id) on delete cascade,
  data      text not null check (
    char_length(data) <= 80000
    and data ~ '^data:image/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$'
  )
);

create table app.matches (
  id           uuid primary key default gen_random_uuid(),
  creator_id   uuid not null references app.profiles (id) on delete cascade,
  place        text not null check (char_length(btrim(place)) between 2 and 80),
  field_number text not null default '' check (char_length(field_number) <= 12),
  starts_at    timestamptz not null,
  duration_min int not null check (duration_min between 10 and 600),
  total_cents  int not null default 0 check (total_cents between 0 and 10000000),
  pix_key      text check (char_length(pix_key) <= 120),
  pin          text not null check (pin ~ '^[0-9]{6}$'),
  -- off: regra normal. full: 20 jogando. ask: alguém saiu dos 20 e o organizador
  -- precisa decidir. keep: decidiu manter 3 times, um deles incompleto.
  three_teams  text not null default 'off' check (three_teams in ('off', 'full', 'ask', 'keep')),
  created_at   timestamptz not null default now()
);
create index on app.matches (pin);
create index on app.matches (creator_id);

-- Quem já digitou o PIN certo e pode ver a partida.
create table app.match_access (
  match_id uuid not null references app.matches (id) on delete cascade,
  user_id  uuid not null references app.profiles (id) on delete cascade,
  primary key (match_id, user_id)
);

-- Lista de presença. A ordem de "seq" é a ordem de chegada.
create table app.entries (
  id             uuid primary key default gen_random_uuid(),
  match_id       uuid not null references app.matches (id) on delete cascade,
  player_id      uuid references app.profiles (id) on delete cascade,
  guest_name     text check (char_length(btrim(guest_name)) between 2 and 40),
  guest_stars    smallint check (guest_stars between 1 and 5),
  guest_position text check (guest_position in ('goleiro', 'defesa', 'meio', 'ataque', 'livre')),
  seq            bigint generated always as identity,
  joined_at      timestamptz not null default now(),
  unique (match_id, player_id),
  check (
    (player_id is not null and guest_name is null)
    or (player_id is null and guest_name is not null and guest_stars is not null and guest_position is not null)
  )
);
create index on app.entries (match_id, seq);

-- Todo sorteio fica guardado: o histórico vai alimentar o equilíbrio depois.
create table app.draws (
  id         uuid primary key default gen_random_uuid(),
  match_id   uuid not null references app.matches (id) on delete cascade,
  teams      jsonb not null,                       -- [[entry_id, ...], ...]
  keepers    jsonb not null default '[]'::jsonb,   -- goleiros fixos fora dos times (3 times)
  turn_order jsonb not null default '[]'::jsonb,   -- desempate do revezamento no gol
  goal_turns jsonb not null default '{}'::jsonb,   -- entry_id -> vezes que já foi ao gol
  seq        bigint generated always as identity,
  created_at timestamptz not null default now()
);
create index on app.draws (match_id, seq desc);

create table app.attempts (
  kind text not null,
  who  text not null,
  at   timestamptz not null default now()
);
create index on app.attempts (kind, who, at);

alter table app.profiles     enable row level security;
alter table app.contacts     enable row level security;
alter table app.photos       enable row level security;
alter table app.matches      enable row level security;
alter table app.match_access enable row level security;
alter table app.entries      enable row level security;
alter table app.draws        enable row level security;
alter table app.attempts     enable row level security;

-- ───────────────────────── Funções internas ─────────────────────────

create function app.norm(t text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(
    translate(lower(coalesce(t, '')), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn'),
    '\s+', ' ', 'g'));
$$;

-- 55 na frente é o código do Brasil; guardar sem ele evita cadastro repetido.
create function app.clean_phone(t text) returns text
language sql immutable set search_path = '' as $$
  select case when d ~ '^55[0-9]{10,11}$' then substr(d, 3) else d end
  from (select regexp_replace(coalesce(t, ''), '[^0-9]', '', 'g') as d) x;
$$;

-- Quantos jogam: 12, 14 ou 20. Quem passar disso espera.
create function app.playing_count(n int, three text) returns int
language sql immutable set search_path = '' as $$
  select case
    when n >= 20 then 20
    when three in ('ask', 'keep') and n >= 15 then n
    when n >= 14 then 14
    when n >= 12 then 12
    else 0
  end;
$$;

create function app.uid() returns uuid
language plpgsql stable set search_path = '' as $$
begin
  if auth.uid() is null or not exists (select 1 from app.profiles where id = auth.uid()) then
    raise exception 'Entre na sua conta para continuar.' using errcode = '28000';
  end if;
  return auth.uid();
end $$;

create function app.require_creator(m uuid) returns void
language plpgsql set search_path = '' as $$
begin
  -- "for update" enfileira mudanças simultâneas na mesma partida.
  perform 1 from app.matches where id = m and creator_id = app.uid() for update;
  if not found then
    raise exception 'Só quem criou a partida pode fazer isso.' using errcode = '42501';
  end if;
end $$;

create function app.require_access(m uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from app.matches where id = m and creator_id = app.uid())
     and not exists (select 1 from app.match_access where match_id = m and user_id = app.uid())
     and not exists (select 1 from app.entries where match_id = m and player_id = app.uid()) then
    raise exception 'Digite o PIN para entrar nesta partida.' using errcode = '42501';
  end if;
end $$;

create function app.pin_expires(starts timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  -- Vale até o fim do dia seguinte ao jogo, no horário de Brasília.
  select (((starts at time zone 'America/Sao_Paulo')::date + 2)::timestamp) at time zone 'America/Sao_Paulo';
$$;

create function app.new_pin() returns text
language plpgsql volatile set search_path = '' as $$
declare p text;
begin
  loop
    p := lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 7))::bit(28)::int) % 1000000)::text, 6, '0');
    exit when not exists (
      select 1 from app.matches where pin = p and app.pin_expires(starts_at) > now());
  end loop;
  return p;
end $$;

create function app.refresh_three(m uuid) returns void
language plpgsql set search_path = '' as $$
declare n int;
begin
  select count(*) into n from app.entries where match_id = m;
  update app.matches set three_teams = case
    when n >= 20 then 'full'
    when n >= 15 and three_teams = 'full' then 'ask'
    when n >= 15 then three_teams
    else 'off'
  end where id = m;
end $$;

create function app.playing_ids(m uuid) returns setof uuid
language sql stable set search_path = '' as $$
  select e.id from app.entries e
  where e.match_id = m
  order by e.seq
  limit app.playing_count(
    (select count(*)::int from app.entries where match_id = m),
    (select three_teams from app.matches where id = m));
$$;

create function app.check_match(starts timestamptz) returns void
language plpgsql stable set search_path = '' as $$
begin
  if starts < now() - interval '1 hour' then
    raise exception 'Escolha uma data e um horário que ainda não passaram.' using errcode = '22023';
  end if;
  if starts > now() + interval '1 year' then
    raise exception 'Escolha uma data dentro de um ano.' using errcode = '22023';
  end if;
end $$;

-- O cadastro cria a conta e o perfil juntos: se o perfil falhar, a conta não nasce.
create function app.on_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into app.profiles (id, full_name, username, stars, position)
  values (new.id, btrim(d ->> 'full_name'), lower(btrim(d ->> 'username')),
          (d ->> 'stars')::smallint, d ->> 'position');
  insert into app.contacts (player_id, phone, email)
  values (new.id, app.clean_phone(d ->> 'phone'), nullif(lower(btrim(d ->> 'email')), ''));
  return new;
end $$;

create trigger racha_on_signup after insert on auth.users
  for each row execute function app.on_signup();

-- ───────────────────────── Só para o servidor (cadastro e login) ─────────────────────────

-- Descobre o e-mail interno da conta pelo usuário, telefone ou e-mail digitado.
-- Fica fora do alcance do navegador para ninguém descobrir quem está cadastrado.
create function public.resolve_login(p_identifier text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v text := lower(btrim(coalesce(p_identifier, '')));
  target text;
begin
  v := ltrim(v, '@');
  if v !~ '[a-z@]' then v := app.clean_phone(v); end if;
  v := left(v, 120);
  delete from app.attempts where at < now() - interval '1 day';
  if (select count(*) from app.attempts
      where kind = 'login' and who = v and at > now() - interval '15 minutes') >= 10 then
    return jsonb_build_object('blocked', true);
  end if;
  insert into app.attempts (kind, who) values ('login', v);
  select u.email into target
  from auth.users u
  join app.profiles p on p.id = u.id
  join app.contacts c on c.player_id = p.id
  where p.username = v or c.phone = v or c.email = v
  limit 1;
  return jsonb_build_object('blocked', false, 'email', target);
end $$;

create function public.signup_conflict(p_username text, p_phone text, p_email text) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from app.profiles where username = lower(btrim(p_username))) then 'username'
    when exists (select 1 from app.contacts where phone = app.clean_phone(p_phone)) then 'phone'
    when nullif(btrim(p_email), '') is not null
      and exists (select 1 from app.contacts where email = lower(btrim(p_email))) then 'email'
  end;
$$;

-- Segura cadastro em massa: no máximo 20 por endereço de rede a cada hora.
create function public.signup_allowed(p_ip text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from app.attempts
      where kind = 'signup' and who = left(p_ip, 60) and at > now() - interval '1 hour') >= 20 then
    return false;
  end if;
  insert into app.attempts (kind, who) values ('signup', left(p_ip, 60));
  return true;
end $$;

-- ───────────────────────── Perfil ─────────────────────────

create function public.me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'full_name', p.full_name, 'username', p.username, 'stars', p.stars,
    'position', p.position, 'photo_version', p.photo_version, 'phone', c.phone, 'email', c.email)
  from app.profiles p join app.contacts c on c.player_id = p.id
  where p.id = auth.uid();
$$;

create function public.update_profile(
  p_full_name text, p_stars int, p_position text, p_phone text, p_email text
) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  if exists (select 1 from app.contacts where player_id <> u and phone = app.clean_phone(p_phone)) then
    raise exception 'Esse telefone já está em outro cadastro.' using errcode = '23505';
  end if;
  if exists (select 1 from app.contacts where player_id <> u and email = nullif(lower(btrim(p_email)), '')) then
    raise exception 'Esse e-mail já está em outro cadastro.' using errcode = '23505';
  end if;
  update app.profiles set full_name = btrim(p_full_name), stars = p_stars, position = p_position where id = u;
  update app.contacts set phone = app.clean_phone(p_phone), email = nullif(lower(btrim(p_email)), '')
  where player_id = u;
end $$;

create function public.set_photo(p_data text) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  if p_data is null then
    delete from app.photos where player_id = u;
    update app.profiles set photo_version = 0 where id = u;
  else
    insert into app.photos (player_id, data) values (u, p_data)
    on conflict (player_id) do update set data = excluded.data;
    update app.profiles set photo_version = extract(epoch from clock_timestamp())::int where id = u;
  end if;
end $$;

create function public.get_photos(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.uid();
  return (select coalesce(jsonb_object_agg(player_id, data), '{}'::jsonb)
          from app.photos where player_id = any (p_ids[1:60]));
end $$;

-- ───────────────────────── Partidas ─────────────────────────

create function public.create_match(
  p_place text, p_field text, p_starts_at timestamptz, p_duration int, p_total_cents int, p_pix text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); m uuid;
begin
  perform app.check_match(p_starts_at);
  insert into app.matches (creator_id, place, field_number, starts_at, duration_min, total_cents, pix_key, pin)
  values (u, btrim(p_place), btrim(coalesce(p_field, '')), p_starts_at, p_duration, p_total_cents,
          nullif(btrim(p_pix), ''), app.new_pin())
  returning id into m;
  return m;
end $$;

create function public.update_match(
  p_match uuid, p_place text, p_field text, p_starts_at timestamptz, p_duration int, p_total_cents int, p_pix text
) returns void
language plpgsql security definer set search_path = '' as $$
declare old app.matches;
begin
  perform app.require_creator(p_match);
  select * into old from app.matches where id = p_match;
  if old.starts_at <= now() and p_total_cents <> old.total_cents then
    raise exception 'O valor do campo só pode mudar até o horário do jogo.' using errcode = '22023';
  end if;
  if p_starts_at <> old.starts_at then
    if old.starts_at <= now() then
      raise exception 'O jogo já começou, a data não pode mais mudar.' using errcode = '22023';
    end if;
    perform app.check_match(p_starts_at);
  end if;
  update app.matches set place = btrim(p_place), field_number = btrim(coalesce(p_field, '')),
    starts_at = p_starts_at, duration_min = p_duration, total_cents = p_total_cents,
    pix_key = nullif(btrim(p_pix), '')
  where id = p_match;
end $$;

-- Devolve null quando o PIN não serve. Não usa "raise" porque o erro desfaria
-- o registro da tentativa, e aí o limite de tentativas nunca contaria.
create function public.enter_pin(p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); m uuid;
begin
  if (select count(*) from app.attempts
      where kind = 'pin' and who = u::text and at > now() - interval '15 minutes') >= 10 then
    return jsonb_build_object('blocked', true);
  end if;
  select id into m from app.matches
  where pin = p_pin and app.pin_expires(starts_at) > now();
  if m is null then
    insert into app.attempts (kind, who) values ('pin', u::text);
  else
    insert into app.match_access (match_id, user_id) values (m, u) on conflict do nothing;
  end if;
  return jsonb_build_object('blocked', false, 'match_id', m);
end $$;

create function public.my_matches() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(x) order by x.starts_at), '[]'::jsonb) from (
      select m.id, m.place, m.field_number, m.starts_at, m.duration_min,
             m.creator_id = u as is_creator,
             n.total as confirmed,
             app.playing_count(n.total, m.three_teams) as playing,
             exists (select 1 from app.entries e where e.match_id = m.id and e.player_id = u) as joined
      from app.matches m
      cross join lateral (select count(*)::int as total from app.entries e where e.match_id = m.id) n
      where (m.creator_id = u
         or exists (select 1 from app.match_access a where a.match_id = m.id and a.user_id = u)
         or exists (select 1 from app.entries e where e.match_id = m.id and e.player_id = u))
      order by m.starts_at desc
      limit 100
    ) x);
end $$;

create function public.get_match(p_match uuid) returns jsonb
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
  boss := m.creator_id = u;
  playing := array(select app.playing_ids(p_match));
  select * into d from app.draws where match_id = p_match order by seq desc limit 1;
  return jsonb_build_object(
    'id', m.id, 'place', m.place, 'field_number', m.field_number, 'starts_at', m.starts_at,
    'duration_min', m.duration_min, 'three_teams', m.three_teams, 'is_creator', boss,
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
        'stars', coalesce(p.stars, e.guest_stars), 'position', coalesce(p.position, e.guest_position),
        'photo_version', coalesce(p.photo_version, 0), 'playing', e.id = any (playing),
        'phone', case when boss then c.phone end) order by e.seq), '[]'::jsonb)
      from app.entries e
      left join app.profiles p on p.id = e.player_id
      left join app.contacts c on c.player_id = e.player_id
      where e.match_id = m.id),
    'draw', case when d.id is not null then jsonb_build_object(
      'id', d.id, 'teams', d.teams, 'keepers', d.keepers, 'turn_order', d.turn_order,
      'goal_turns', d.goal_turns,
      -- O sorteio perde a validade quando muda quem está jogando.
      'stale', app.draw_ids(d.teams, d.keepers) is distinct from array(select unnest(playing) order by 1)
    ) end);
end $$;

create function app.draw_ids(teams jsonb, keepers jsonb) returns uuid[]
language sql immutable set search_path = '' as $$
  select array(
    select x::uuid from (
      select jsonb_array_elements_text(t) as x from jsonb_array_elements(teams) t
      union all
      select jsonb_array_elements_text(keepers)
    ) s order by 1);
$$;

-- ───────────────────────── Presença ─────────────────────────

create function public.join_match(p_match uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); m app.matches;
begin
  perform app.require_access(p_match);
  select * into m from app.matches where id = p_match for update;
  if app.pin_expires(m.starts_at) <= now() then
    raise exception 'Essa partida já terminou.' using errcode = '22023';
  end if;
  if (select count(*) from app.entries where match_id = p_match) >= 60 then
    raise exception 'A lista desta partida está cheia.' using errcode = '22023';
  end if;
  insert into app.entries (match_id, player_id) values (p_match, u) on conflict do nothing;
  perform app.refresh_three(p_match);
end $$;

create function public.leave_match(p_match uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); m app.matches;
begin
  perform app.require_access(p_match);
  select * into m from app.matches where id = p_match for update;
  if m.starts_at <= now() then
    raise exception 'O jogo já começou. Fale com quem organizou a partida.' using errcode = '22023';
  end if;
  delete from app.entries where match_id = p_match and player_id = u;
  insert into app.match_access (match_id, user_id) values (p_match, u) on conflict do nothing;
  perform app.refresh_three(p_match);
end $$;

create function public.add_entries(p_match uuid, p_people jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare x jsonb;
begin
  perform app.require_creator(p_match);
  if jsonb_array_length(p_people) + (select count(*) from app.entries where match_id = p_match) > 60 then
    raise exception 'A lista aceita no máximo 60 nomes.' using errcode = '22023';
  end if;
  for x in select value from jsonb_array_elements(p_people) with ordinality order by ordinality loop
    if x ->> 'player_id' is not null then
      insert into app.entries (match_id, player_id) values (p_match, (x ->> 'player_id')::uuid)
      on conflict do nothing;
    else
      insert into app.entries (match_id, guest_name, guest_stars, guest_position)
      values (p_match, btrim(x ->> 'name'), (x ->> 'stars')::smallint, x ->> 'position');
    end if;
  end loop;
  perform app.refresh_three(p_match);
end $$;

create function public.remove_entry(p_match uuid, p_entry uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_creator(p_match);
  delete from app.entries where match_id = p_match and id = p_entry;
  perform app.refresh_three(p_match);
end $$;

create function public.choose_three(p_match uuid, p_keep boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_creator(p_match);
  update app.matches set three_teams = case when p_keep then 'keep' else 'off' end
  where id = p_match and three_teams in ('ask', 'keep');
end $$;

-- Procura cada nome colado do WhatsApp entre os cadastrados.
create function public.match_names(p_names text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.uid();
  return (
    select coalesce(jsonb_agg(jsonb_build_object('name', n.raw, 'candidates', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.full_name, 'username', c.username, 'stars', c.stars,
        'position', c.position, 'photo_version', c.photo_version, 'exact', c.exact)
        order by c.exact desc, c.full_name), '[]'::jsonb)
      from (
        select p.*, (p.username = q.t or app.norm(p.full_name) = q.t) as exact
        from app.profiles p
        where char_length(q.t) >= 2 and (
          p.username = q.t or app.norm(p.full_name) = q.t or starts_with(p.username, q.t)
          -- Cada palavra digitada precisa iniciar alguma palavra do nome: "ze sil" acha "Zé da Silva".
          or not exists (
            select 1 from regexp_split_to_table(q.t, ' ') w
            where not exists (
              select 1 from regexp_split_to_table(app.norm(p.full_name), ' ') fw
              where starts_with(fw, w))))
        order by exact desc, p.full_name
        limit 6
      ) c)) order by n.ord), '[]'::jsonb)
    from unnest(p_names[1:60]) with ordinality as n (raw, ord)
    cross join lateral (select ltrim(app.norm(n.raw), '@') as t) q);
end $$;

-- ───────────────────────── Sorteio ─────────────────────────

create function public.save_draw(p_match uuid, p_teams jsonb, p_keepers jsonb, p_order jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  playing uuid[] := array(select x from app.playing_ids(p_match) x order by 1);
  want int;
  id_new uuid;
begin
  perform app.require_creator(p_match);
  if cardinality(playing) = 0 then
    raise exception 'O sorteio abre com 12 confirmados.' using errcode = '22023';
  end if;
  want := case when cardinality(playing) > 14 then 3 else 2 end;
  if jsonb_array_length(p_teams) <> want or app.draw_ids(p_teams, p_keepers) is distinct from playing then
    raise exception 'A lista mudou durante o sorteio. Sorteie de novo.' using errcode = '22023';
  end if;
  insert into app.draws (match_id, teams, keepers, turn_order)
  values (p_match, p_teams, p_keepers, p_order) returning id into id_new;
  return id_new;
end $$;

-- Troca dois jogadores de lugar no sorteio atual.
create function public.swap_players(p_match uuid, p_a uuid, p_b uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare d app.draws; a text := p_a::text; b text := p_b::text;
begin
  perform app.require_creator(p_match);
  select * into d from app.draws where match_id = p_match order by seq desc limit 1;
  if d.id is null or not (array[p_a, p_b] <@ app.draw_ids(d.teams, d.keepers)) then
    raise exception 'Esses jogadores não estão no sorteio atual.' using errcode = '22023';
  end if;
  update app.draws set
    teams = replace(replace(replace(d.teams::text, a, '#'), b, a), '#', b)::jsonb,
    keepers = replace(replace(replace(d.keepers::text, a, '#'), b, a), '#', b)::jsonb
  where id = d.id;
end $$;

create function public.add_goal_turn(p_match uuid, p_entry uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare d app.draws;
begin
  perform app.require_creator(p_match);
  select * into d from app.draws where match_id = p_match order by seq desc limit 1;
  if d.id is null or not (p_entry = any (app.draw_ids(d.teams, d.keepers))) then
    raise exception 'Esse jogador não está no sorteio atual.' using errcode = '22023';
  end if;
  update app.draws set goal_turns = jsonb_set(goal_turns, array[p_entry::text],
    to_jsonb(coalesce((goal_turns ->> p_entry::text)::int, 0) + 1))
  where id = d.id;
end $$;

-- ───────────────────────── Permissões ─────────────────────────

revoke execute on all functions in schema app from public;

do $$
declare f text;
begin
  foreach f in array array[
    'resolve_login(text)', 'signup_conflict(text,text,text)', 'signup_allowed(text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  foreach f in array array[
    'me()', 'update_profile(text,int,text,text,text)', 'set_photo(text)', 'get_photos(uuid[])',
    'create_match(text,text,timestamptz,int,int,text)',
    'update_match(uuid,text,text,timestamptz,int,int,text)',
    'enter_pin(text)', 'my_matches()', 'get_match(uuid)', 'join_match(uuid)', 'leave_match(uuid)',
    'add_entries(uuid,jsonb)', 'remove_entry(uuid,uuid)', 'choose_three(uuid,boolean)',
    'match_names(text[])', 'save_draw(uuid,jsonb,jsonb,jsonb)', 'swap_players(uuid,uuid,uuid)',
    'add_goal_turn(uuid,uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
