import type { ReactNode } from "react";
import { clsx } from "clsx";

/**
 * Body sans + tabular figures for monetary amounts and KPI/metric counts.
 * Keeps Baskervville display font off financial numbers.
 */
export function TabularNum({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <span className={clsx("tabular-num", className)}>{children}</span>;
}
