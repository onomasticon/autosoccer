-- A season run "as soon as ready" (operator choice, e.g. a new league's inaugural season): each
-- round starts this many minutes after the previous round's last match, instead of on the calendar's
-- slots, and the market windows feeding a round open as soon as it is next. Null: calendar pace.
alter table seasons add column asap_gap_minutes int check (asap_gap_minutes between 0 and 1440);
