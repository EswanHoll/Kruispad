import { Link, useNavigate } from "react-router-dom";
import { formatSast, formatZar } from "@/lib/format";
import {
  formatBeneficiaryLabel,
  isBeneficiaryEmpty,
  shouldIgnoreRowNavigateClick,
} from "@/lib/labels";
import { PAYMENT_TYPE_LABELS, type PaymentRequest } from "@/lib/types";
import { StatusBadge } from "./StatusBadge";

function requestPath(id: string): string {
  return `/requests/${id}`;
}

function selectionIsCollapsed(): boolean {
  if (typeof window === "undefined") return true;
  const selection = window.getSelection();
  return !selection || selection.isCollapsed;
}

export function RequestTable({ rows }: { rows: PaymentRequest[] }) {
  const navigate = useNavigate();

  if (rows.length === 0) {
    return <p className="panel">No requests in this view.</p>;
  }

  const openRequest = (id: string) => {
    navigate(requestPath(id));
  };

  const onRowActivate = (id: string, event: { target: EventTarget | null }) => {
    if (
      shouldIgnoreRowNavigateClick({
        target: event.target,
        selectionCollapsed: selectionIsCollapsed(),
      })
    ) {
      return;
    }
    openRequest(id);
  };

  return (
    <div className="request-list rise">
      {/* Desktop / tablet: full table */}
      <div className="panel request-table-desktop">
        <table className="table">
          <thead>
            <tr>
              <th className="request-table-open-col">
                <span className="sr-only">Open</span>
              </th>
              <th>Beneficiary</th>
              <th>Type</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const beneficiary = formatBeneficiaryLabel(row.beneficiary_name);
              const beneficiaryEmpty = isBeneficiaryEmpty(row.beneficiary_name);
              return (
                <tr
                  key={row.id}
                  className="request-table-row"
                  onClick={(event) => onRowActivate(row.id, event)}
                >
                  <td className="request-table-open-col">
                    <Link className="btn btn-ghost" to={requestPath(row.id)}>
                      Open
                    </Link>
                  </td>
                  <td>
                    <strong className={beneficiaryEmpty ? "muted-empty" : undefined}>
                      {beneficiary}
                    </strong>
                  </td>
                  <td>{PAYMENT_TYPE_LABELS[row.payment_type]}</td>
                  <td className="tabular-num">{formatZar(Number(row.amount))}</td>
                  <td>
                    <StatusBadge status={row.status} />
                  </td>
                  <td>{formatSast(row.updated_at)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Mobile (<640px): stacked cards */}
      <ul className="request-card-list">
        {rows.map((row) => {
          const beneficiary = formatBeneficiaryLabel(row.beneficiary_name);
          const beneficiaryEmpty = isBeneficiaryEmpty(row.beneficiary_name);
          return (
            <li
              key={row.id}
              className="panel request-card request-card-clickable"
              onClick={(event) => onRowActivate(row.id, event)}
            >
              <div className="request-card-head">
                <strong
                  className={`request-card-title${beneficiaryEmpty ? " muted-empty" : ""}`}
                >
                  {beneficiary}
                </strong>
                <StatusBadge status={row.status} />
              </div>
              <dl className="request-card-meta">
                <div>
                  <dt>Type</dt>
                  <dd>{PAYMENT_TYPE_LABELS[row.payment_type]}</dd>
                </div>
                <div>
                  <dt>Amount</dt>
                  <dd className="tabular-num">{formatZar(Number(row.amount))}</dd>
                </div>
                <div>
                  <dt>Updated</dt>
                  <dd>{formatSast(row.updated_at)}</dd>
                </div>
              </dl>
              <Link className="btn btn-ghost request-card-open" to={requestPath(row.id)}>
                Open
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
