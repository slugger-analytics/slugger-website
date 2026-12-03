"use client";

import React from "react";
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { ArrowDown, ArrowDownRight, ArrowUp, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown, Minus } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/app/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/app/components/ui/table";
import type {
  AccountSortKey,
  ActivityAccount,
  ActivityBucket,
  ActivityEvent,
  ActivitySummary,
  EventSortKey,
  Sort,
} from "@/api/activity";
import {
  bucketLabel,
  fullTime,
  percentChange,
  relativeTime,
  seatName,
} from "@/lib/activityFormat";
import { cn } from "@/lib/utils";

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

export const COLORS = {
  signIns: "#384e93", // alpbBlue
  signUps: "#4bb252", // alpbGreen
};

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string; title?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap max-w-full rounded-lg bg-gray-100 p-1">
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={selected}
            title={option.title}
            onClick={() => onChange(option.id)}
            className={cn(
              "px-3 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap",
              selected ? "bg-white text-alpbBlue shadow-sm" : "text-gray-600 hover:text-gray-900",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function FilterLabel({ children }: { children: React.ReactNode }) {
  return <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">{children}</span>;
}

export function SeatPicker({
  seats,
  selected,
  onChange,
}: {
  seats: string[];
  selected: string[];
  onChange: (seats: string[]) => void;
}) {
  const label =
    selected.length === 0
      ? "All account types"
      : selected.length === 1
        ? seatName(selected[0])
        : `${selected.length} account types`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex h-9 min-w-[180px] items-center justify-between gap-2 rounded-md border bg-white px-3 text-sm shadow-sm",
            selected.length ? "border-alpbBlue text-alpbBlue font-medium" : "border-gray-200 text-gray-700",
          )}
        >
          {label}
          <ChevronDown size={14} className="opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>Show account types</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {seats.map((seat) => (
          <DropdownMenuCheckboxItem
            key={seat}
            checked={selected.includes(seat)}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) =>
              onChange(checked ? [...selected, seat] : selected.filter((s) => s !== seat))
            }
          >
            {seatName(seat)}
          </DropdownMenuCheckboxItem>
        ))}
        {selected.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onChange([])}>Show all account types</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ---------------------------------------------------------------------------
// KPI tiles
// ---------------------------------------------------------------------------

function Change({ current, previous }: { current: number; previous: number }) {
  const change = percentChange(current, previous);
  if (change === null) {
    return <span className="text-xs text-gray-500">New this period</span>;
  }
  const Icon = change > 0 ? ArrowUpRight : change < 0 ? ArrowDownRight : Minus;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-medium",
        change > 0 ? "text-alpbGreen" : change < 0 ? "text-alpbRed" : "text-gray-500",
      )}
      title={`Previous period: ${previous.toLocaleString()}`}
    >
      <Icon size={13} />
      {change === 0 ? "No change" : `${Math.abs(change)}%`}
      <span className="font-normal text-gray-500 ml-1">vs previous period</span>
    </span>
  );
}

export function KpiTile({
  icon,
  label,
  value,
  hint,
  previous,
  loading,
}: {
  icon: React.ReactNode;
  label: string;
  value: number | undefined;
  hint?: React.ReactNode;
  previous?: number;
  loading: boolean;
}) {
  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 flex flex-col gap-2">
      <div className="flex items-center gap-2 text-sm font-medium text-gray-600">
        {icon}
        {label}
      </div>
      {loading || value === undefined ? (
        <div className="h-9 w-20 rounded bg-gray-100 animate-pulse" />
      ) : (
        <p className="text-3xl font-bold text-gray-900 tabular-nums">{value.toLocaleString()}</p>
      )}
      <div className="min-h-[18px]">
        {!loading && value !== undefined && previous !== undefined ? (
          <Change current={value} previous={previous} />
        ) : (
          hint && <span className="text-xs text-gray-500">{hint}</span>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chart
// ---------------------------------------------------------------------------

export function ActivityChart({
  summary,
  dataKey,
  name,
  color,
  emptyText,
}: {
  summary: ActivitySummary | null;
  dataKey: "signIns" | "activeUsers" | "signUps";
  name: string;
  color: string;
  emptyText: string;
}) {
  const bucket: ActivityBucket = summary?.range.bucket ?? "day";
  const data = summary?.series ?? [];
  const empty = data.every((row) => row[dataKey] === 0);
  const gradientId = `fill-${dataKey}`;

  return (
    <div className="relative h-[260px]">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.25} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="#eef0f4" />
          <XAxis
            dataKey="bucket"
            tickFormatter={(value: string) => bucketLabel(value, bucket)}
            tick={{ fontSize: 12, fill: "#6b7280" }}
            tickLine={false}
            axisLine={{ stroke: "#e5e7eb" }}
            minTickGap={24}
          />
          <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: "#6b7280" }} tickLine={false} axisLine={false} />
          <Tooltip
            labelFormatter={(value: string) => bucketLabel(value, bucket, true)}
            contentStyle={{ borderRadius: 12, borderColor: "#e5e7eb", fontSize: 13 }}
            cursor={{ stroke: "#d1d5db", strokeDasharray: "3 3" }}
          />
          <Area
            type="monotone"
            dataKey={dataKey}
            name={name}
            stroke={color}
            strokeWidth={2}
            fill={`url(#${gradientId})`}
            dot={data.length <= 31 ? { r: 2.5, fill: color } : false}
            activeDot={{ r: 4 }}
          />
        </ComposedChart>
      </ResponsiveContainer>
      {summary && empty && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <p className="rounded-lg bg-white/90 px-4 py-2 text-sm text-gray-500 shadow-sm">{emptyText}</p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Seat breakdown
// ---------------------------------------------------------------------------

export function SeatBreakdown({
  rows,
  selected,
  onToggle,
}: {
  rows: ActivitySummary["bySeat"];
  selected: string[];
  onToggle: (seat: string) => void;
}) {
  const max = Math.max(1, ...rows.map((row) => Math.max(row.signIns, row.signUps)));
  if (rows.length === 0) {
    return <p className="text-sm text-gray-500 py-6 text-center">No activity in this range.</p>;
  }
  return (
    <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1">
      {rows.map((row) => {
        const active = selected.includes(row.seat);
        return (
          <li key={row.seat}>
            <button
              type="button"
              onClick={() => row.seat !== "unknown" && onToggle(row.seat)}
              className={cn(
                "w-full rounded-lg px-2 py-2 text-left transition-colors",
                active ? "bg-alpbBlue/10 ring-1 ring-alpbBlue/30" : "hover:bg-gray-50",
              )}
              title={active ? "Remove this account type filter" : "Show only this account type"}
            >
              <div className="flex items-center justify-between text-sm">
                <span className={cn("font-medium", active ? "text-alpbBlue" : "text-gray-700")}>
                  {seatName(row.seat)}
                </span>
                <span className="text-xs text-gray-500 tabular-nums">
                  {plural(row.signIns, "sign-in")} · {plural(row.signUps, "sign-up")}
                </span>
              </div>
              <div className="mt-1.5 flex flex-col gap-1">
                <div className="h-1.5 rounded-full bg-gray-100">
                  <div
                    className="h-1.5 rounded-full"
                    style={{ width: `${(row.signIns / max) * 100}%`, backgroundColor: COLORS.signIns }}
                  />
                </div>
                <div className="h-1.5 rounded-full bg-gray-100">
                  <div
                    className="h-1.5 rounded-full"
                    style={{ width: `${(row.signUps / max) * 100}%`, backgroundColor: COLORS.signUps }}
                  />
                </div>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

const TEXT_SORTS = new Set(["name", "email", "seat", "team", "type"]);

/** Next sort when a header is clicked: same column flips, a new column starts A–Z or newest first. */
export function nextSort<K extends string>(current: Sort<K>, key: K): Sort<K> {
  if (current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { key, dir: TEXT_SORTS.has(key) ? "asc" : "desc" };
}

function SortHead<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  className,
  align = "left",
}: {
  label: string;
  sortKey: K;
  sort: Sort<K>;
  onSort: (sort: Sort<K>) => void;
  className?: string;
  align?: "left" | "right";
}) {
  const active = sort.key === sortKey;
  const Icon = !active ? ChevronsUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <TableHead
      className={className}
      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
    >
      <button
        type="button"
        onClick={() => onSort(nextSort(sort, sortKey))}
        className={cn(
          "inline-flex items-center gap-1 -mx-1 px-1 py-0.5 rounded hover:text-gray-900 hover:bg-gray-100 transition-colors",
          active ? "text-alpbBlue font-semibold" : "text-gray-500",
          align === "right" && "flex-row-reverse",
        )}
        title={`Sort by ${label.toLowerCase()}`}
      >
        {label}
        <Icon size={13} className={active ? "" : "opacity-40"} />
      </button>
    </TableHead>
  );
}

function Person({ name, email }: { name: string | null; email: string }) {
  return (
    <div className="min-w-0">
      <p className="truncate font-medium text-gray-800">{name || email}</p>
      {name && <p className="truncate text-xs text-gray-500">{email}</p>}
    </div>
  );
}

function EventBadge({ type }: { type: ActivityEvent["type"] }) {
  const signIn = type === "sign_in";
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium"
      style={{
        backgroundColor: signIn ? "rgba(56, 78, 147, 0.1)" : "rgba(75, 178, 82, 0.12)",
        color: signIn ? COLORS.signIns : "#2f7d35",
      }}
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: signIn ? COLORS.signIns : COLORS.signUps }} />
      {signIn ? "Sign-in" : "Sign-up"}
    </span>
  );
}

function TableMessage({ colSpan, children }: { colSpan: number; children: React.ReactNode }) {
  return (
    <TableRow>
      <TableCell colSpan={colSpan} className="py-10 text-center text-sm text-gray-500">
        {children}
      </TableCell>
    </TableRow>
  );
}

export function EventsTable({
  events,
  loading,
  sort,
  onSort,
}: {
  events: ActivityEvent[];
  loading: boolean;
  sort: Sort<EventSortKey>;
  onSort: (sort: Sort<EventSortKey>) => void;
}) {
  const head = { sort, onSort };
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <SortHead label="When" sortKey="at" {...head} />
          <SortHead label="Event" sortKey="type" {...head} />
          <SortHead label="Name" sortKey="name" {...head} />
          <SortHead label="Account type" sortKey="seat" {...head} />
          <SortHead label="Team" sortKey="team" className="hidden md:table-cell" {...head} />
        </TableRow>
      </TableHeader>
      <TableBody>
        {loading && events.length === 0 ? (
          <TableMessage colSpan={5}>Loading activity…</TableMessage>
        ) : events.length === 0 ? (
          <TableMessage colSpan={5}>No sign-ins or sign-ups match these filters.</TableMessage>
        ) : (
          events.map((event) => (
            <TableRow key={event.id} className={cn(loading && "opacity-60")}>
              <TableCell className="whitespace-nowrap text-gray-700" title={fullTime(event.at)}>
                {relativeTime(event.at)}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                <EventBadge type={event.type} />
                {event.signIns != null && event.signIns > 1 && (
                  <span
                    className="ml-2 text-xs text-gray-500 tabular-nums"
                    title={`${event.signIns} sign-ins in this date range; this is the latest`}
                  >
                    {event.signIns}× in range
                  </span>
                )}
              </TableCell>
              <TableCell className="max-w-[240px]"><Person name={event.name} email={event.email} /></TableCell>
              <TableCell className="whitespace-nowrap text-gray-700">{seatName(event.seat)}</TableCell>
              <TableCell className="hidden md:table-cell text-gray-700">{event.team ?? "—"}</TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  );
}

export function AccountsTable({
  accounts,
  loading,
  sort,
  onSort,
}: {
  accounts: ActivityAccount[];
  loading: boolean;
  sort: Sort<AccountSortKey>;
  onSort: (sort: Sort<AccountSortKey>) => void;
}) {
  const head = { sort, onSort };
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <SortHead label="Name" sortKey="name" {...head} />
          <SortHead label="Account type" sortKey="seat" {...head} />
          <SortHead label="Team" sortKey="team" className="hidden md:table-cell" {...head} />
          <SortHead label="Last sign-in" sortKey="lastSignIn" {...head} />
          <SortHead label="Sign-ins in range" sortKey="signIns" className="text-right" align="right" {...head} />
          <SortHead label="Joined" sortKey="joined" className="hidden lg:table-cell" {...head} />
        </TableRow>
      </TableHeader>
      <TableBody>
        {loading && accounts.length === 0 ? (
          <TableMessage colSpan={6}>Loading accounts…</TableMessage>
        ) : accounts.length === 0 ? (
          <TableMessage colSpan={6}>No accounts match these filters.</TableMessage>
        ) : (
          accounts.map((account) => (
            <TableRow key={account.id} className={cn(loading && "opacity-60")}>
              <TableCell className="max-w-[240px]"><Person name={account.name} email={account.email} /></TableCell>
              <TableCell className="whitespace-nowrap text-gray-700">{seatName(account.seat)}</TableCell>
              <TableCell className="hidden md:table-cell text-gray-700">{account.team ?? "—"}</TableCell>
              <TableCell
                className={cn("whitespace-nowrap", account.lastSignInAt ? "text-gray-700" : "text-gray-400 italic")}
                title={fullTime(account.lastSignInAt)}
              >
                {relativeTime(account.lastSignInAt)}
              </TableCell>
              <TableCell className="text-right tabular-nums font-medium text-gray-800">
                {account.signInsInRange.toLocaleString()}
              </TableCell>
              <TableCell className="hidden lg:table-cell whitespace-nowrap text-gray-500" title={fullTime(account.createdAt)}>
                {account.createdAt
                  ? new Date(account.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
                  : "—"}
              </TableCell>
            </TableRow>
          ))
        )}
      </TableBody>
    </Table>
  );
}

export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  if (total <= pageSize) {
    return total > 0 ? <p className="text-xs text-gray-500 px-2 pt-3">{total.toLocaleString()} total</p> : null;
  }
  const pages = Math.ceil(total / pageSize);
  const first = page * pageSize + 1;
  const last = Math.min(total, (page + 1) * pageSize);
  return (
    <div className="flex items-center justify-between px-2 pt-3 text-sm text-gray-600">
      <span className="text-xs">
        {first.toLocaleString()}–{last.toLocaleString()} of {total.toLocaleString()}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onPage(page - 1)}
          disabled={page === 0}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 disabled:opacity-40 hover:bg-gray-50"
          aria-label="Previous page"
        >
          <ChevronLeft size={16} />
        </button>
        <span className="px-2 text-xs">Page {page + 1} of {pages}</span>
        <button
          type="button"
          onClick={() => onPage(page + 1)}
          disabled={page + 1 >= pages}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 disabled:opacity-40 hover:bg-gray-50"
          aria-label="Next page"
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}
