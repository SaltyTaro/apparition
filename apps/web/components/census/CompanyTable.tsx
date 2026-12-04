"use client";

// CompanyTable: the Census_Page company table (Requirements 16.2, 16.7).
//
// Client sorting by company, provider, postings, median age and percent over 90 days. Each sort
// control is a <button> inside its column header; the active header carries `aria-sort`. Unknown
// values (no median age, no share over 90 days) read "unknown" and always sort last, whichever
// way the column runs. Every row cites its board feed with a SourceLink (`boardSourceUrl` at
// `retrievedAt`).
//
// Rows arrive already masked on the server in Mask_Mode; the company link `href` already keeps
// `mask=1`. Styles: `.census-table*` in styles/census.css.

import Link from "next/link";
import { useMemo, useState } from "react";
import type { CensusCompanyRowView } from "../../lib/view-models";
import { SourceLink } from "../SourceLink";

export type CensusSortKey = "company" | "provider" | "postings" | "medianAge" | "pctOver90";
export type SortDirection = "ascending" | "descending";

export interface CensusSort {
  key: CensusSortKey;
  direction: SortDirection;
}

export interface CompanyTableProps {
  rows: readonly CensusCompanyRowView[];
  /** Starting sort. Default: postings, descending. */
  initialSort?: CensusSort;
}

interface Column {
  key: CensusSortKey;
  label: string;
  /** Direction used when the column is first chosen. */
  firstDirection: SortDirection;
  numeric: boolean;
}

const COLUMNS: readonly Column[] = [
  { key: "company", label: "Company", firstDirection: "ascending", numeric: false },
  { key: "provider", label: "Board", firstDirection: "ascending", numeric: false },
  { key: "postings", label: "Postings", firstDirection: "descending", numeric: true },
  { key: "medianAge", label: "Median age", firstDirection: "descending", numeric: true },
  { key: "pctOver90", label: "Open over 90 days", firstDirection: "descending", numeric: true },
];

const DEFAULT_SORT: CensusSort = { key: "postings", direction: "descending" };

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
const count = new Intl.NumberFormat("en-US");

function sortValue(row: CensusCompanyRowView, key: CensusSortKey): string | number | undefined {
  switch (key) {
    case "company":
      return row.company;
    case "provider":
      return row.providerLabel;
    case "postings":
      return row.postings;
    case "medianAge":
      return row.medianAgeDays;
    case "pctOver90":
      return row.pctOver90Days;
  }
}

/** A sorted copy of `rows`. Unknown values go last in both directions; ties fall back to company. */
export function sortCensusRows(
  rows: readonly CensusCompanyRowView[],
  sort: CensusSort,
): CensusCompanyRowView[] {
  const sign = sort.direction === "ascending" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = sortValue(a, sort.key);
    const vb = sortValue(b, sort.key);
    if (va === undefined || vb === undefined) {
      if (va !== vb) return va === undefined ? 1 : -1;
    } else {
      const d =
        typeof va === "number" && typeof vb === "number" ? va - vb : collator.compare(String(va), String(vb));
      if (d !== 0) return d * sign;
    }
    return collator.compare(a.company, b.company) || collator.compare(a.key, b.key);
  });
}

export function CompanyTable({ rows, initialSort = DEFAULT_SORT }: CompanyTableProps) {
  const [sort, setSort] = useState<CensusSort>(initialSort);
  const sorted = useMemo(() => sortCensusRows(rows, sort), [rows, sort]);

  const choose = (column: Column): void => {
    setSort((current) =>
      current.key === column.key
        ? { key: column.key, direction: current.direction === "ascending" ? "descending" : "ascending" }
        : { key: column.key, direction: column.firstDirection },
    );
  };

  if (rows.length === 0) {
    return <p className="census-table__none">No company rows with a cited source in this edition.</p>;
  }

  const active = COLUMNS.find((c) => c.key === sort.key);

  return (
    <div className="census-table-wrap" role="region" aria-labelledby="census-table-caption" tabIndex={0}>
      <table className="census-table">
        <caption id="census-table-caption" className="census-table__caption">
          Every board we counted
          <span className="census-table__sorted">
            {" "}
            Sorted by {active?.label.toLowerCase() ?? "postings"}, {sort.direction}.
          </span>
        </caption>
        <thead>
          <tr>
            {COLUMNS.map((column) => {
              const isActive = column.key === sort.key;
              return (
                <th
                  key={column.key}
                  scope="col"
                  className={column.numeric ? "census-table__th census-table__th--num" : "census-table__th"}
                  aria-sort={isActive ? sort.direction : undefined}
                >
                  <button
                    type="button"
                    className="census-sort"
                    data-active={isActive}
                    onClick={() => choose(column)}
                  >
                    <span className="census-sort__label">{column.label}</span>
                    <span className="census-sort__mark" aria-hidden="true" data-direction={isActive ? sort.direction : "none"} />
                  </button>
                </th>
              );
            })}
            <th scope="col" className="census-table__th census-table__th--source">
              Record
            </th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr key={row.key} className="census-table__row">
              <th scope="row" className="census-table__company">
                <Link href={row.href} className="census-table__link">
                  {row.company}
                </Link>
              </th>
              <td className="census-table__provider" data-provider={row.provider}>
                {row.providerLabel}
              </td>
              <td className="census-table__num">{count.format(row.postings)}</td>
              <td className="census-table__num" data-known={row.medianAgeDays !== undefined}>
                {row.medianAgeText}
              </td>
              <td className="census-table__num" data-known={row.pctOver90Days !== undefined}>
                {row.pctOver90Text}
              </td>
              <td className="census-table__source">
                <SourceLink source={row.source} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default CompanyTable;
