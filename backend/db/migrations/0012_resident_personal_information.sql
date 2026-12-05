ALTER TABLE admissions
  ADD COLUMN estimated_age SMALLINT;

ALTER TABLE residents
  ADD COLUMN estimated_age SMALLINT;

ALTER TABLE admissions
  ADD CONSTRAINT admissions_estimated_age_check
  CHECK (estimated_age IS NULL OR estimated_age BETWEEN 1 AND 130);

ALTER TABLE residents
  ADD CONSTRAINT residents_estimated_age_check
  CHECK (estimated_age IS NULL OR estimated_age BETWEEN 1 AND 130);
