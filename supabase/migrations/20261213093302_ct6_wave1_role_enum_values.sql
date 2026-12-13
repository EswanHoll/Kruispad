-- CT-9 / CT-6 Wave 1: add renamed role enum values in a standalone transaction.
-- Postgres 55P04: ALTER TYPE ... ADD VALUE cannot run in the same transaction as
-- uses of the new value. Apply this file before 20261213070300_*.

alter type kruispad.app_role add value if not exists 'requestor';
alter type kruispad.app_role add value if not exists 'approver_1';
alter type kruispad.app_role add value if not exists 'approver_2';
