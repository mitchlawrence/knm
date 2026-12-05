CREATE SEQUENCE IF NOT EXISTS outdoor_visit_number_seq START 1;

SELECT setval(
  'outdoor_visit_number_seq',
  COALESCE(MAX(SUBSTRING(visit_number FROM 5)::BIGINT), 0) + 1,
  false
)
FROM outdoor_visits;
