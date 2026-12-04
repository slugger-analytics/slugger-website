"use client";

/**
 * Admin Staff (website admins only): the site-wide accounts, and invite
 * links that create them. Public sign-up only makes Public Access accounts;
 * everyone else comes from a link, either here or from a team's Teams page.
 */

import { useEffect, useState } from "react";
import { AppSidebar } from "@/app/components/app-sidebar";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/app/components/ui/sidebar";
import ProtectedRoute from "../components/ProtectedRoutes";
import { InviteLinksCard, type InviteKind } from "../components/InviteLinksCard";
import { API_URL } from "@/api/config";

/** Site-wide account types a link can give. The server checks the same rules. */
const SITE_ACCOUNT_TYPES = ["Public Widget Developer", "League Office", "Website Admin"];
/** Website Admin is only given through a one-person link. */
const siteAccountTypesFor = (kind: InviteKind) =>
  SITE_ACCOUNT_TYPES.filter((type) => type !== "Website Admin" || kind === "personal");

type StaffAccount = {
  userId: number;
  name: string | null;
  email: string;
  accountType: string;
  lastSignInAt: string | null;
};

export default function AdminStaffPage() {
  const [staff, setStaff] = useState<StaffAccount[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${API_URL}/api/site-invites/staff`, { credentials: "include" })
      .then((response) => response.json())
      .then((data) => {
        if (!data.success) throw new Error(data.message);
        setStaff(data.data);
      })
      .catch((error) => setProblem(error instanceof Error ? error.message : "Couldn't load staff accounts"));
  }, []);

  return (
    <ProtectedRoute permission="approveSite">
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>
          <SidebarTrigger />
          <div className="container mx-auto p-8 max-w-5xl">
            <h1 className="text-3xl mb-2 text-center">Admin Staff</h1>
            <p className="text-center text-gray-500 mb-8">
              Website admins, League Office (front office staff) and Public Widget Developers.
            </p>

            <div className="mb-10">
              <InviteLinksCard
                apiBase={`${API_URL}/api/site-invites`}
                title="Invite Staff"
                description="Public sign-up only makes Public Access accounts. Send a link to give someone a site-wide account. Website Admin needs a one-person link. Widget developers get their API key by email when they join."
                accountTypesFor={siteAccountTypesFor}
                emptyText="No staff invite links are active."
              />
            </div>

            <div className="bg-white rounded-lg shadow-sm border p-6">
              <h2 className="text-xl font-semibold mb-4">Site-wide accounts</h2>
              {problem ? (
                <p className="text-sm text-red-600">{problem}</p>
              ) : staff.length === 0 ? (
                <p className="text-sm text-gray-500">No site-wide accounts yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm" aria-label="Site-wide accounts">
                    <thead>
                      <tr className="text-left text-gray-500 border-b">
                        <th className="py-2 pr-3 font-medium">Name</th>
                        <th className="py-2 pr-3 font-medium">Email</th>
                        <th className="py-2 pr-3 font-medium">Account type</th>
                        <th className="py-2 font-medium">Last sign-in</th>
                      </tr>
                    </thead>
                    <tbody>
                      {staff.map((account) => (
                        <tr key={account.userId} className="border-b last:border-0">
                          <td className="py-2 pr-3">{account.name ?? "—"}</td>
                          <td className="py-2 pr-3">{account.email}</td>
                          <td className="py-2 pr-3">{account.accountType}</td>
                          <td className="py-2 whitespace-nowrap">
                            {account.lastSignInAt
                              ? new Date(account.lastSignInAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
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
