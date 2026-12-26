-- O nível que vale no sorteio passa a ser o que o organizador dá na partida.
-- As estrelas do cadastro viram só a sugestão inicial. Nada do que já existe se perde.

begin;

-- A nota que cada organizador deu a cada jogador, para sugerir nas próximas partidas.
create table app.ratings (
  organizer_id uuid not null references app.profiles (id) on delete cascade,
  player_id    uuid not null references app.profiles (id) on delete cascade,
  stars        smallint not null check (stars between 1 and 5),
  updated_at   timestamptz not null default now(),
  primary key (organizer_id, player_id)
);
alter table app.ratings enable row level security;

-- Nível nesta partida. Vazio quer dizer que ainda vale a sugestão do cadastro.
alter table app.entries add column level smallint check (level between 1 and 5);

-- Quem entra na lista já chega com a última nota que esse organizador deu.
create function app.suggest_level() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.level is null and new.player_id is not null then
    select r.stars into new.level
    from app.ratings r join app.matches m on m.creator_id = r.organizer_id
    where m.id = new.match_id and r.player_id = new.player_id;
  end if;
  return new;
end $$;
revoke execute on function app.suggest_level() from public;

create trigger racha_suggest_level before insert on app.entries
  for each row execute function app.suggest_level();

create function public.set_level(p_match uuid, p_entry uuid, p_stars int) returns void
language plpgsql security definer set search_path = '' as $$
declare who uuid;
begin
  perform app.require_creator(p_match);
  update app.entries set level = p_stars where id = p_entry and match_id = p_match
  returning player_id into who;
  if not found then
    raise exception 'Esse jogador não está mais na lista.' using errcode = '22023';
  end if;
  if who is null then return; end if; -- convidado não tem cadastro para lembrar

  insert into app.ratings (organizer_id, player_id, stars) values (app.uid(), who, p_stars)
  on conflict (organizer_id, player_id) do update set stars = excluded.stars, updated_at = now();

  -- Vale também para as próximas partidas já marcadas em que ele ainda não tem nota.
  update app.entries e set level = p_stars from app.matches m
  where m.id = e.match_id and m.creator_id = app.uid() and m.starts_at > now()
    and e.player_id = who and e.level is null;
end $$;
revoke execute on function public.set_level(uuid, uuid, int) from public, anon;
grant execute on function public.set_level(uuid, uuid, int) to authenticated;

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
        -- Só quem organiza recebe o nível. Para os outros ele nem sai do banco.
        'stars', case when boss then coalesce(e.level, p.stars, e.guest_stars) end,
        'self_stars', case when boss then p.stars end,
        'position', coalesce(p.position, e.guest_position),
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

create or replace function public.match_names(p_names text[]) returns jsonb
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
        select p.id, p.full_name, p.username, p.position, p.photo_version,
          coalesce((select r.stars from app.ratings r where r.organizer_id = auth.uid() and r.player_id = p.id), p.stars) as stars,
          (p.username = q.t or app.norm(p.full_name) = q.t) as exact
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

commit;
