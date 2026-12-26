-- Pagamentos: quem organiza libera o valor por pessoa, cada um avisa que pagou
-- (com ou sem comprovante) e quem organiza confirma.
-- Nada do que já existe se perde.

begin;

do $$
begin
  if to_regprocedure('public.start_match(uuid, boolean)') is null then
    raise exception 'Rode primeiro o arquivo 0004_comecar_e_finalizar.sql e depois este.';
  end if;
end $$;

-- Null enquanto o valor por pessoa não foi liberado.
alter table app.matches add column share_cents int check (share_cents > 0);

create table app.payments (
  id           uuid primary key default gen_random_uuid(),
  match_id     uuid not null references app.matches (id) on delete cascade,
  -- Se a pessoa sai da lista, o registro fica: alguém precisa devolver o dinheiro.
  entry_id     uuid unique references app.entries (id) on delete set null,
  player_id    uuid references app.profiles (id) on delete cascade,
  name         text not null,
  status       text not null check (status in ('sent', 'confirmed', 'refused')),
  amount_cents int not null check (amount_cents > 0),
  sent_at      timestamptz,
  confirmed_at timestamptz
);
create index on app.payments (match_id);

-- Só quem organiza a partida abre. Separado para a lista não carregar os arquivos.
create table app.proofs (
  payment_id uuid primary key references app.payments (id) on delete cascade,
  data       text not null check (
    char_length(data) <= 1000000
    and data ~ '^data:(image/(jpeg|png|webp)|application/pdf);base64,[A-Za-z0-9+/=]+$'
  )
);

alter table app.payments enable row level security;
alter table app.proofs   enable row level security;

-- Quem pagou, saiu e voltou não paga de novo.
create function app.relink_payment() returns trigger
language plpgsql set search_path = '' as $$
begin
  update app.payments set entry_id = new.id
  where match_id = new.match_id and player_id = new.player_id and entry_id is null;
  return null;
end $$;
create trigger relink_payment after insert on app.entries
for each row when (new.player_id is not null) execute function app.relink_payment();

-- Divide só entre quem joga e arredonda o centavo para cima, para não faltar.
create function app.share_now(m app.matches) returns int
language sql stable set search_path = '' as $$
  select case when n > 0 and m.total_cents > 0 then ceil(m.total_cents::numeric / n)::int end
  from (select count(*) as n from app.playing_ids(m.id)) x;
$$;

-- Libera ou recalcula o valor. p_on falso esconde de novo.
create function public.set_share(p_match uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare m app.matches; v int;
begin
  perform app.require_creator(p_match);
  select * into m from app.matches where id = p_match for update;
  if not p_on then
    if exists (select 1 from app.payments where match_id = p_match) then
      raise exception 'Já existe pagamento nesta partida, então o valor não pode ser escondido.' using errcode = '22023';
    end if;
    update app.matches set share_cents = null where id = p_match;
    return;
  end if;
  if m.total_cents = 0 then
    raise exception 'Escreva o valor do campo em Editar partida.' using errcode = '22023';
  end if;
  v := app.share_now(m);
  if v is null then
    raise exception 'O valor por pessoa depende de ter pelo menos 12 na lista.' using errcode = '22023';
  end if;
  update app.matches set share_cents = v where id = p_match;
end $$;

create function public.pay(p_match uuid, p_proof text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); m app.matches; e uuid; p app.payments;
begin
  perform app.require_access(p_match);
  select * into m from app.matches where id = p_match;
  perform app.require_active(m);
  if m.share_cents is null then
    raise exception 'O valor por pessoa ainda não foi liberado.' using errcode = '22023';
  end if;
  select x.id into e from app.entries x
  where x.match_id = p_match and x.player_id = u and x.id in (select app.playing_ids(p_match));
  if e is null then
    raise exception 'Só quem vai jogar paga.' using errcode = '22023';
  end if;
  select * into p from app.payments where entry_id = e for update;
  if p.status = 'confirmed' then
    raise exception 'Seu pagamento já foi confirmado.' using errcode = '22023';
  end if;
  insert into app.payments (match_id, entry_id, player_id, name, status, amount_cents, sent_at)
  values (p_match, e, u, (select full_name from app.profiles where id = u), 'sent', m.share_cents, now())
  on conflict (entry_id) do update set status = 'sent', amount_cents = excluded.amount_cents, sent_at = now()
  returning * into p;
  delete from app.proofs where payment_id = p.id;
  if p_proof is not null then
    insert into app.proofs (payment_id, data) values (p.id, p_proof);
  end if;
end $$;

-- Desfaz um "Já paguei" por engano, enquanto não foi confirmado.
create function public.unpay(p_match uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from app.payments where match_id = p_match and player_id = app.uid() and status <> 'confirmed';
end $$;

-- confirm: recebi (vale também para dinheiro na mão). refuse: não achei. undo: desfaz a confirmação.
create function public.settle(p_match uuid, p_entry uuid, p_action text) returns void
language plpgsql security definer set search_path = '' as $$
declare m app.matches; e app.entries; p app.payments;
begin
  perform app.require_creator(p_match);
  select * into m from app.matches where id = p_match;
  select * into e from app.entries where id = p_entry and match_id = p_match;
  if e.id is null then
    raise exception 'Esse jogador não está na lista.' using errcode = '22023';
  end if;
  select * into p from app.payments where entry_id = p_entry for update;
  if p_action = 'confirm' then
    if m.share_cents is null then
      raise exception 'Libere o valor por pessoa antes.' using errcode = '22023';
    end if;
    insert into app.payments (match_id, entry_id, player_id, name, status, amount_cents, confirmed_at)
    values (p_match, p_entry, e.player_id,
      coalesce((select full_name from app.profiles where id = e.player_id), e.guest_name),
      'confirmed', m.share_cents, now())
    on conflict (entry_id) do update set status = 'confirmed', confirmed_at = now();
  elsif p_action = 'refuse' and p.status = 'sent' then
    update app.payments set status = 'refused' where id = p.id;
  elsif p_action = 'undo' and p.status = 'confirmed' then
    if p.sent_at is null then
      delete from app.payments where id = p.id;
    else
      update app.payments set status = 'sent', confirmed_at = null where id = p.id;
    end if;
  else
    raise exception 'Esse pagamento mudou. Confira de novo.' using errcode = '22023';
  end if;
end $$;

create function app.require_boss(p_match uuid) returns app.matches
language plpgsql stable set search_path = '' as $$
declare m app.matches;
begin
  select * into m from app.matches where id = p_match;
  if m.id is null or not app.is_boss(m, app.uid()) then
    raise exception 'Só quem organiza a partida pode fazer isso.' using errcode = '42501';
  end if;
  return m;
end $$;

-- Dinheiro devolvido a quem pagou e não joga. Funciona também em partida cancelada.
create function public.refund(p_match uuid, p_payment uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m app.matches := app.require_boss(p_match);
begin
  delete from app.payments p where p.id = p_payment and p.match_id = p_match
    and (m.cancelled_at is not null or p.entry_id is null or p.entry_id not in (select app.playing_ids(p_match)));
  if not found then
    raise exception 'Esse jogador continua no jogo.' using errcode = '22023';
  end if;
end $$;

create function public.get_proof(p_match uuid, p_payment uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require_boss(p_match);
  return (select x.data from app.proofs x join app.payments p on p.id = x.payment_id
          where p.id = p_payment and p.match_id = p_match);
end $$;

-- Os nomes de quem pagou vão só para quem organiza. O resto do grupo vê a contagem.
create or replace function public.get_match(p_match uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare base jsonb := app.match_data(p_match); u uuid := app.uid(); m app.matches; boss boolean; playing uuid[];
begin
  select * into m from app.matches where id = p_match;
  boss := app.is_boss(m, u);
  playing := array(select app.playing_ids(p_match));
  return base || jsonb_build_object(
    'started_at', m.started_at,
    'share_cents', m.share_cents,
    'share_now', case when boss then app.share_now(m) end,
    'pix_key', case when boss or (m.share_cents is not null and m.cancelled_at is null) then m.pix_key end,
    'paid', (select count(*) from app.payments where entry_id = any (playing) and status = 'confirmed'),
    'my_payment', (
      select jsonb_build_object('status', status, 'amount_cents', amount_cents,
        'proof', exists (select 1 from app.proofs x where x.payment_id = p.id))
      from app.payments p where p.match_id = p_match and p.player_id = u
      order by p.entry_id is null limit 1),
    'payments', case when boss then (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'entry_id', p.entry_id, 'name', p.name,
        'status', p.status, 'amount_cents', p.amount_cents,
        'proof', exists (select 1 from app.proofs x where x.payment_id = p.id)) order by p.name), '[]'::jsonb)
      from app.payments p where p.match_id = p_match) end);
end $$;

-- A lista de partidas é a mesma, com o aviso de quem ainda deve.
alter function public.my_matches() rename to match_list;
alter function public.match_list() set schema app;
revoke execute on function app.match_list() from public, anon, authenticated;

create function public.my_matches() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.value || jsonb_build_object('owes',
    m.share_cents is not null and m.cancelled_at is null and m.creator_id <> app.uid() and exists (
      select 1 from app.entries e where e.match_id = m.id and e.player_id = app.uid()
        and e.id in (select app.playing_ids(m.id))
        and not exists (select 1 from app.payments p where p.entry_id = e.id and p.status in ('sent', 'confirmed'))
    )) order by x.ordinality), '[]'::jsonb)
  from jsonb_array_elements(app.match_list()) with ordinality x
  join app.matches m on m.id = (x.value ->> 'id')::uuid;
$$;

revoke execute on all functions in schema app from public;

do $$
declare f text;
begin
  foreach f in array array['set_share(uuid,boolean)', 'pay(uuid,text)', 'unpay(uuid)',
    'settle(uuid,uuid,text)', 'refund(uuid,uuid)', 'get_proof(uuid,uuid)', 'my_matches()'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;

-- Avisa a API do Supabase que há funções novas.
notify pgrst, 'reload schema';
