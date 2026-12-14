# Sterling weekly payroll

Sterling files one finished Monday–Sunday week at a time for KioskOps. The feed is read-only. It does not know sheet cell positions. This document is the cell map.

Do not put a secret, a workbook id, or a personal address in this file. The export token lives in Sterling’s private settings and as the Supabase function secret `PAYROLL_EXPORT_TOKEN`. The service-role key stays inside Supabase. Sterling never receives it.

## Which week

Use America/Toronto. Pull the last Monday–Sunday week that has already ended. On a Monday, that is the week that ended yesterday. Never pull the week still in progress.

The first week this method files is Monday 7 Dec 2026 through Sunday 13 Dec 2026. The feed rejects any earlier Monday and any date that is not a Monday.

Skip a person with no lines and no pending time change. If `ok` is false, do not create tabs and do not update the Running Total. Report `blockers` and `flags`. If `has_pending_time_changes` is true, stop and report those requests. Do not file a line whose `status` is `pending_time_change`.

A missing paper or photo receipt does not block. Those reimbursements are included.

## How to read the feed

`POST` the payroll export function with:

- Header `Authorization: Bearer` and the export token
- JSON body `{ "week_start": "2026-12-07" }`

The response is JSON:

- `week_start`, `week_end` as `YYYY-MM-DD`
- `has_pending_time_changes`: true when any visit in the week still has a waiting time-change request
- `pending_time_change_count`: how many of those requests there are
- `limits`: 12 labour, 9 pickups, 5 reimbursements
- `people[]`:
  - `full_name` only. No phone and no address.
  - `hourly_rate` for this week, or null
  - `ok`
  - `flags`: `no_hourly_rate`, `mixed_rates`, `trip_rate_mismatch`, `unpaired_milk_supplies`
  - `blockers[]` with `code` and `message`
  - `pending_time_changes[]`: each waiting request for that person this week. `id` is the request. `session_id` matches the labour line `source_id` when that visit is in the feed. Also `service_date`, `kiosk`, `current_start`, `current_end`, `requested_start`, `requested_end`, and `status` (`pending`).
  - `lines[]` in paste order. `line_number` starts at 1 inside each section. `status` is `ready` or `pending_time_change`.
  - `totals`: `labour_hours`, `labour_pay`, `pickup_pay`, `reimbursements`, `grand_total`

`labour_pay` is the sum of each line's `round(hours × rate, 2)`. Forty minutes is 0.67 hours, and 0.67 × $28 is $18.76. The week total is that sum, so it matches adding the labour lines. It is null when labour exists and there is no single rate. `pickup_pay` uses the template flats: $10 for each Milk Run and $12 for each Warehouse Pick Up. `reimbursements` is the sum of Supplies amounts, each already in cents. `grand_total` is labour pay plus pickup pay plus reimbursements.

Line rules:

- Labour item is exactly `Mt.Sinai Servicing`, `U of T Servicing`, or `Bud Stage`. Hours are two decimals. Two visits at the same kiosk on the same day are two lines.
- Pickup item is exactly `Milk Run` or `Warehouse Pick Up`. Quantity is 1. A milk run is one line even when it names several kiosks.
- A milk run also has a Supplies line for the milk cost. Every reimbursement item is `Supplies`.
- Every Supplies line needs a Milk Run on that same date for that tech, and every Milk Run needs a Supplies line on that same date. Warehouse Pick Up does not need a Supplies line. A date with one side and not the other sets `ok` to false, adds the flag `unpaired_milk_supplies`, and lists `unpaired_supplies` or `unpaired_milk` with the date. Do not file until that is fixed. Two Supplies lines and one Milk Run on the same date are paired. The check is by date, not by matching amounts.
- `trip_rate_mismatch` means a logged trip was not stored at $10 or $12. The sheet still pays the flat. Do not change the sheet rate. Report the flag. It does not by itself set `ok` to false.

## Workbooks and tab names

Each tech has their own workbook. The workbook id and the tab prefix live in Sterling’s private settings, not here. Existing receipt tabs look like `PDM - Receipt N` and invoice tabs like `PDM - Invoice N`.

`N` is one more than the last invoice number on that workbook’s Running Total, not one more than the highest tab name. The receipt and the invoice for a week use the same `N`.

Duplicate the template tab twice. The template is the receipt layout. If a receipt tab already has this Monday in Start date (E5), stop. Do not create a second pair.

## What to write

Same grid on the receipt tab and the invoice tab. Paste values. Do not write formula columns.

The only column F cell Sterling sets is F2, the title. Do not edit any other F or G cell. Do not edit total rows, G48, or C50.

| Cell | Receipt | Invoice |
|---|---|---|
| F2 | `RECEIPT` | `INVOICE` |
| E3 | Invoice number `N` | Same `N` |
| E4 | Short month of the Sunday (`Dec`) | Same |
| E5 | Monday `week_start` | Same |
| E6 | Sunday `week_end` | Same |
| E7 | `Kiosk Labour` | `Kiosk Labour` |
| E8 | `full_name` | `Certain Ventures` |
| B5 | Leave the template company block | `full_name` |

Leave E9, E10, and B6:B9 as the template has them. Do not invent a phone or an address.

Paste `lines` whose `status` is `ready` into B:D only, in `line_number` order. `line_number` 1 is the first row of that block. Do not paste a line whose `status` is `pending_time_change`. That visit is not in `totals`.

| Section | Rows | B | C | D |
|---|---|---|---|---|
| Labour | 14–25 (12 slots) | Item label | Date | Hours, two decimals |
| Pickups | 28–36 (9 slots) | `Milk Run` or `Warehouse Pick Up` | Date | `1` |
| Reimbursements | 41–45 (5 slots) | `Supplies` | Date | Amount |

Dates are `YYYY-MM-DD`. The columns are already date-formatted.

Leave these formulas alone:

- Labour F is `=IF(D="","",<rate>)` and G is the line total. The rate number is per workbook. One workbook uses 28. Another tech may be 27. Read the number in that formula and compare it to `hourly_rate`. If they differ, stop and report. Do not change the formula.
- Labour Total row 26: hours in D26, dollars in G26.
- Pickup F and G are formulas. Pick Up Total row 37: count in D37, dollars in G37.
- Reimbursement G is a formula. Reimbursements Total is G46.
- TOTAL G48 is `SUM(G26,G37,G46)`.
- eTransfer confirmation is C50. Leave it blank.

## After the formulas calculate

Cross-check the receipt tab against the feed. Do this before the Running Total. If any check fails, do not update the Running Total.

- D26 equals `totals.labour_hours`
- G26 equals `totals.labour_pay`
- G37 equals `totals.pickup_pay`
- G46 equals `totals.reimbursements`
- G48 equals `totals.grand_total`
- The rate number in the labour F formula equals `hourly_rate`

Use the receipt tab only. Do not also add the invoice tab, or the week is counted twice.

## Running Total

Add one row. Leave older rows as they are.

| Column | Value |
|---|---|
| Invoice Date | Sunday `week_end` |
| Invoice | `N` |
| Number of Hours | Receipt D26 |
| $/HR | `hourly_rate` |
| Total Wage | Receipt G26 |
| RB | Receipt G46 |
| RB Wage | Receipt G37 |
| Other | Blank |
| Total | Receipt G48 |
| Etransfer Confirmation | Blank |

## When not to file

`ok` is false, and Sterling reports the blockers, when any of these are true:

- A visit in the week is still open
- A completed visit has no usable start and end
- A kiosk is not Sinai, UofT, or RBC
- Ready labour lines are more than 12
- Ready pickup lines are more than 9
- Ready reimbursement lines are more than 5
- Labour hours exist and there is no single hourly rate (`no_hourly_rate` or `mixed_rates`)
- A Supplies line has no Milk Run on that date, or a Milk Run has no Supplies line on that date
- A time-change request for a visit in the week is still `pending` (`pending_time_change`)

A pending request is one row in `time_corrections` with status `pending`. Report `has_pending_time_changes`, `pending_time_change_count`, and each person's `pending_time_changes`. Name the request `id`, the date, the kiosk, the current times, and the requested times. Do not file that visit. An approved request is already written onto the visit, so the line times are the approved ones and the request is not listed. A rejected request changes nothing and is not listed. A request on a visit outside this week is not listed.

Do not spill lines into a total row or the next block. Do not create a second invoice for the overflow. Report the counts and stop.

## First run, week of 7–13 Dec 2026

The new app is not live yet. For this week the feed will be missing Monday 7 Dec and probably Tuesday 8 Dec. That is expected. Do not treat the missing days as an error, and do not refuse the week because those days are absent.

Ask Kajsa for the visits, pickups, and reimbursements for those days before treating a tech as having nothing to file. Add what she gives you by hand on both tabs, in the same columns as the feed lines. Then check the totals with her before filing and before touching the Running Total. The automatic cross-check against `totals` applies from the next week. This week the sheet will not match the feed alone, because of her added lines.

On top of the feed, and on top of those missing days, Peter's invoice 49 for this same week gets three pickup lines carried over from invoice 48. Paste them after the feed's pickup lines. Do not add Supplies lines for them. That milk was already paid on invoice 48.

| Item | Date | Qty | Flat |
|---|---|---|---|
| Milk Run | 2026-11-27 | 1 | $10 |
| Milk Run | 2026-11-29 | 1 | $10 |
| Warehouse Pick Up | 2026-11-29 | 1 | $12 |

That carry-over is $32. These dates are outside the week. They still use pickup slots. If the feed's pickup lines, Kajsa's 7–8 Dec lines, and these three together are more than 9, stop and report. Later weeks have no carry-over.
