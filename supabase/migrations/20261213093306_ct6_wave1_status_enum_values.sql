-- CT-10 / CT-6 Wave 1: add Filed + Cancelled status enum values (standalone txn).
-- Postgres 55P04: must commit before 20261213070300_* uses these values.

alter type kruispad.request_status add value if not exists 'filed';
alter type kruispad.request_status add value if not exists 'cancelled';
