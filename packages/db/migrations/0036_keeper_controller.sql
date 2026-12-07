-- Controller 3.1 (packages/sim-adapter/src/controllers/tactical-control-3.1.js): a keeper that
-- defends shots from any distance. A season plays it from this round on (match requests carry
-- config.controller = '3.1'); null keeps controller 3.0 throughout, so every season already under
-- way plays on as it started until an operator picks a round. New seasons start on it (round 1).
alter table seasons add column controller_from_round int check (controller_from_round >= 1);
