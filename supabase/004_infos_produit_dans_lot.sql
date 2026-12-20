-- Vente uniquement par lot : toutes les informations « produit » sont saisies dans le lot.
-- (La table produits est conservée pour l'historique mais n'est plus utilisée par l'interface.)
alter table public.lots alter column produit_id drop not null;
alter table public.lots add column if not exists nom_produit text;
alter table public.lots add column if not exists description text;
alter table public.lots add column if not exists contenance numeric;
alter table public.lots add column if not exists unite_contenance text;
alter table public.lots add column if not exists ingredients text;
alter table public.lots add column if not exists allergenes text[] not null default '{}';
alter table public.lots add column if not exists photo_url text;

-- Lots existants : recopier les informations du produit
update public.lots l set nom_produit = p.nom, description = p.description, contenance = p.contenance,
  unite_contenance = p.unite_contenance, ingredients = p.ingredients, allergenes = p.allergenes,
  photo_url = p.photo_url, conservation = coalesce(nullif(l.conservation, ''), p.conservation)
from public.produits p where p.id = l.produit_id and l.nom_produit is null;
alter table public.lots alter column nom_produit set not null;

create or replace function public.lots_avant_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  prefixe text := coalesce((select valeur from public.parametres where cle = 'prefixe_lot'), 'JOR');
  base text;
  n int;
begin
  if coalesce(trim(new.nom_produit), '') = '' then raise exception 'Indiquez le nom du produit'; end if;
  new.nom_produit := trim(new.nom_produit);
  new.type_date   := coalesce(new.type_date, 'DDM');
  new.date_limite := coalesce(new.date_limite, (new.date_fabrication + interval '3 months')::date);
  new.statut      := 'actif';
  new.cree_par    := auth.uid();
  if new.numero is null or new.numero = '' then
    base := prefixe || '-' || to_char(new.date_fabrication, 'YYYYMMDD') || '-';
    perform pg_advisory_xact_lock(hashtext(base));
    select coalesce(max(substring(numero from length(base) + 1)::int), 0) + 1 into n
      from public.lots where numero like base || '%' and substring(numero from length(base) + 1) ~ '^\d+$';
    new.numero := base || lpad(n::text, 3, '0');
  else
    new.numero := upper(trim(new.numero));
  end if;
  return new;
end $$;

create or replace function public.lots_avant_update() returns trigger
language plpgsql as $$
begin
  if new.numero <> old.numero then raise exception 'Le numéro de lot ne peut pas être modifié'; end if;
  if new.code_qr <> old.code_qr then raise exception 'Le code QR d''un lot ne peut pas être modifié'; end if;
  if new.quantite_produite <> old.quantite_produite then
    raise exception 'La quantité produite est figée : enregistrez un mouvement de correction';
  end if;
  if coalesce(trim(new.nom_produit), '') = '' then raise exception 'Indiquez le nom du produit'; end if;
  if new.statut <> 'actif' and coalesce(trim(new.motif_statut), '') = '' then
    raise exception 'Indiquez le motif du blocage ou du retrait';
  end if;
  new.modifie_le := now();
  return new;
end $$;

drop view if exists public.stock_lots;
create view public.stock_lots with (security_invoker = true) as
select l.id as lot_id, l.numero, l.nom_produit as produit, l.date_fabrication, l.date_limite, l.statut, l.unite,
       coalesce(sum(m.quantite) filter (where m.type = 'production'), 0) as produit_qte,
       coalesce(sum(m.quantite) filter (where m.type = 'vente'), 0)      as vendu,
       coalesce(sum(m.quantite) filter (where m.type = 'offert'), 0)     as offert,
       coalesce(sum(m.quantite) filter (where m.type = 'perte'), 0)      as perdu,
       coalesce(sum(m.quantite) filter (where m.type = 'retrait'), 0)    as retire,
       coalesce(sum(m.quantite) filter (where m.type = 'correction'), 0) as corrige,
       coalesce(sum(case when m.type in ('production', 'correction') then m.quantite else -m.quantite end), 0) as disponible
from public.lots l
left join public.mouvements_stock m on m.lot_id = l.id
group by l.id;
grant select on public.stock_lots to authenticated;

create or replace function public.verifier_qr(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object(
      'trouve', true,
      'numero', l.numero,
      'unitaire', l.quantite_produite = 1,
      'statut', l.statut,
      'message', case when l.statut <> 'actif' then l.motif_statut end,
      'date_fabrication', l.date_fabrication,
      'date_limite', l.date_limite,
      'type_date', l.type_date,
      'depasse', l.date_limite < (now() at time zone 'Africa/Porto-Novo')::date,
      'infos', l.infos_publiques,
      'conservation', l.conservation,
      'produit', jsonb_build_object(
        'nom', l.nom_produit, 'description', l.description,
        'contenance', l.contenance, 'unite', l.unite_contenance,
        'ingredients', l.ingredients, 'allergenes', l.allergenes, 'photo', l.photo_url))
    from public.lots l
    where l.code_qr = upper(trim(coalesce(p_code, '')))
    limit 1), jsonb_build_object('trouve', false))
$$;
grant execute on function public.verifier_qr(text) to anon, authenticated;

-- Photos : envoi autorisé à ceux qui créent des lots
drop policy if exists "photos admin ins" on storage.objects;
drop policy if exists "photos admin upd" on storage.objects;
create policy "photos admin ins" on storage.objects for insert to authenticated
  with check (bucket_id = 'produits' and public.mon_role() in ('admin', 'production'));
create policy "photos admin upd" on storage.objects for update to authenticated
  using (bucket_id = 'produits' and public.mon_role() in ('admin', 'production'));
