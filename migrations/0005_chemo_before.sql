-- Medicines taken a set number of minutes before each chemo appointment (e.g. premeds).
ALTER TABLE meds ADD COLUMN chemo_before INTEGER;
