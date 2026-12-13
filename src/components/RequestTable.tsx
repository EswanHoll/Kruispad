import { Link } from "react-router-dom";
import { formatSast, formatZar } from "@/lib/format";
import { PAYMENT_TYPE_LABELS, type PaymentRequest } from "@/lib/types";
import { StatusBadge } from "./StatusBadge";

export function RequestTable({ rows }: { rows: PaymentRequest[] }) {
  if (rows.length === 0) {
    return <p className="panel">No requests in this view.</p>;
  }

  return (
    <div className="request-list rise">
      {/* Desktop / tablet: full table */}
      <div className="panel request-table-desktop">
        <table className="table">
          <thead>
            <tr>
              <th>Beneficiary</th>
              <th>Type</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Updated</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <strong>{row.beneficiary_name || "—"}</strong>
                </td>
                <td>{PAYMENT_TYPE_LABELS[row.payment_type]}</td>
                <td className="tabular-num">{formatZar(Number(row.amount))}</td>
                <td>
                  <StatusBadge status={row.status} />
                </td>
                <td>{formatSast(row.updated_at)}</td>
                <td>
                  <Link className="btn btn-ghost" to={`/requests/${row.id}`}>
                    Open
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile (<640px): stacked cards — no squeezed columns */}
      <ul className="request-card-list">
        {rows.map((row) => (
          <li key={row.id} className="panel request-card">
            <div className="request-card-head">
              <strong className="request-card-title">{row.beneficiary_name || "—"}</strong>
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
            <Link className="btn btn-ghost request-card-open" to={`/requests/${row.id}`}>
              Open
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
