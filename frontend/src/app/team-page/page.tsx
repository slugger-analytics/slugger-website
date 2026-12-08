"use client";

import { AppSidebar } from "@/app/components/app-sidebar";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/app/components/ui/sidebar";
import ProtectedRoute from "../components/ProtectedRoutes";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import {
  UserPlus,
} from "lucide-react";
import { useState, useEffect, useCallback } from "react";
import { useStore } from "@nanostores/react";
import { $user, updateStoreUser } from "@/lib/userStore";
import { toast } from "sonner";
import {
  getTeamMembers,
  promoteTeamMember,
  demoteTeamMember,
  removeTeamMember,
  getTeam,
  getAssignableTeams,
  updateMemberRole,
} from "@/api/teams";
import { permissionsForSeat, resolveAccountSeat, seatLabel, SEATS } from "@/lib/accountPermissions";

/** Account types an invite can give. The server checks who may give which. */
const INVITE_ACCOUNT_TYPES = ["Player", "Coach", "Clubhouse Manager", "Private Widget Developer", "Team Admin"];
import { createTeamAdminRequest } from "@/api/teamAdmin";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { MoreVertical } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/app/components/ui/alert-dialog"; // UI components for the alert dialog
import { useToast } from "@/hooks/use-toast";
import { InviteLinksCard, type InviteKind } from "../components/InviteLinksCard";
import { TeamMember } from "@/data/types";
import { API_URL } from "@/api/config";

export default function TeamPage() {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [teamName, setTeamName] = useState<string | null>(null);
  const [numAdmins, setNumAdmins] = useState<number>(0);
  const [dialgoueOpen, setDialogueOpen] = useState<boolean>(false);
  const [hasPendingRequest, setHasPendingRequest] = useState<boolean>(false);
  const { toast } = useToast();
  const user = useStore($user);
  const seat = resolveAccountSeat({
    role: user.role,
    is_admin: user.is_admin,
    teamId: user.teamId,
    teamRole: typeof user.teamRole === "string" ? user.teamRole : undefined,
  });
  const perms = permissionsForSeat(seat);
  const [teams, setTeams] = useState<{ team_id: string; team_name: string }[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState("");
  const activeTeamId = perms.everyRoster ? selectedTeamId : user.teamId;
  const waitingForTeam = !perms.everyRoster && (!user.teamId || String(user.teamId) === "null");
  // Same rules as the server: only website admins and League Office can
  // invite someone as Team Admin, and only through a one-person link.
  const inviteAccountTypesFor = (kind: InviteKind) =>
    INVITE_ACCOUNT_TYPES.filter(
      (type) =>
        type !== "Team Admin" ||
        ((seat === SEATS.WEBSITE_ADMIN || seat === SEATS.LEAGUE_OFFICE) && kind === "personal"),
    );

  const fetchTeamMembers = useCallback(async () => {
    if (!activeTeamId) return;
    try {
      const membersData = await getTeamMembers(activeTeamId);
      setMembers(membersData);

      // Update user store if current user's admin status changed
      // Use == for loose comparison to handle string/number mismatch
      const currentUserMember = membersData.find((m) => m.user_id == user.id);
      if (currentUserMember && currentUserMember.is_admin !== user.is_admin) {
        updateStoreUser({ is_admin: currentUserMember.is_admin });
      }
    } catch (error) {
      console.error("Error fetching team members:", error);
      toast({
        title: "Error fetching team member",
        variant: "destructive",
      });
    }
  }, [toast, user.id, user.is_admin, activeTeamId]);

  useEffect(() => {
    const fetchTeamData = async () => {
      if (perms.everyRoster) {
        try {
          const allTeams = await getAssignableTeams();
          setTeams(allTeams);
          if (!selectedTeamId && allTeams[0]) setSelectedTeamId(String(allTeams[0].team_id));
        } catch (error) {
          console.error("Error fetching teams:", error);
        }
        return;
      }
      if (user.teamId && user.teamId !== "null") {
        try {
          const teamData = await getTeam(user.teamId);
          setTeamName(teamData.team_name);
          fetchTeamMembers();
        } catch (error) {
          console.error("Error fetching team data:", error);
          toast({
            title: "Error loading team data",
            variant: "destructive",
          });
        }
      }
    };

    fetchTeamData();
  }, [fetchTeamMembers, toast, user.teamId, perms.everyRoster, selectedTeamId]);

  useEffect(() => {
    if (!perms.everyRoster || !selectedTeamId) return;
    const team = teams.find((item) => String(item.team_id) === String(selectedTeamId));
    setTeamName(team?.team_name || "Roster");
    fetchTeamMembers();
  }, [perms.everyRoster, selectedTeamId, teams, fetchTeamMembers]);

  const handleClickRemove = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDialogueOpen(true);
  };

  // `fetchTeamMembers` is defined above via `useCallback` so effects can depend on it safely.

  const promoteMember = async (memberId: string) => {
    if (!user.teamId) return;
    try {
      const promotedMember = await promoteTeamMember(
        user.teamId,
        parseInt(memberId),
      );
      toast({
        title: "Member promoted to admin",
        variant: "success",
      });
      setNumAdmins((n) => n + 1);
      fetchTeamMembers();
    } catch (error) {
      console.error("Error promoting member:", error);
      toast({
        title: "Error promoting team member",
        variant: "destructive",
      });
    }
  };

  const demoteMember = async (memberId: string) => {
    if (!user.teamId) return;
    try {
      const demoteMember = await demoteTeamMember(
        user.teamId,
        parseInt(memberId),
      );
      toast({
        title: "Member demoted from admin",
        variant: "success",
      });
      setNumAdmins((n) => n - 1);
      fetchTeamMembers();
    } catch (error) {
      console.error("Error demoting member:", error);
      toast({
        title: "Error demoting team member",
        variant: "destructive",
      });
    }
  };

  const handleRoleChange = async (memberId: string, newRole: string) => {
    if (!user.teamId) return;
    try {
      const updatedMember = await updateMemberRole(
        user.teamId,
        parseInt(memberId),
        newRole,
      );

      // Update admin count if role changed to/from Team Admin
      if (newRole === "Team Admin") {
        setNumAdmins((n) => n + 1);
      } else if (updatedMember.is_admin === false) {
        // Check if the member was previously an admin
        const member = members.find((m) => m.user_id === memberId);
        if (member?.is_admin) {
          setNumAdmins((n) => n - 1);
        }
      }

      toast({
        title: "Role updated successfully",
        variant: "success",
      });
      fetchTeamMembers();
    } catch (error) {
      console.error("Error updating role:", error);
      toast({
        title: "Error updating role",
        variant: "destructive",
      });
    }
  };

  const getMemberRole = (member: TeamMember): string => {
    return seatLabel(
      resolveAccountSeat({
        is_admin: member.is_admin,
        team_role: member.team_role,
        teamId: activeTeamId,
      }),
    );
  };

  const removeMember = async (
    teamId: string,
    memberId: string,
    is_admin: boolean,
  ) => {
    if (!teamId) return;
    if (is_admin && numAdmins <= 1) {
      toast({
        title: "Error removing team member",
        description: "Removing team member would leave team admin-less.",
        variant: "destructive",
      });
      return;
    }
    try {
      await removeTeamMember(teamId, parseInt(memberId));
      toast({
        title: "Successfully removed team member",
        variant: "success",
      });
      if (is_admin) {
        setNumAdmins((n) => n - 1);
      }
      if (memberId == user.id) {
        updateStoreUser({ teamId: "" });
      }
      fetchTeamMembers();
    } catch (error) {
      console.error("Error removing member:", error);
      toast({
        title: "Error removing team member",
        variant: "destructive",
      });
    }
  };

  const handleRequestTeamAdmin = async () => {
    try {
      await createTeamAdminRequest();
      setHasPendingRequest(true);
      toast({
        title: "Request submitted",
        description: "Your team admin request has been submitted for approval.",
        variant: "success",
      });
    } catch (error: any) {
      if (error.message === "User is already a team admin") {
        toast({
          title: "Already an admin",
          description: "You already have team admin permissions.",
          variant: "destructive",
        });
      } else if (error.message === "A pending request already exists for this user") {
        setHasPendingRequest(true);
        toast({
          title: "Request already pending",
          description: "You already have a pending team admin request.",
          variant: "destructive",
        });
      } else {
        toast({
          title: "Request failed",
          description: error.message || "Failed to submit team admin request.",
          variant: "destructive",
        });
      }
    }
  };

  useEffect(() => {
    const count = members.filter((m) => m.is_admin).length;
    setNumAdmins(count);
  }, [members]);

  return (
    <ProtectedRoute permission="myTeam">
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>
          <SidebarTrigger />
          <div className="container mx-auto p-8">
            <div className="max-w-4xl mx-auto">
              <div className="mb-8 text-center">
                <h1 className="text-3xl font-bold mb-2">{waitingForTeam ? "My Team" : teamName}</h1>
                <p className="text-gray-500">
                  {waitingForTeam
                    ? "This account is not on a team yet. Sign in from your team admin’s invite link to join one team."
                    : perms.setSeats
                      ? "Manage your team members and permissions"
                      : "Roster"}
                </p>
                {perms.everyRoster && (
                  <div className="mt-4 flex justify-center">
                    <Select value={selectedTeamId} onValueChange={setSelectedTeamId}>
                      <SelectTrigger className="w-[260px]">
                        <SelectValue placeholder="Choose a team" />
                      </SelectTrigger>
                      <SelectContent>
                        {teams.map((team) => (
                          <SelectItem key={team.team_id} value={String(team.team_id)}>
                            {team.team_name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              <div className="bg-white rounded-lg shadow-sm border mb-8 max-w-[calc(100%-2rem)] min-w-[360px]">
                <div className="p-6 border-b">
                  <h2 className="text-xl font-semibold">Team Members</h2>
                </div>
                <div className="divide-y">
                  {waitingForTeam || members.length === 0 ? (
                    <div className="p-8 text-center">
                      <p className="text-gray-500">
                        {waitingForTeam
                          ? "No roster until this account joins its team."
                          : "No team members found."}
                      </p>
                    </div>
                  ) : (
                    members.map((member) => (
                      <div
                        key={member.user_id}
                        className="p-4 hover:bg-gray-50"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex-1">
                            <div className="flex items-center gap-2">
                              <h3 className="font-medium">
                                {member.first} {member.last}
                              </h3>
                              {member.is_admin ? (
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">
                                  Admin
                                </span>
                              ) : (
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800">
                                  Member
                                </span>
                              )}
                              {member.user_id == user.id && (
                                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-800">
                                  You
                                </span>
                              )}
                            </div>
                            <p className="text-sm text-gray-500 mt-1">
                              {member.email}
                            </p>
                            <p className="text-sm text-gray-500 mt-1">
                              {member.team_role}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            {/* Role selector for larger screens */}
                            <div className="hidden md:flex gap-2">
                              {member.user_id != user.id && perms.setSeats && (
                                <Select
                                  value={getMemberRole(member)}
                                  onValueChange={(value) =>
                                    handleRoleChange(member.user_id, value)
                                  }
                                >
                                  <SelectTrigger className="w-[180px]">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="Player">Player</SelectItem>
                                    <SelectItem value="Coach">Coach</SelectItem>
                                    <SelectItem value="Clubhouse Manager">Clubhouse Manager</SelectItem>
                                    <SelectItem value="Team Admin">Team Admin</SelectItem>
                                    <SelectItem value="Private Widget Developer">Private Widget Developer</SelectItem>
                                  </SelectContent>
                                </Select>
                              )}
                              <AlertDialog>
                                {member.user_id != user.id && perms.setSeats && (
                                  <AlertDialogTrigger asChild>
                                    <Button size="sm" variant="destructive">
                                      Remove
                                    </Button>
                                  </AlertDialogTrigger>
                                )}
                                {member.user_id == user.id && (
                                  <AlertDialogTrigger asChild>
                                    <Button size="sm" variant="destructive">
                                      Leave
                                    </Button>
                                  </AlertDialogTrigger>
                                )}
                                <AlertDialogContent>
                                  <AlertDialogHeader>
                                    <AlertDialogTitle>
                                      {member.user_id == user.id
                                        ? "Are you sure you want to leave your team?"
                                        : `Are you sure you want to remove ${member.first} from your team?`}
                                    </AlertDialogTitle>
                                    <AlertDialogDescription>
                                      {member.user_id == user.id
                                        ? "You'll need a new invite to join again."
                                        : "They'll need a new invite to join again."}
                                    </AlertDialogDescription>
                                  </AlertDialogHeader>
                                  <AlertDialogFooter>
                                    <AlertDialogCancel>
                                      Cancel
                                    </AlertDialogCancel>
                                    <AlertDialogAction asChild>
                                      <Button
                                        className="bg-[#EF4444] hover:bg-[#f05454]"
                                        onClick={() =>
                                          removeMember(
                                            member.team_id,
                                            member.user_id,
                                            member.is_admin,
                                          )
                                        }
                                      >
                                        {member.user_id == user.id
                                          ? "Leave"
                                          : "Remove"}
                                      </Button>
                                    </AlertDialogAction>
                                  </AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            </div>

                            {/* Dropdown menu for smaller screens */}
                            <div className="md:hidden">
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button size="icon" variant="ghost">
                                    <MoreVertical className="h-5 w-5" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  {member.user_id != user.id && perms.setSeats && (
                                    <>
                                      <DropdownMenuItem
                                        onClick={() =>
                                          handleRoleChange(member.user_id, "Player")
                                        }
                                      >
                                        Set as Player
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        onClick={() =>
                                          handleRoleChange(member.user_id, "Coach")
                                        }
                                      >
                                        Set as Coach
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        onClick={() =>
                                          handleRoleChange(
                                            member.user_id,
                                            "Clubhouse Manager",
                                          )
                                        }
                                      >
                                        Set as Clubhouse Manager
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        onClick={() =>
                                          handleRoleChange(member.user_id, "Team Admin")
                                        }
                                      >
                                        Set as Team Admin
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        onClick={() =>
                                          handleRoleChange(member.user_id, "Private Widget Developer")
                                        }
                                      >
                                        Set as Private Widget Developer
                                      </DropdownMenuItem>
                                    </>
                                  )}
                                  <DropdownMenuItem
                                    onClick={(e) => handleClickRemove(e)}
                                    className="bg-[#EF4444] text-white hover:bg-[#f05454]"
                                  >
                                    {member.user_id == user.id
                                      ? "Leave"
                                      : "Remove"}
                                  </DropdownMenuItem>
                                  <AlertDialog
                                    open={dialgoueOpen}
                                    onOpenChange={setDialogueOpen}
                                  >
                                    <AlertDialogContent>
                                      <AlertDialogHeader>
                                        <AlertDialogTitle>
                                          {member.user_id == user.id
                                            ? "Are you sure you want to leave your team?"
                                            : `Are you sure you want to remove ${member.first} from your team?`}
                                        </AlertDialogTitle>
                                        <AlertDialogDescription>
                                          {member.user_id == user.id
                                            ? "You'll need a new invite to join again."
                                            : "They'll need a new invite to join again."}
                                        </AlertDialogDescription>
                                      </AlertDialogHeader>
                                      <AlertDialogFooter>
                                        <AlertDialogCancel>
                                          Cancel
                                        </AlertDialogCancel>
                                        <AlertDialogAction asChild>
                                          <Button
                                            className="bg-[#EF4444] hover:bg-[#f05454]"
                                            onClick={() => {
                                              removeMember(
                                                member.team_id,
                                                member.user_id,
                                                member.is_admin,
                                              );
                                              setDialogueOpen(false);
                                            }}
                                          >
                                            {member.user_id == user.id
                                              ? "Leave"
                                              : "Remove"}
                                          </Button>
                                        </AlertDialogAction>
                                      </AlertDialogFooter>
                                    </AlertDialogContent>
                                  </AlertDialog>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {perms.invites && (
                <InviteLinksCard
                  apiBase={activeTeamId ? `${API_URL}/api/teams/${activeTeamId}` : null}
                  title="Invite New Members"
                  description={
                    <>
                      {perms.everyRoster
                        ? `Make an invite link for ${teamName || "the team selected above"}.`
                        : "Make an invite link for your team."}{" "}
                      Choose who it&apos;s for and the account type they&apos;ll join as.
                    </>
                  }
                  accountTypesFor={inviteAccountTypesFor}
                  emptyText="No invite links are active for this team."
                  accountTypeHelp="Player and Coach: this team's roster and widgets. Clubhouse Manager: the clubhouse tools. Private Widget Developer: builds widgets for this team. Team Admin: also invites and manages members, and can only be given on a one-person link."
                />
              )}

              {false && user.teamId && (
                <div className="bg-white rounded-lg shadow-sm border p-6 mt-8">
                  <div className="flex flex-col items-center gap-4">
                    <h2 className="text-xl font-semibold">Request Team Admin Access</h2>
                    <p className="text-gray-500 text-center max-w-md">
                      Request elevated permissions to manage team members and settings
                    </p>
                    {hasPendingRequest ? (
                      <div className="p-4 bg-yellow-50 rounded-lg border border-yellow-200 w-full max-w-md">
                        <p className="text-sm text-yellow-800 text-center">
                          Your team admin request is pending approval from a site administrator.
                        </p>
                      </div>
                    ) : (
                      <Button
                        variant="outline"
                        className="flex items-center gap-2"
                        onClick={handleRequestTeamAdmin}
                      >
                        <UserPlus className="h-4 w-4" />
                        Request Team Admin
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </SidebarInset>
      </SidebarProvider>
    </ProtectedRoute>
  );
}
