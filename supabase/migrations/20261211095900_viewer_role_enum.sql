-- CT-5: add viewer to app_role in its own transaction.
-- Postgres rejects using a newly added enum value in the same transaction that
-- adds it (55P04). Apply this migration before 20261211100000_*.

ALTER TYPE kruispad.app_role ADD VALUE IF NOT EXISTS 'viewer';
