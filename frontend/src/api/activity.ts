import { API_URL } from "./config";

export type ActivityEventType = "sign_in" | "sign_up";
export type ActivityBucket = "day" | "week" | "month";
export type AccountStatus = "all" | "active" | "inactive" | "never";
export type EventSortKey = "at" | "name" | "email" | "seat" | "team" | "type";
export type AccountSortKey = "name" | "email" | "seat" | "team" | "lastSignIn" | "signIns" | "joined";
export type Sort<K extends string> = { key: K; dir: "asc" | "desc" };

export type ActivityFilters = {
  from: string;
  to: string;
  bucket: ActivityBucket;
  events: ActivityEventType[];
  seats: string[];
  teamId: string;
  q: string;
};

export type ActivityTotals = {
  signIns: number;
  activeUsers: number;
  signUps: number;
};

export type ActivitySummary = {
  range: { from: string; to: string; bucket: ActivityBucket; timeZone: string };
  totals: ActivityTotals & { totalAccounts: number; neverSignedIn: number };
  previousTotals: ActivityTotals;
  series: (ActivityTotals & { bucket: string })[];
  bySeat: { seat: string; signIns: number; signUps: number }[];
};

export type ActivityEvent = {
  id: string;
  type: ActivityEventType;
  email: string;
  name: string | null;
  seat: string | null;
  team: string | null;
  at: string;
  /** For a sign-in row: how many times this account signed in during the range. */
  signIns: number | null;
};

export type ActivityAccount = {
  id: number;
  email: string;
  name: string | null;
  seat: string;
  team: string | null;
  createdAt: string | null;
  lastSignInAt: string | null;
  signInsInRange: number;
};

function toQuery(filters: ActivityFilters, extra: Record<string, string | number> = {}) {
  const params = new URLSearchParams({
    from: filters.from,
    to: filters.to,
    bucket: filters.bucket,
    events: filters.events.join(","),
  });
  if (filters.seats.length) params.set("seat", filters.seats.join(","));
  if (filters.teamId) params.set("teamId", filters.teamId);
  if (filters.q.trim()) params.set("q", filters.q.trim());
  for (const [key, value] of Object.entries(extra)) params.set(key, String(value));
  return params.toString();
}

async function get<T>(path: string, query: string): Promise<T> {
  const response = await fetch(`${API_URL}/api/activity/${path}?${query}`, {
    credentials: "include",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success) {
    throw new Error(data.message || "Could not load site activity");
  }
  return data.data as T;
}

export const fetchActivitySummary = (filters: ActivityFilters) =>
  get<ActivitySummary>("summary", toQuery(filters));

export const fetchActivityEvents = (
  filters: ActivityFilters,
  sort: Sort<EventSortKey>,
  limit: number,
  offset: number,
) =>
  get<{ total: number; events: ActivityEvent[] }>(
    "events",
    toQuery(filters, { sort: sort.key, dir: sort.dir, limit, offset }),
  );

export const fetchActivityAccounts = (
  filters: ActivityFilters,
  status: AccountStatus,
  sort: Sort<AccountSortKey>,
  limit: number,
  offset: number,
) =>
  get<{ total: number; accounts: ActivityAccount[] }>(
    "accounts",
    toQuery(filters, { status, sort: sort.key, dir: sort.dir, limit, offset }),
  );
