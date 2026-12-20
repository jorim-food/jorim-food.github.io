-- Un QR code unique par lot (une bouteille produite seule = un lot de quantité 1).
-- Le QR contient https://jorim-food.github.io/?q=<code_qr> ; le code est aléatoire
-- (impossible à deviner) et figé à vie.
create extension if not exists pgcrypto with schema extensions;

create or replace function public.nouveau_code_qr() returns text
language sql volatile as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (get_byte(b, i) % 32) + 1, 1), '')
  from extensions.gen_random_bytes(10) b, generate_series(0, 9) i
$$;

alter table public.lots add column if not exists code_qr text;
update public.lots set code_qr = public.nouveau_code_qr() where code_qr is null;
alter table public.lots alter column code_qr set default public.nouveau_code_qr();
alter table public.lots alter column code_qr set not null;
do $$ begin
  alter table public.lots add constraint lots_code_qr_unique unique (code_qr);
exception when duplicate_table or duplicate_object then null; end $$;

-- Le code QR ne peut jamais changer (les étiquettes imprimées en dépendent)
create or replace function public.lots_avant_update() returns trigger
language plpgsql as $$
begin
  if new.numero <> old.numero then raise exception 'Le numéro de lot ne peut pas être modifié'; end if;
  if new.code_qr <> old.code_qr then raise exception 'Le code QR d''un lot ne peut pas être modifié'; end if;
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

-- Recherche publique par code QR (remplace la saisie du numéro de lot)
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
      'conservation', coalesce(nullif(l.conservation, ''), p.conservation),
      'produit', jsonb_build_object(
        'nom', p.nom, 'reference', p.reference, 'description', p.description,
        'contenance', p.contenance, 'unite', p.unite_contenance,
        'ingredients', p.ingredients, 'allergenes', p.allergenes, 'photo', p.photo_url))
    from public.lots l join public.produits p on p.id = l.produit_id
    where l.code_qr = upper(trim(coalesce(p_code, '')))
    limit 1), jsonb_build_object('trouve', false))
$$;

-- La saisie manuelle du numéro n'est plus publique
revoke execute on function public.verifier_lot(text) from anon;
grant execute on function public.verifier_lot(text) to authenticated;
revoke execute on function public.nouveau_code_qr() from anon, public;
grant execute on function public.nouveau_code_qr() to authenticated;
grant execute on function public.verifier_qr(text) to anon, authenticated;
