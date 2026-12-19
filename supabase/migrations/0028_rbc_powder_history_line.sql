-- Remove one sentence from the RBC powder-clean step.
-- Sinai and UofT already lost it in 0022. Nothing else in the checklist changes.
-- Not applied to the hosted project by this file.

update public.checklist_items
set details = replace(details, ' Do not delete history for past matcha rows.', '')
where details like '%Do not delete history for past matcha rows.%';

update public.service_sessions
set checklist_snapshot = replace(checklist_snapshot::text, ' Do not delete history for past matcha rows.', '')::jsonb
where checklist_snapshot::text like '%Do not delete history for past matcha rows.%';
