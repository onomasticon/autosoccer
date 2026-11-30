-- Transfer fees in transfer/2 seasons (transfers/window.ts): a fee window between clubs, after the
-- preseason market window. A seller may accept a bid, refuse it outright (status 'rejected': not for
-- sale at any price) or counter with its own fee; the bidding club then accepts the counter (the deal
-- goes through at the counter fee) or walks away ('withdrawn').
alter table transfer_windows drop constraint if exists transfer_windows_phase_check;
alter table transfer_windows add constraint transfer_windows_phase_check
  check (phase in ('listing', 'bidding', 'replying', 'answering', 'closed'));

alter table transfer_bids drop constraint if exists transfer_bids_status_check;
alter table transfer_bids add constraint transfer_bids_status_check
  check (status in ('pending', 'accepted', 'rejected', 'countered', 'withdrawn', 'lapsed', 'outbid', 'completed', 'failed'));
alter table transfer_bids add column counter_fee bigint check (counter_fee > 0);
-- The fee the deal settles at: the bid, or the counter the buyer accepted.
alter table transfer_bids add column agreed_fee bigint check (agreed_fee > 0);
alter table transfer_bids add column buyer_answer text;
alter table transfer_bids add column buyer_answer_run_id uuid references agent_runs(id) on delete set null;
alter table transfer_bids add constraint transfer_bids_counter_check check (status <> 'countered' or counter_fee is not null);
