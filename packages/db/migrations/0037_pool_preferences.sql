-- recruit/1's generated preferences for a pool player (#96): the least wage per season they'll sign
-- for, the contract length they prefer and how much they want to start (0 any role to 1 must start).
-- Set once when the league's pool is generated, never edited; they hold until the player's first
-- contract. Players from before pools, and anyone already signed, have none: free agency then uses
-- the rating-derived terms (90% of the market wage, length by age).
alter table players add column preferences jsonb;
