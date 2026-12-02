-- A scheduled medicine or premed that can also be taken as needed (extra doses).
ALTER TABLE meds ADD COLUMN also_prn INTEGER NOT NULL DEFAULT 0;
