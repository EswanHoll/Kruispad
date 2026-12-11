# Kruispad Payment Workflow

Kruispad Hazeldean (a church and NPO) records each payment it makes as a Payment Request that two people approve, Finance marks paid, and Admin files. The workflow records the steps. It does not move money.

## Language

**Payment Request**:
One proposed payment to a beneficiary, with its attachments, carried through the workflow from Drafted to Filed.
_Avoid_: Document, workflow (as a noun for one item), ticket

**Requestor**:
The person who creates and submits a Payment Request and may revise it after a decline.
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
The Role that files Paid requests, manages users and sees all requests. It has no approval or Finance powers.
_Avoid_: Elsje, Superuser

**Action Link**:
A signed, single-use link emailed to a Role holder that performs one workflow action without login. The link alone is accepted as proof of identity.
_Avoid_: Magic link (that is the Requestor sign-in), token URL

**Proof of Payment (POP)**:
The attachment Finance adds to show a Paid request was settled.
_Avoid_: Receipt, bank reference

**Audit Trail**:
The permanent record of every step on a Payment Request: who, what, when, channel and reason.
_Avoid_: Log, history

## States

**Drafted**: Editable by the Requestor, not yet submitted. A decline by any Approver or Finance returns the request here.
**Submitted**: Awaiting both Approval Lanes.
**Fully Approved**: Both Approval Lanes Approved. Awaiting Finance.
**Paid**: Finance has recorded payment and attached POP.
**Filed**: Admin has printed or filed the document. Final.
_Avoid_: Document Printed

## Rules

- Any decline, or any resubmit after a decline, resets both Approval Lanes. Earlier approvals stay in the Audit Trail.
- Both Approvers are always required. There is no delegate, override or skip.
- Admin never approves, declines or pays.

## Archive

**Rethink Archive**:
The exported record of payment requests made in Rethink Workflow before this app. It is kept as a backup and reference, and is not live data.
_Avoid_: Legacy data, imported history
