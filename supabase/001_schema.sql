-- =====================================================================
--  JORIM Trace — schéma de la base (Supabase / PostgreSQL)
--  Produits → lots → mouvements de stock, historique automatique,
--  rôles (admin / production / stock) et accès public restreint.
--  Rejouable : chaque objet est créé « si absent » ou remplacé.
-- =====================================================================

-- ---------- Types ----------
do $$ begin
  create type public.role_t as enum ('admin', 'production', 'stock');
exception when duplicate_object then null; end $$;

-- ---------- Tables ----------
create table if not exists public.profils (
  id        uuid primary key references auth.users on delete cascade,
  email     text,
  nom       text,
  role      public.role_t not null default 'stock',
  actif     boolean not null default false,      -- un compte doit être activé par un admin
  cree_le   timestamptz not null default now()
);

create table if not exists public.parametres (
  cle     text primary key,
  valeur  text not null default '',
  libelle text
);

create table if not exists public.produits (
  id                        bigint generated always as identity primary key,
  reference                 text not null unique,
  nom                       text not null,
  categorie                 text,
  description               text,
  contenance                numeric,
  unite_contenance          text not null default 'g',
  ingredients               text,
  allergenes                text[] not null default '{}',
  conservation              text,
  duree_conservation_jours  integer not null default 90 check (duree_conservation_jours > 0),
  type_date                 text not null default 'DDM' check (type_date in ('DDM', 'DLC')),
  photo_url                 text,
  actif                     boolean not null default true,
  cree_le                   timestamptz not null default now(),
  modifie_le                timestamptz not null default now()
);

create table if not exists public.lots (
  id                 bigint generated always as identity primary key,
  numero             text not null unique,
  produit_id         bigint not null references public.produits,
  date_fabrication   date not null default current_date,
  date_limite        date not null,
  type_date          text not null default 'DDM' check (type_date in ('DDM', 'DLC')),
  quantite_produite  numeric not null check (quantite_produite > 0),
  unite              text not null default 'unité',
  recette_version    text,
  conservation       text,
  observations       text,                -- interne, jamais affiché au public
  infos_publiques    text,                -- affiché sur la fiche publique
  statut             text not null default 'actif' check (statut in ('actif', 'bloque', 'retire')),
  motif_statut       text,                -- message affiché aux clients si bloqué / retiré
  cree_par           uuid default auth.uid(),
  cree_le            timestamptz not null default now(),
  modifie_le         timestamptz not null default now(),
  check (date_limite >= date_fabrication)
);
create index if not exists lots_produit_idx on public.lots (produit_id);

create table if not exists public.mouvements_stock (
  id              bigint generated always as identity primary key,
  lot_id          bigint not null references public.lots,
  type            text not null check (type in ('production', 'vente', 'offert', 'perte', 'retrait', 'correction')),
  quantite        numeric not null,
  date_mouvement  date not null default current_date,
  commentaire     text,
  auteur          uuid default auth.uid(),
  cree_le         timestamptz not null default now(),
  check ((type = 'correction' and quantite <> 0) or (type <> 'correction' and quantite > 0))
);
create index if not exists mvt_lot_idx on public.mouvements_stock (lot_id);

create table if not exists public.historique (
  id          bigint generated always as identity primary key,
  quand       timestamptz not null default now(),
  auteur      uuid,
  auteur_email text,
  action      text not null,
  table_nom   text not null,
  objet       text,
  avant       jsonb,
  apres       jsonb
);
create index if not exists hist_quand_idx on public.historique (quand desc);

-- ---------- Rôle de l'utilisateur connecté ----------
create or replace function public.mon_role() returns public.role_t
language sql stable security definer set search_path = public as $$
  select role from public.profils where id = auth.uid() and actif
$$;

-- ---------- Numéro de lot automatique : JOR-AAAAMMJJ-001 ----------
create or replace function public.lots_avant_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  p public.produits;
  prefixe text := coalesce((select valeur from public.parametres where cle = 'prefixe_lot'), 'JOR');
  base text;
  n int;
begin
  select * into p from public.produits where id = new.produit_id;
  if p.id is null then raise exception 'Produit introuvable'; end if;
  if not p.actif then raise exception 'Ce produit est désactivé'; end if;

  new.type_date    := coalesce(new.type_date, p.type_date);
  new.date_limite  := coalesce(new.date_limite, new.date_fabrication + p.duree_conservation_jours);
  new.conservation := coalesce(nullif(new.conservation, ''), p.conservation);
  new.statut       := 'actif';
  new.cree_par     := auth.uid();

  if new.numero is null or new.numero = '' then
    base := prefixe || '-' || to_char(new.date_fabrication, 'YYYYMMDD') || '-';
    perform pg_advisory_xact_lock(hashtext(base));          -- évite deux numéros identiques
    select coalesce(max(substring(numero from length(base) + 1)::int), 0) + 1 into n
      from public.lots where numero like base || '%' and substring(numero from length(base) + 1) ~ '^\d+$';
    new.numero := base || lpad(n::text, 3, '0');
  else
    new.numero := upper(trim(new.numero));
  end if;
  return new;
end $$;

drop trigger if exists lots_avant_insert on public.lots;
create trigger lots_avant_insert before insert on public.lots
  for each row execute function public.lots_avant_insert();

-- Mouvement « production » créé automatiquement avec le lot
create or replace function public.lots_apres_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.mouvements_stock (lot_id, type, quantite, date_mouvement, commentaire, auteur)
  values (new.id, 'production', new.quantite_produite, new.date_fabrication, 'Création du lot', auth.uid());
  return new;
end $$;

drop trigger if exists lots_apres_insert on public.lots;
create trigger lots_apres_insert after insert on public.lots
  for each row execute function public.lots_apres_insert();

-- Pas de modification silencieuse : numéro, produit et quantité produite sont figés
create or replace function public.lots_avant_update() returns trigger
language plpgsql as $$
begin
  if new.numero <> old.numero then raise exception 'Le numéro de lot ne peut pas être modifié'; end if;
  if new.produit_id <> old.produit_id then raise exception 'Le produit d''un lot ne peut pas être modifié'; end if;
  if new.quantite_produite <> old.quantite_produite then
    raise exception 'La quantité produite est figée : enregistrez un mouvement de correction';
  end if;
  if new.statut <> 'actif' and coalesce(trim(new.motif_statut), '') = '' then
    raise exception 'Indiquez le motif du blocage ou du retrait';
  end if;
  new.modifie_le := now();
  return new;
end $$;

drop trigger if exists lots_avant_update on public.lots;
create trigger lots_avant_update before update on public.lots
  for each row execute function public.lots_avant_update();

create or replace function public.produits_avant_update() returns trigger
language plpgsql as $$ begin new.modifie_le := now(); return new; end $$;
drop trigger if exists produits_avant_update on public.produits;
create trigger produits_avant_update before update on public.produits
  for each row execute function public.produits_avant_update();

-- Un mouvement ne peut pas rendre le stock négatif
create or replace function public.mvt_avant_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare dispo numeric;
begin
  new.auteur := coalesce(auth.uid(), new.auteur);
  if new.type <> 'production' then
    select coalesce(sum(case when type in ('production') then quantite
                             when type = 'correction' then quantite
                             else -quantite end), 0)
      into dispo from public.mouvements_stock where lot_id = new.lot_id;
    if new.type <> 'correction' and new.quantite > dispo then
      raise exception 'Stock insuffisant : % disponible(s)', dispo;
    end if;
    if new.type = 'correction' and dispo + new.quantite < 0 then
      raise exception 'La correction rendrait le stock négatif (% disponible(s))', dispo;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists mvt_avant_insert on public.mouvements_stock;
create trigger mvt_avant_insert before insert on public.mouvements_stock
  for each row execute function public.mvt_avant_insert();

-- ---------- Historique automatique ----------
create or replace function public.journaliser() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  r jsonb := coalesce(n, o);
  act text;
  obj text;
begin
  act := case tg_op when 'INSERT' then 'création' when 'UPDATE' then 'modification' else 'suppression' end;
  if tg_table_name = 'lots' and tg_op = 'UPDATE' and (n ->> 'statut') is distinct from (o ->> 'statut') then
    act := case n ->> 'statut' when 'bloque' then 'blocage' when 'retire' then 'retrait' else 'réactivation' end;
  elsif tg_table_name = 'mouvements_stock' then
    act := 'mouvement : ' || (n ->> 'type');
  end if;
  obj := case tg_table_name
           when 'lots' then r ->> 'numero'
           when 'produits' then r ->> 'reference'
           when 'parametres' then r ->> 'cle'
           when 'profils' then r ->> 'email'
           when 'mouvements_stock' then (select numero from public.lots where id = (r ->> 'lot_id')::bigint)
         end;
  insert into public.historique (auteur, auteur_email, action, table_nom, objet, avant, apres)
  values (auth.uid(), (select email from auth.users where id = auth.uid()), act, tg_table_name, obj, o, n);
  return coalesce(new, old);
end $$;

do $$ declare t text; begin
  foreach t in array array['produits', 'lots', 'mouvements_stock', 'parametres', 'profils'] loop
    execute format('drop trigger if exists journal on public.%I', t);
    execute format('create trigger journal after insert or update or delete on public.%I
                    for each row execute function public.journaliser()', t);
  end loop;
end $$;

-- ---------- Nouveau compte : profil inactif en attente d'activation ----------
create or replace function public.nouvel_utilisateur() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profils (id, email, nom)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'nom', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists nouvel_utilisateur on auth.users;
create trigger nouvel_utilisateur after insert on auth.users
  for each row execute function public.nouvel_utilisateur();

-- ---------- Stock calculé (jamais saisi à la main) ----------
create or replace view public.stock_lots with (security_invoker = true) as
select l.id as lot_id, l.numero, l.produit_id, p.nom as produit, l.date_fabrication, l.date_limite,
       l.statut, l.unite,
       coalesce(sum(m.quantite) filter (where m.type = 'production'), 0) as produit_qte,
       coalesce(sum(m.quantite) filter (where m.type = 'vente'), 0)      as vendu,
       coalesce(sum(m.quantite) filter (where m.type = 'offert'), 0)     as offert,
       coalesce(sum(m.quantite) filter (where m.type = 'perte'), 0)      as perdu,
       coalesce(sum(m.quantite) filter (where m.type = 'retrait'), 0)    as retire,
       coalesce(sum(m.quantite) filter (where m.type = 'correction'), 0) as corrige,
       coalesce(sum(case when m.type in ('production', 'correction') then m.quantite else -m.quantite end), 0) as disponible
from public.lots l
join public.produits p on p.id = l.produit_id
left join public.mouvements_stock m on m.lot_id = l.id
group by l.id, p.nom;

-- ---------- Accès public : uniquement ces deux fonctions ----------
create or replace function public.verifier_lot(p_numero text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object(
      'trouve', true,
      'numero', l.numero,
      'statut', l.statut,
      'message', case when l.statut <> 'actif' then l.motif_statut end,
      'date_fabrication', l.date_fabrication,
      'date_limite', l.date_limite,
      'type_date', l.type_date,
      'depasse', l.date_limite < (now() at time zone 'Africa/Porto-Novo')::date,
      'infos', l.infos_publiques,
      'conservation', coalesce(nullif(l.conservation, ''), p.conservation),
      'produit', jsonb_build_object(
        'nom', p.nom, 'reference', p.reference, 'description', p.description,
        'contenance', p.contenance, 'unite', p.unite_contenance,
        'ingredients', p.ingredients, 'allergenes', p.allergenes, 'photo', p.photo_url))
    from public.lots l join public.produits p on p.id = l.produit_id
    where regexp_replace(upper(l.numero), '[^A-Z0-9]', '', 'g')
        = regexp_replace(upper(coalesce(p_numero, '')), '[^A-Z0-9]', '', 'g')
      and length(regexp_replace(coalesce(p_numero, ''), '[^A-Za-z0-9]', '', 'g')) >= 4
    limit 1), jsonb_build_object('trouve', false))
$$;

create or replace function public.infos_publiques() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(cle, valeur), '{}'::jsonb) from public.parametres
  where cle in ('slogan', 'presentation', 'whatsapp', 'email', 'nom_entreprise')
$$;

-- ---------- Droits ----------
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant execute on function public.verifier_lot(text), public.infos_publiques() to anon, authenticated;
grant execute on function public.mon_role() to authenticated;
grant select, insert, update on public.produits, public.lots, public.parametres, public.profils to authenticated;
grant select, insert on public.mouvements_stock to authenticated;
grant select on public.historique, public.stock_lots to authenticated;

alter table public.profils          enable row level security;
alter table public.parametres       enable row level security;
alter table public.produits         enable row level security;
alter table public.lots             enable row level security;
alter table public.mouvements_stock enable row level security;
alter table public.historique       enable row level security;

do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- Lecture : tout membre actif de l'équipe ; chacun voit aussi son propre profil
create policy lecture on public.profils    for select to authenticated using (id = auth.uid() or public.mon_role() is not null);
create policy lecture on public.parametres for select to authenticated using (public.mon_role() is not null);
create policy lecture on public.produits   for select to authenticated using (public.mon_role() is not null);
create policy lecture on public.lots       for select to authenticated using (public.mon_role() is not null);
create policy lecture on public.mouvements_stock for select to authenticated using (public.mon_role() is not null);
create policy lecture on public.historique for select to authenticated using (public.mon_role() is not null);

-- Écriture selon le rôle
create policy admin_profils   on public.profils    for update to authenticated using (public.mon_role() = 'admin') with check (public.mon_role() = 'admin');
create policy admin_param_ins on public.parametres for insert to authenticated with check (public.mon_role() = 'admin');
create policy admin_param_upd on public.parametres for update to authenticated using (public.mon_role() = 'admin');
create policy admin_prod_ins  on public.produits   for insert to authenticated with check (public.mon_role() = 'admin');
create policy admin_prod_upd  on public.produits   for update to authenticated using (public.mon_role() = 'admin');
create policy lots_ins on public.lots for insert to authenticated with check (public.mon_role() in ('admin', 'production'));
create policy lots_upd on public.lots for update to authenticated using (public.mon_role() in ('admin', 'production'));
create policy mvt_ins on public.mouvements_stock for insert to authenticated with check (
  case type
    when 'vente'      then public.mon_role() in ('admin', 'stock')
    when 'offert'     then public.mon_role() in ('admin', 'stock')
    when 'perte'      then public.mon_role() in ('admin', 'stock')
    when 'retrait'    then public.mon_role() is not null
    when 'correction' then public.mon_role() = 'admin'
    else false            -- « production » : uniquement via la création du lot
  end);
-- Aucune politique update/delete sur mouvements_stock et historique : ils sont inaltérables.

-- ---------- Photos des produits (stockage public en lecture) ----------
insert into storage.buckets (id, name, public) values ('produits', 'produits', true)
  on conflict (id) do update set public = true;
drop policy if exists "photos admin ins" on storage.objects;
drop policy if exists "photos admin upd" on storage.objects;
create policy "photos admin ins" on storage.objects for insert to authenticated
  with check (bucket_id = 'produits' and public.mon_role() = 'admin');
create policy "photos admin upd" on storage.objects for update to authenticated
  using (bucket_id = 'produits' and public.mon_role() = 'admin');
