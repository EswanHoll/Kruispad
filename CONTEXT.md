# Kruispad Payment Workflow

Kruispad Hazeldean (a church and NPO) records each payment it makes as a Payment Request that two people approve and Finance marks paid (auto-filed). The workflow records the steps. It does not move money.

## Language

**Payment Request**:
One proposed payment to a beneficiary, with its attachments, carried through the workflow from Drafted to Filed.
_Avoid_: Document, workflow (as a noun for one item), ticket

**Requestor**:
A person who creates and submits a Payment Request and may revise it after a decline. Unlike the other Roles, many people can be Requestors.
_Avoid_: Initiator, Document Owner, submitter

**Role**:
A function in the workflow (Requestor, Approver 1, Approver 2, Finance, Admin) held by a person. Rules refer to roles, never to named people.
_Avoid_: Seat, approver_fred, approver_anton, Frikkie, Elsje (as role names)

**Approver 1 / Approver 2**:
The two Roles that each give an independent decision on a submitted Payment Request. Both must approve.
_Avoid_: Fred, Anton, first/second approver

**Approval Lane**:
One Approver's independent decision on a Payment Request: Pending, Approved or Declined.
_Avoid_: Approval status, fred_status

**Finance**:
The Role that records on the workflow that a Fully Approved request has been paid, or declines it. The payment itself happens outside the app.
_Avoid_: Frikkie, Payer, Treasurer

**Admin**:
The Role that manages users, cancels pre-Paid requests, and sees all requests. Filing is automatic when Finance marks Paid. Admin may also act as Requestor: create, amend, submit and resubmit a request. It has no approval or Finance powers.
_Avoid_: Elsje, Superuser

**Action Link**:
A signed, single-use link emailed to a Role holder that performs one workflow action without login. The link alone is accepted as proof of identity.
_Avoid_: Magic link (that is the Requestor sign-in), token URL

**Proof of Payment (POP)**:
The attachment Finance adds to show a Paid request was settled.
_Avoid_: Receipt, bank reference

**Invite**:
An Admin's record that lets one email address get a profile with one Role.
_Avoid_: Registration, onboarding

**Registration Request**:
A person's own request for access, which an Admin approves or declines and assigns a Role. Until approved, a signed-in registrant sees only a pending-onboarding landing page and has zero access to payment data.
_Avoid_: Signup, Viewer (retired)

**Pending Onboarding**:
The only screen a self-registered person may see before Admin approval: explains the app, that approval is pending, and to check in with Elsje (`admin@kruispadhazeldean.co.za`). No payment requests, amounts, attachments, Proof of Payment or Audit Trail.
_Avoid_: Viewer dashboard, guest mode

**Audit Trail**:
The permanent record of every step on a Payment Request: who, what, when, channel and reason.
_Avoid_: Log, history

## States

**Drafted**: Editable by the Requestor, not yet submitted. A decline by any Approver or Finance returns the request here.
**Submitted**: Awaiting both Approval Lanes.
**Fully Approved**: Both Approval Lanes Approved. Awaiting Finance.
**Paid**: Transient — Finance has recorded payment and attached POP; the same step auto-files.
**Filed**: Automatic on Paid (audit action `file_document`, channel `auto`). Final.
**Cancelled**: Withdrawn and will not be paid. Final, attachments kept.
_Avoid_: Document Printed

## Rules

- Any decline, or any resubmit after a decline, resets both Approval Lanes. Earlier approvals stay in the Audit Trail.
- Both Approvers are always required. There is no delegate, override or skip.
- Admin never approves, declines, pays, or files.
- Each Role has exactly one holder, except Requestor (many) and Admin. Active roles are Requestor, Approver 1, Approver 2, Finance and Admin only — Viewer is retired.
- Reassigning Approver 1, Approver 2 or Finance demotes the previous holder to Requestor.
- A person who holds Approver 1, Approver 2 or Finance cannot also be Requestor. Only Admin may combine Requestor with user management.
- Self-registration stays; unapproved accounts have zero data access (pending-onboarding landing only).
- Proof of Payment is required before a request can be marked Paid; Paid is one-way and auto-files to Filed in the same transaction.
- Finance acts through an Action Link that opens a page with a file upload for POP. Other roles act through Action Links without login.
- Cancelled is a final state: a Requestor may cancel while Drafted or Submitted, and Admin before Paid.
- A request waiting on Approvers or Finance gets reminders after 3 and 7 days. After 7 days Admin sees it as stuck. There is no Paid reminder stage.

## Archive

**Rethink Archive**:
The exported record of payment requests made in Rethink Workflow before this app, up to 27 Oct 2026. It is kept as a backup and reference, not live data. Whether to import it is decided later.
_Avoid_: Legacy data, imported history

**Rethink Gap**:
The roughly 30 requests processed in Rethink after 27 Oct 2026 that have no export. Admin saves the Filed documents from that period to the shared drive.
_Avoid_: Delta, missing records
