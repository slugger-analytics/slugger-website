"use client";

/**
 * Staff page. Website admins see it as Admin Staff: every site-wide account
 * and links to create any of them. League Office sees it as League Staff:
 * their League Office colleagues and links to invite more League Office
 * staff. The server applies the same limits (staffScopeFor).
 */

import { useEffect, useState } from "react";
import { useStore } from "@nanostores/react";
import { AppSidebar } from "@/app/components/app-sidebar";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/app/components/ui/sidebar";
import ProtectedRoute from "../components/ProtectedRoutes";
import { InviteLinksCard, type InviteKind } from "../components/InviteLinksCard";
import {
  ALL_ACCOUNT_TYPES,
  AccountTypeFilter,
  accountTypesIn,
  countByAccountType,
  filterAndSortByAccountType,
} from "../components/AccountTypeFilter";
import { API_URL } from "@/api/config";
import { $user } from "@/lib/userStore";
import { resolveAccountSeat, SEATS } from "@/lib/accountPermissions";

type StaffAccount = {
  userId: number;
  name: string | null;
  email: string;
  accountType: string;
  lastSignInAt: string | null;
};

/** What each viewer sees. Website Admin is only given through a one-person link. */
const VIEWS = {
  admin: {
    heading: "Admin Staff",
    subheading: "Website admins, League Office (front office staff) and Public Widget Developers.",
    inviteTitle: "Invite Staff",
    inviteDescription:
      "Public sign-up only makes Public Access accounts. Send a link to give someone a site-wide account. Widget developers get their API key by email when they join.",
    accountTypes: ["Public Widget Developer", "League Office", "Website Admin"],
    listTitle: "Site-wide accounts",
    emptyLinks: "No staff invite links are active.",
  },
  league: {
    heading: "League Staff",
    subheading: "League Office accounts for ALPB front office staff.",
    inviteTitle: "Invite League Staff",
    inviteDescription: "Send a link to give a front office colleague a League Office account.",
    accountTypes: ["League Office"],
    listTitle: "League Office accounts",
    emptyLinks: "No League Office invite links are active.",
  },
};

export default function AdminStaffPage() {
  const user = useStore($user);
  const seat = resolveAccountSeat({
    role: user.role,
    is_admin: user.is_admin,
    teamId: user.teamId,
    teamRole: typeof user.teamRole === "string" ? user.teamRole : undefined,
  });
  const view = seat === SEATS.LEAGUE_OFFICE ? VIEWS.league : VIEWS.admin;
  const accountTypesFor = (kind: InviteKind) =>
    view.accountTypes.filter((type) => type !== "Website Admin" || kind === "personal");

  const [staff, setStaff] = useState<StaffAccount[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState(ALL_ACCOUNT_TYPES);
  const typeOf = (account: StaffAccount) => account.accountType;
  const listTypes = accountTypesIn(staff, typeOf);
  const shownStaff = filterAndSortByAccountType(
    staff,
    typeOf,
    (account) => account.name ?? account.email,
    typeFilter,
  );

  useEffect(() => {
    fetch(`${API_URL}/api/site-invites/staff`, { credentials: "include" })
      .then((response) => response.json())
      .then((data) => {
        if (!data.success) throw new Error(data.message);
        setStaff(data.data);
      })
      .catch((error) => setProblem(error instanceof Error ? error.message : "Couldn't load staff accounts"));
  }, [seat]);

  return (
    <ProtectedRoute permission="staffPage">
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>
          <SidebarTrigger />
          <div className="container mx-auto p-8 max-w-5xl">
            <h1 className="text-3xl mb-2 text-center">{view.heading}</h1>
            <p className="text-center text-gray-500 mb-8">{view.subheading}</p>

            <div className="mb-10">
              <InviteLinksCard
                apiBase={`${API_URL}/api/site-invites`}
                title={view.inviteTitle}
                description={view.inviteDescription}
                accountTypesFor={accountTypesFor}
                emptyText={view.emptyLinks}
              />
            </div>

            <div className="bg-white rounded-lg shadow-sm border p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h2 className="text-xl font-semibold">{view.listTitle}</h2>
                {listTypes.length > 1 && (
                  <AccountTypeFilter
                    types={listTypes}
                    counts={countByAccountType(staff, typeOf)}
                    value={typeFilter}
                    onChange={setTypeFilter}
                  />
                )}
              </div>
              {problem ? (
                <p className="text-sm text-red-600">{problem}</p>
              ) : staff.length === 0 ? (
                <p className="text-sm text-gray-500">No accounts yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm" aria-label={view.listTitle}>
                    <thead>
                      <tr className="text-left text-gray-500 border-b">
                        <th className="py-2 pr-3 font-medium">Name</th>
                        <th className="py-2 pr-3 font-medium">Email</th>
                        <th className="py-2 pr-3 font-medium">Account type</th>
                        <th className="py-2 font-medium">Last sign-in</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shownStaff.map((account) => (
                        <tr key={account.userId} className="border-b last:border-0">
                          <td className="py-2 pr-3">{account.name ?? "—"}</td>
                          <td className="py-2 pr-3">{account.email}</td>
                          <td className="py-2 pr-3">{account.accountType}</td>
                          <td className="py-2 whitespace-nowrap">
                            {account.lastSignInAt
                              ? new Date(account.lastSignInAt).toLocaleString("en-US", {
                                  dateStyle: "medium",
                                  timeStyle: "short",
                                })
                              : "Never"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </SidebarInset>
      </SidebarProvider>
    </ProtectedRoute>
  );
}
