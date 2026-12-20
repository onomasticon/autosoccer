-- speech/1 (#204): a podcast excerpt or watchalong thread read aloud by an AI voice. The audio is
-- the post's own text, checked against the voice's transcript; the file lives in the replay store.
alter table posts add column audio jsonb;
