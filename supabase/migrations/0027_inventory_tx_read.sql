-- The stock ledger read was calling public.is_admin() and the other public helpers.
-- Signed-in users cannot execute those, so every inventory_tx select failed
-- (SQLSTATE 42501) even after a successful write.
-- Same rule as 0019, using the private helpers the policies are allowed to call.
-- Not applied to the hosted project by this file.
--
-- Other live policies still call the public helpers and are not stock reads,
-- so they are left alone: charge_edits (charge_edits_admin, charge_edits_select)
-- and schedule_overrides (schedule_overrides_admin, schedule_overrides_select).

drop policy if exists tx_select on public.inventory_tx;

create policy tx_select on public.inventory_tx
  for select to authenticated
  using (
    private.is_admin()
    or (
      private.is_active()
      and is_sandbox = private.in_practice()
      and (
        location = 'dupont'
        or person_id = private.current_person_id()
        or (site_id is not null and private.can_see_site(site_id))
      )
    )
  );
