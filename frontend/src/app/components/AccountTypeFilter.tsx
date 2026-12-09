"use client";

/**
 * Filter and order a list of accounts by account type. Used for the team
 * roster (Teams page) and the staff list (Admin Staff / League Staff).
 */

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";

export const ALL_ACCOUNT_TYPES = "all";

/** Most senior first; anything unknown goes last. */
const TYPE_ORDER = [
  "Website Admin",
  "League Office",
  "Public Widget Developer",
  "Team Admin",
  "Coach",
  "Player",
  "Clubhouse Manager",
  "Private Widget Developer",
];

const rank = (type: string) => {
  const index = TYPE_ORDER.indexOf(type);
  return index === -1 ? TYPE_ORDER.length : index;
};

/**
 * The items of the chosen type (or all of them), grouped by account type in
 * TYPE_ORDER and then by name.
 */
export function filterAndSortByAccountType<T>(
  items: T[],
  typeOf: (item: T) => string,
  nameOf: (item: T) => string,
  filter: string,
): T[] {
  return items
    .filter((item) => filter === ALL_ACCOUNT_TYPES || typeOf(item) === filter)
    .sort(
      (a, b) =>
        rank(typeOf(a)) - rank(typeOf(b)) ||
        typeOf(a).localeCompare(typeOf(b)) ||
        nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: "base" }),
    );
}

/** The account types present in a list, in TYPE_ORDER. */
export function accountTypesIn<T>(items: T[], typeOf: (item: T) => string) {
  return Array.from(new Set(items.map(typeOf))).sort(
    (a, b) => rank(a) - rank(b) || a.localeCompare(b),
  );
}

/** "Show: All account types / <type> (count)" dropdown. */
export function AccountTypeFilter({
  types,
  counts,
  value,
  onChange,
}: {
  types: string[];
  counts: Record<string, number>;
  value: string;
  onChange: (value: string) => void;
}) {
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-[240px]" aria-label="Show account type">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_ACCOUNT_TYPES}>
          All account types ({total})
        </SelectItem>
        {types.map((type) => (
          <SelectItem key={type} value={type}>
            {type} ({counts[type] ?? 0})
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** How many items there are of each type. */
export function countByAccountType<T>(items: T[], typeOf: (item: T) => string) {
  const counts: Record<string, number> = {};
  for (const item of items)
    counts[typeOf(item)] = (counts[typeOf(item)] ?? 0) + 1;
  return counts;
}
