-- Which session replaced a rotated one. It tells a lost reply (the replacement was never used) apart from a stolen
-- token. Existing sessions are untouched and stay valid.
ALTER TABLE sessions ADD COLUMN replaced_by UUID;
