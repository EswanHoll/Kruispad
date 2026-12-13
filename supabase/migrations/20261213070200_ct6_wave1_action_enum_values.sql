-- CT-9/CT-10 / CT-6 Wave 1: add renamed workflow_action enum values (standalone txn).
-- Postgres 55P04: must commit before 20261213070300_* uses these values.

alter type kruispad.workflow_action add value if not exists 'approver_1_approve';
alter type kruispad.workflow_action add value if not exists 'approver_1_decline';
alter type kruispad.workflow_action add value if not exists 'approver_2_approve';
alter type kruispad.workflow_action add value if not exists 'approver_2_decline';
alter type kruispad.workflow_action add value if not exists 'file_document';
alter type kruispad.workflow_action add value if not exists 'cancel_request';
