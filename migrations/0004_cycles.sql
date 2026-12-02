-- Treatment cycles (e.g. 21 days on, 7 off, counted from day 1) and one-time breaks.
ALTER TABLE meds ADD COLUMN cycle_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE meds ADD COLUMN cycle_off INTEGER NOT NULL DEFAULT 0;
ALTER TABLE meds ADD COLUMN cycle_start TEXT;
ALTER TABLE meds ADD COLUMN break_from TEXT;
ALTER TABLE meds ADD COLUMN break_to TEXT;
