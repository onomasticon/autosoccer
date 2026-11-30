-- A budget top-up (ledger/service.ts topUp): more budget for a season after its grant, recorded as
-- its own positive transaction with the operator's reason, so the ledger shows what was added and why.
alter table compute_transactions drop constraint if exists compute_transactions_kind_check;
alter table compute_transactions drop constraint if exists compute_transactions_check;
alter table compute_transactions add constraint compute_transactions_kind_check
  check (kind in ('grant', 'topup', 'reserve', 'release', 'charge'));
alter table compute_transactions add constraint compute_transactions_check check (
  (kind in ('grant', 'topup') and amount_micro_usd > 0) or
  (kind = 'reserve' and amount_micro_usd < 0) or
  (kind = 'release' and amount_micro_usd >= 0) or
  (kind = 'charge' and amount_micro_usd <= 0)
);
alter table compute_transactions add column memo text;
alter table compute_transactions add constraint compute_topup_memo check (kind <> 'topup' or coalesce(memo, '') <> '');
