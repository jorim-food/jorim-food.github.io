-- Suppression définitive d'un utilisateur par un administrateur.
-- Les lots, mouvements et l'historique qu'il a créés sont conservés (l'historique garde son e-mail).
create or replace function public.supprimer_utilisateur(p_id uuid)
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if public.mon_role() is distinct from 'admin' then
    raise exception 'Seul un administrateur peut supprimer un utilisateur.';
  end if;
  if p_id = auth.uid() then
    raise exception 'Vous ne pouvez pas supprimer votre propre compte.';
  end if;
  if not exists (select 1 from auth.users where id = p_id) then
    raise exception 'Utilisateur introuvable.';
  end if;
  delete from auth.users where id = p_id;
end $$;
revoke all on function public.supprimer_utilisateur(uuid) from public, anon;
grant execute on function public.supprimer_utilisateur(uuid) to authenticated;
