-- When a transfer window's current phase began (transfers/window.ts): a transfer/2 fee window's phase
-- stays open for a minimum time even once every club has answered (TRANSFER_2.fees.minPhaseHours), so
-- a failed decision can be retried and the market doesn't close minutes after it opens.
alter table transfer_windows add column phase_started_at timestamptz;
update transfer_windows set phase_started_at = opens_at;
alter table transfer_windows alter column phase_started_at set not null;
alter table transfer_windows alter column phase_started_at set default now();
