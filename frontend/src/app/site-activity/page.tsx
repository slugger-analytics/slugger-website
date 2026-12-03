"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AppSidebar } from "@/app/components/app-sidebar";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/app/components/ui/sidebar";
import ProtectedRoute from "../components/ProtectedRoutes";
import { Input } from "@/app/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/app/components/ui/select";
import {
  Activity,
  LogIn,
  RefreshCw,
  Search,
  UserPlus,
  Users,
  X,
  Info,
} from "lucide-react";
import {
  fetchActivityAccounts,
  fetchActivityEvents,
  fetchActivitySummary,
  type AccountSortKey,
  type AccountStatus,
  type ActivityAccount,
  type ActivityBucket,
  type ActivityEvent,
  type ActivityEventType,
  type ActivityFilters,
  type ActivitySummary,
  type EventSortKey,
  type Sort,
} from "@/api/activity";
import { getTeams } from "@/api/teams";
import { SEATS } from "@/lib/accountPermissions";
import {
  customRange,
  presetRange,
  RANGE_PRESETS,
  toDateInput,
  type RangePreset,
} from "@/lib/activityFormat";
import {
  AccountsTable,
  ActivityChart,
  COLORS,
  EventsTable,
  FilterLabel,
  KpiTile,
  Pager,
  SeatBreakdown,
  SeatPicker,
  Segmented,
} from "./parts";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 25;
const ALL_SEATS = Object.values(SEATS).filter((seat) => seat !== SEATS.TEAM_SIDE) as string[];
const ALL_TEAMS = "all";

type Tab = "events" | "accounts";
type EventTypeChoice = "all" | ActivityEventType;

function useDebounced<T>(value: T, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

export default function SiteActivityPage() {
  // ── Filters ──
  const [preset, setPreset] = useState<RangePreset>("30d");
  const [customFrom, setCustomFrom] = useState(() => toDateInput(new Date(Date.now() - 30 * 864e5)));
  const [customTo, setCustomTo] = useState(() => toDateInput(new Date()));
  const [bucket, setBucket] = useState<ActivityBucket>("day");
  const [seats, setSeats] = useState<string[]>([]);
  const [teamId, setTeamId] = useState(ALL_TEAMS);
  const [searchInput, setSearchInput] = useState("");
  const search = useDebounced(searchInput);
  const [refreshedAt, setRefreshedAt] = useState(() => new Date());

  // ── View state ──
  const [tab, setTab] = useState<Tab>("events");
  const [status, setStatus] = useState<AccountStatus>("all");
  const [eventType, setEventType] = useState<EventTypeChoice>("all");
  const [tableTeamId, setTableTeamId] = useState(ALL_TEAMS);
  const [eventsSort, setEventsSort] = useState<Sort<EventSortKey>>({ key: "at", dir: "desc" });
  const [accountsSort, setAccountsSort] = useState<Sort<AccountSortKey>>({ key: "lastSignIn", dir: "desc" });
  const [eventsPage, setEventsPage] = useState(0);
  const [accountsPage, setAccountsPage] = useState(0);

  // ── Data ──
  const [teams, setTeams] = useState<{ team_id: string; team_name: string }[]>([]);
  const [summary, setSummary] = useState<ActivitySummary | null>(null);
  const [events, setEvents] = useState<{ total: number; events: ActivityEvent[] }>({ total: 0, events: [] });
  const [accounts, setAccounts] = useState<{ total: number; accounts: ActivityAccount[] }>({ total: 0, accounts: [] });
  const [loading, setLoading] = useState({ summary: true, events: true, accounts: true });
  const [error, setError] = useState<string | null>(null);

  const range = useMemo(() => {
    if (preset === "custom") return customRange(customFrom, customTo, refreshedAt);
    const days = RANGE_PRESETS.find((p) => p.id === preset)?.days ?? 30;
    return presetRange(days, refreshedAt);
  }, [preset, customFrom, customTo, refreshedAt]);


  // Page filters drive the tiles, charts and seat list.
  const filters: ActivityFilters = useMemo(
    () => ({
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      bucket,
      events: ["sign_in", "sign_up"],
      seats,
      teamId: teamId === ALL_TEAMS ? "" : teamId,
      q: "",
    }),
    [range, bucket, seats, teamId],
  );
  // The tables also use their own search box and event type.
  const tableFilters: ActivityFilters = useMemo(
    () => ({
      ...filters,
      q: search,
      // The table's own team choice wins; otherwise it follows the page's team filter.
      teamId: tableTeamId !== ALL_TEAMS ? tableTeamId : filters.teamId,
    }),
    [filters, search, tableTeamId],
  );
  const eventFilters: ActivityFilters = useMemo(
    () => ({ ...tableFilters, events: eventType === "all" ? ["sign_in", "sign_up"] : [eventType] }),
    [tableFilters, eventType],
  );

  const filterKey = JSON.stringify(filters);
  const eventKey = JSON.stringify([eventFilters, eventsSort]);
  const accountKey = JSON.stringify([tableFilters, status, accountsSort]);

  useEffect(() => {
    getTeams()
      // Some team rows have no name; they cannot be picked, so leave them out.
      .then((list) =>
        setTeams(
          list
            .filter((team) => typeof team.team_name === "string" && team.team_name.trim() !== "")
            .sort((a, b) => a.team_name.localeCompare(b.team_name)),
        ),
      )
      .catch((e) => {
        console.error("Could not load teams for Site Activity:", e);
        setTeams([]);
      });
  }, []);

  // Any filter or sort change goes back to the first page of that table.
  useEffect(() => setEventsPage(0), [eventKey]);
  useEffect(() => setAccountsPage(0), [accountKey]);

  useEffect(() => {
    let cancelled = false;
    setLoading((l) => ({ ...l, summary: true }));
    fetchActivitySummary(filters)
      .then((data) => !cancelled && (setSummary(data), setError(null)))
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading((l) => ({ ...l, summary: false })));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey]);

  useEffect(() => {
    let cancelled = false;
    setLoading((l) => ({ ...l, events: true }));
    fetchActivityEvents(eventFilters, eventsSort, PAGE_SIZE, eventsPage * PAGE_SIZE)
      .then((data) => !cancelled && setEvents(data))
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading((l) => ({ ...l, events: false })));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventKey, eventsPage]);

  useEffect(() => {
    let cancelled = false;
    setLoading((l) => ({ ...l, accounts: true }));
    fetchActivityAccounts(tableFilters, status, accountsSort, PAGE_SIZE, accountsPage * PAGE_SIZE)
      .then((data) => !cancelled && setAccounts(data))
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading((l) => ({ ...l, accounts: false })));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountKey, accountsPage]);

  const activeFilterCount = (seats.length ? 1 : 0) + (teamId !== ALL_TEAMS ? 1 : 0);

  const clearFilters = () => {
    setSeats([]);
    setTeamId(ALL_TEAMS);
  };

  const toggleSeat = (seat: string) =>
    setSeats((current) => (current.includes(seat) ? current.filter((s) => s !== seat) : [...current, seat]));

  const rangeText = `${range.from.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} – ${range.to.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;

  return (
    <ProtectedRoute permission="approveSite">
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>
          <div className="w-full min-h-full bg-gray-50 p-4 pb-20">
            <div className="max-w-7xl mx-auto flex flex-col gap-4">
              {/* ── BANNER ── */}
              <div className="relative rounded-2xl bg-alpbBlue px-3 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow">
                <div className="absolute top-2 left-2 z-10">
                  <SidebarTrigger className="text-white hover:bg-white/20 hover:text-white" />
                </div>
                <div className="pt-7 sm:pt-1 pl-10">
                  <p className="text-blue-200 font-bold text-sm">Website Admin</p>
                  <h1 className="text-2xl font-bold text-white leading-none mx-0 my-4">Site Activity</h1>
                  <p className="text-blue-200 text-sm">
                    Sign-ins and sign-ups · {rangeText}
                  </p>
                </div>
                <div className="flex gap-2 flex-wrap sm:pr-2">
                  <button
                    type="button"
                    onClick={() => setRefreshedAt(new Date())}
                    className="inline-flex items-center gap-1.5 bg-white/15 hover:bg-white/25 text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors"
                    title={`Last updated ${refreshedAt.toLocaleTimeString()}`}
                  >
                    <RefreshCw size={15} className={cn(loading.summary && "animate-spin")} />
                    Refresh
                  </button>
                </div>
              </div>

              {/* ── FILTERS ── */}
              <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-4 flex flex-col gap-4">
                <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
                  <div className="flex flex-col gap-1.5">
                    <FilterLabel>Date range</FilterLabel>
                    <Segmented
                      label="Date range"
                      value={preset}
                      onChange={setPreset}
                      options={[...RANGE_PRESETS.map((p) => ({ id: p.id, label: p.label })), { id: "custom" as const, label: "Custom" }]}
                    />
                  </div>
                  {preset === "custom" && (
                    <div className="flex items-end gap-2">
                      <label className="flex flex-col gap-1.5">
                        <FilterLabel>From</FilterLabel>
                        <Input
                          type="date"
                          value={customFrom}
                          max={customTo}
                          onChange={(e) => e.target.value && setCustomFrom(e.target.value)}
                          className="bg-white w-[150px]"
                        />
                      </label>
                      <label className="flex flex-col gap-1.5">
                        <FilterLabel>To</FilterLabel>
                        <Input
                          type="date"
                          value={customTo}
                          min={customFrom}
                          max={toDateInput(new Date())}
                          onChange={(e) => e.target.value && setCustomTo(e.target.value)}
                          className="bg-white w-[150px]"
                        />
                      </label>
                    </div>
                  )}
                  <div className="flex flex-col gap-1.5">
                    <FilterLabel>Group by</FilterLabel>
                    <Segmented
                      label="Group by"
                      value={bucket}
                      onChange={setBucket}
                      options={[
                        { id: "day", label: "Day" },
                        { id: "week", label: "Week" },
                        { id: "month", label: "Month" },
                      ]}
                    />
                  </div>
                </div>

                <div className="h-px bg-gray-100" />

                <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
                  <div className="flex flex-col gap-1.5">
                    <FilterLabel>Account type</FilterLabel>
                    <SeatPicker seats={ALL_SEATS} selected={seats} onChange={setSeats} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <FilterLabel>Team</FilterLabel>
                    <Select value={teamId} onValueChange={setTeamId}>
                      <SelectTrigger
                        className={cn("h-9 w-[190px] bg-white", teamId !== ALL_TEAMS && "border-alpbBlue text-alpbBlue font-medium")}
                      >
                        <SelectValue placeholder="All teams" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL_TEAMS}>All teams</SelectItem>
                        {teams.map((team) => (
                          <SelectItem key={team.team_id} value={team.team_id}>
                            {team.team_name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="h-9 text-sm font-medium text-alpbBlue hover:underline"
                    >
                      Clear {activeFilterCount} filter{activeFilterCount === 1 ? "" : "s"}
                    </button>
                  )}
                </div>
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-alpbRed">
                  {error}
                </div>
              )}

              {/* ── KPI TILES ── */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <KpiTile
                  icon={<LogIn size={16} className="text-alpbBlue" />}
                  label="Sign-ins"
                  value={summary?.totals.signIns}
                  previous={summary?.previousTotals.signIns}
                  loading={loading.summary && !summary}
                />
                <KpiTile
                  icon={<Users size={16} className="text-alpbBlue" />}
                  label="People signing in"
                  value={summary?.totals.activeUsers}
                  previous={summary?.previousTotals.activeUsers}
                  loading={loading.summary && !summary}
                />
                <KpiTile
                  icon={<UserPlus size={16} className="text-alpbGreen" />}
                  label="New sign-ups"
                  value={summary?.totals.signUps}
                  previous={summary?.previousTotals.signUps}
                  loading={loading.summary && !summary}
                />
                <KpiTile
                  icon={<Activity size={16} className="text-gray-500" />}
                  label="Accounts on the site"
                  value={summary?.totals.totalAccounts}
                  hint={
                    summary
                      ? `${summary.totals.neverSignedIn.toLocaleString()} never signed in since tracking began`
                      : undefined
                  }
                  loading={loading.summary && !summary}
                />
              </div>

              {/* ── CHARTS: one for sign-ins, one for sign-ups, same style ── */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {(
                  [
                    { key: "signIns", title: "Sign-ins", icon: LogIn, color: COLORS.signIns, iconClass: "text-alpbBlue" },
                    { key: "signUps", title: "Sign-ups", icon: UserPlus, color: COLORS.signUps, iconClass: "text-alpbGreen" },
                  ] as const
                ).map(({ key, title, icon: Icon, color, iconClass }) => (
                  <div key={key} className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
                    <div className="flex items-center justify-between gap-2 mb-4">
                      <div className="flex items-center gap-2">
                        <Icon size={18} className={iconClass} />
                        <h2 className="text-base font-semibold text-gray-800">{title}</h2>
                      </div>
                      <span className="text-sm font-semibold tabular-nums" style={{ color }}>
                        {summary ? summary.totals[key].toLocaleString() : ""}
                      </span>
                    </div>
                    <ActivityChart
                      summary={summary}
                      dataKey={key}
                      name={title}
                      color={color}
                      emptyText={`No ${title.toLowerCase()} match these filters.`}
                    />
                  </div>
                ))}
              </div>

              {/* ── BY SEAT ── */}
              <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <Users size={18} className="text-alpbBlue" />
                    <h2 className="text-base font-semibold text-gray-800">By account type</h2>
                  </div>
                  <p className="text-xs text-gray-500">Click an account type to filter the whole page.</p>
                </div>
                <SeatBreakdown
                  rows={summary?.bySeat ?? []}
                  selected={seats}
                  onToggle={toggleSeat}
                />
              </div>

              {/* ── TABLES ── */}
              <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
                <div className="flex flex-wrap items-center gap-3 mb-3">
                  <Segmented
                    label="Table"
                    value={tab}
                    onChange={setTab}
                    options={[
                      { id: "events", label: `Recent activity${events.total ? ` (${events.total.toLocaleString()})` : ""}` },
                      { id: "accounts", label: `Accounts${accounts.total ? ` (${accounts.total.toLocaleString()})` : ""}` },
                    ]}
                  />
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <Input
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Search name or email"
                      className="bg-white pl-9 pr-8"
                      aria-label="Search the table by name or email"
                    />
                    {searchInput && (
                      <button
                        type="button"
                        onClick={() => setSearchInput("")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                        aria-label="Clear search"
                      >
                        <X size={15} />
                      </button>
                    )}
                  </div>
                  <Select value={tableTeamId} onValueChange={setTableTeamId}>
                    <SelectTrigger
                      aria-label="Limit the table to one team"
                      className={cn(
                        "h-9 w-[190px] bg-white",
                        tableTeamId !== ALL_TEAMS && "border-alpbBlue text-alpbBlue font-medium",
                      )}
                    >
                      <SelectValue placeholder="All teams" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_TEAMS}>
                        {teamId !== ALL_TEAMS ? "Same team as page filter" : "All teams"}
                      </SelectItem>
                      {teams.map((team) => (
                        <SelectItem key={team.team_id} value={team.team_id}>
                          {team.team_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <div className="sm:ml-auto">
                    {tab === "events" ? (
                      <Segmented
                        label="Event type"
                        value={eventType}
                        onChange={setEventType}
                        options={[
                          { id: "all", label: "All" },
                          { id: "sign_in", label: "Sign-ins" },
                          { id: "sign_up", label: "Sign-ups" },
                        ]}
                      />
                    ) : (
                      <Segmented
                        label="Account status"
                        value={status}
                        onChange={setStatus}
                        options={[
                          { id: "all", label: "All" },
                          { id: "active", label: "Active", title: "Signed in during this range" },
                          { id: "inactive", label: "Inactive", title: "Has signed in before, but not in this range" },
                          { id: "never", label: "Never signed in" },
                        ]}
                      />
                    )}
                  </div>
                </div>
                <p className="text-xs text-gray-500 mb-2">
                  {tab === "events" && "Each account's latest sign-in in this range, plus every sign-up. "}
                  Click a column heading to sort. Click it again to reverse.
                </p>
                <div className="overflow-x-auto">
                  {tab === "events" ? (
                    <EventsTable events={events.events} loading={loading.events} sort={eventsSort} onSort={setEventsSort} />
                  ) : (
                    <AccountsTable
                      accounts={accounts.accounts}
                      loading={loading.accounts}
                      sort={accountsSort}
                      onSort={setAccountsSort}
                    />
                  )}
                </div>
                {tab === "events" ? (
                  <Pager page={eventsPage} pageSize={PAGE_SIZE} total={events.total} onPage={setEventsPage} />
                ) : (
                  <Pager page={accountsPage} pageSize={PAGE_SIZE} total={accounts.total} onPage={setAccountsPage} />
                )}
              </div>

              <p className="flex items-start gap-2 text-xs text-gray-500 px-1">
                <Info size={14} className="mt-0.5 shrink-0" />
                Sign-ins are recorded from the day tracking went live. Earlier sign-ups come from each
                account&apos;s creation date. Individual events are kept for one year; each account&apos;s last
                sign-in is kept for as long as the account exists. Times are shown in your local time zone;
                chart periods follow Eastern time.
              </p>
            </div>
          </div>
        </SidebarInset>
      </SidebarProvider>
    </ProtectedRoute>
  );
}
