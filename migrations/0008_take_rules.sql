-- How to take each medicine: a list of rule codes (with_food, empty_stomach, no_dairy...).
ALTER TABLE meds ADD COLUMN take_rules TEXT;
