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
  Link as LinkIcon,
  Clipboard as ClipboardIcon,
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
  getTeams,
  updateMemberRole,
} from "@/api/teams";
import { permissionsForSeat, resolveAccountSeat, seatLabel, SEATS } from "@/lib/accountPermissions";

/** Account types an invite can give. The server checks who may give which. */
const INVITE_ACCOUNT_TYPES = ["Player", "Coach", "Clubhouse Manager", "Private Widget Developer", "Team Admin"];
/** One-person links are for one email, once, for 24 hours. Shared links are for anyone, for 7 days. */
type InviteKind = "personal" | "shared";
const INVITE_KIND_LABELS: Record<InviteKind, string> = {
  personal: "One person (24 hours)",
  shared: "Shared team link (7 days)",
};
type ActiveInvite = {
  inviteId: string;
  kind: InviteKind;
  accountType: string;
  email: string | null;
  createdAt: string;
  expiresAt: string;
  useCount: number;
  createdBy: string | null;
};
const formatInviteTime = (value: string) =>
  new Date(value).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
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
import { Input } from "../components/ui/input";
import { TeamMember } from "@/data/types";
import { API_URL } from "@/api/config";

export default function TeamPage() {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [teamName, setTeamName] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteAccountType, setInviteAccountType] = useState("Player");
  const [inviteKind, setInviteKind] = useState<InviteKind>("personal");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteDetails, setInviteDetails] = useState<{
    teamName: string;
    accountType: string;
    expiresAt: string;
    kind: InviteKind;
    email: string | null;
    inviteId: string;
  } | null>(null);
  const [activeInvites, setActiveInvites] = useState<ActiveInvite[]>([]);
  const [inviteToCancel, setInviteToCancel] = useState<ActiveInvite | null>(null);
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
  // Same rules as the server: only website admins can invite someone as
  // Team Admin, and only through a one-person link.
  const inviteAccountTypes = INVITE_ACCOUNT_TYPES.filter(
    (type) => type !== "Team Admin" || (seat === SEATS.WEBSITE_ADMIN && inviteKind === "personal"),
  );
  useEffect(() => {
    if (!inviteAccountTypes.includes(inviteAccountType)) setInviteAccountType("Player");
  }, [inviteAccountTypes, inviteAccountType]);
  // A link shown for one team, kind, person or account type must not linger after any of them changes.
  useEffect(() => {
    setInviteLink(null);
    setInviteDetails(null);
  }, [activeTeamId, inviteAccountType, inviteKind, inviteEmail]);

  const fetchActiveInvites = useCallback(async () => {
    if (!perms.invites || !activeTeamId) {
      setActiveInvites([]);
      return;
    }
    try {
      const response = await fetch(`${API_URL}/api/teams/${activeTeamId}/invites`, { credentials: "include" });
      const data = await response.json();
      setActiveInvites(data.success ? data.data : []);
    } catch (error) {
      console.error("Error loading invite links:", error);
      setActiveInvites([]);
    }
  }, [perms.invites, activeTeamId]);

  useEffect(() => {
    fetchActiveInvites();
  }, [fetchActiveInvites]);

  const cancelInviteLink = async (invite: ActiveInvite) => {
    try {
      const response = await fetch(`${API_URL}/api/teams/${activeTeamId}/invites/${invite.inviteId}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await response.json();
      if (!data.success) throw new Error(data.message);
      toast({ title: "Invite link cancelled", variant: "success" });
      if (inviteDetails?.inviteId === invite.inviteId) {
        setInviteLink(null);
        setInviteDetails(null);
      }
      fetchActiveInvites();
    } catch (error) {
      toast({
        title: "Couldn't cancel the invite link",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    } finally {
      setInviteToCancel(null);
    }
  };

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
          const allTeams = await getTeams();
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

  const generateInviteLink = async () => {
    if (!activeTeamId) {
      toast({ title: "Choose a team first", variant: "destructive" });
      return;
    }
    try {
      // The invite is for the team on screen: your own team, or the team a
      // website admin picked. The account type is set here, not by the invitee.
      const response = await fetch(
        `${API_URL}/api/teams/${activeTeamId}/invite`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            accountType: inviteAccountType,
            kind: inviteKind,
            email: inviteKind === "personal" ? inviteEmail : undefined,
          }),
        },
      );
      const data = await response.json();

      if (data.success) {
        const link = `${window.location.origin}/register?invite=${data.token}`;
        setInviteLink(link);
        setInviteDetails({
          teamName: data.teamName,
          accountType: data.accountType,
          expiresAt: data.expiresAt,
          kind: data.kind,
          email: data.email,
          inviteId: data.inviteId,
        });
        fetchActiveInvites();
      } else {
        toast({
          title: "Failed to generate invite link",
          description: data.message,
          variant: "destructive",
        });
      }
    } catch (error) {
      console.error("Error generating invite link:", error);
      toast({
        title: "Failed to generate invite link",
        variant: "destructive",
      });
    }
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

              {perms.invites && <div className="bg-white rounded-lg shadow-sm border p-6">
                <div className="flex flex-col items-center gap-4">
                  <h2 className="text-xl font-semibold">Invite New Members</h2>
                  <p className="text-gray-500 text-center max-w-md">
                    {perms.everyRoster
                      ? `Make an invite link for ${teamName || "the team selected above"}.`
                      : "Make an invite link for your team."}{" "}
                    Choose who it&apos;s for and the account type they&apos;ll join as.
                  </p>
                  <div className="flex flex-col sm:flex-row flex-wrap justify-center items-center gap-3">
                    <Select value={inviteKind} onValueChange={(value) => setInviteKind(value as InviteKind)}>
                      <SelectTrigger className="w-[230px]" aria-label="Kind of invite link">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.keys(INVITE_KIND_LABELS) as InviteKind[]).map((kind) => (
                          <SelectItem key={kind} value={kind}>
                            {INVITE_KIND_LABELS[kind]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {inviteKind === "personal" && (
                      <Input
                        type="email"
                        className="w-[260px]"
                        placeholder="Their email address"
                        aria-label="Email of the person you're inviting"
                        value={inviteEmail}
                        onChange={(event) => setInviteEmail(event.target.value)}
                      />
                    )}
                    <Select value={inviteAccountType} onValueChange={setInviteAccountType}>
                      <SelectTrigger className="w-[230px]" aria-label="Account type for the invite">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {inviteAccountTypes.map((type) => (
                          <SelectItem key={type} value={type}>
                            {type}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      variant="outline"
                      className="flex items-center gap-2"
                      onClick={generateInviteLink}
                      disabled={!activeTeamId || (inviteKind === "personal" && !inviteEmail.trim())}
                    >
                      <LinkIcon className="h-4 w-4" />
                      Generate Invite Link
                    </Button>
                  </div>

                  {inviteLink && (
                    <div className="w-full mt-4">
                      <div className="p-4 bg-gray-50 rounded-lg border">
                        <p className="text-sm font-medium text-gray-600 mb-1">
                          Invite link
                          {inviteDetails && ` for ${inviteDetails.teamName}, joining as ${inviteDetails.accountType}`}:
                        </p>
                        {inviteDetails && (
                          <p className="text-xs text-gray-500 mb-2">
                            {inviteDetails.kind === "personal"
                              ? `Only ${inviteDetails.email} can use this link, once, until ${formatInviteTime(inviteDetails.expiresAt)}.`
                              : `Anyone with this link can join until ${formatInviteTime(inviteDetails.expiresAt)}. Share it only with the people you mean to invite.`}
                          </p>
                        )}
                        <div className="w-full p-3 bg-white rounded border break-all text-sm font-mono text-gray-700">
                          {inviteLink}
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="flex items-center gap-2 mt-4"
                          onClick={async () => {
                            await navigator.clipboard.writeText(inviteLink);
                            toast({
                              title: "Invite link copied to clipboard!",
                              variant: "success",
                            });
                          }}
                        >
                          <ClipboardIcon className="h-4 w-4" />
                          Copy to Clipboard
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="w-full mt-4">
                    <h3 className="text-base font-semibold mb-2">Active invite links</h3>
                    {activeInvites.length === 0 ? (
                      <p className="text-sm text-gray-500">No invite links are active for this team.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm" aria-label="Active invite links">
                          <thead>
                            <tr className="text-left text-gray-500 border-b">
                              <th className="py-2 pr-3 font-medium">For</th>
                              <th className="py-2 pr-3 font-medium">Account type</th>
                              <th className="py-2 pr-3 font-medium">Made by</th>
                              <th className="py-2 pr-3 font-medium">Expires</th>
                              <th className="py-2 pr-3 font-medium">Used</th>
                              <th className="py-2" />
                            </tr>
                          </thead>
                          <tbody>
                            {activeInvites.map((invite) => (
                              <tr key={invite.inviteId} className="border-b last:border-0">
                                <td className="py-2 pr-3">
                                  {invite.kind === "personal" ? invite.email : "Anyone with the link"}
                                </td>
                                <td className="py-2 pr-3">{invite.accountType}</td>
                                <td className="py-2 pr-3">{invite.createdBy ?? "—"}</td>
                                <td className="py-2 pr-3 whitespace-nowrap">{formatInviteTime(invite.expiresAt)}</td>
                                <td className="py-2 pr-3">{invite.useCount}</td>
                                <td className="py-2 text-right">
                                  <Button variant="outline" size="sm" onClick={() => setInviteToCancel(invite)}>
                                    Cancel
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
                <AlertDialog open={inviteToCancel !== null} onOpenChange={(open) => !open && setInviteToCancel(null)}>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Cancel this invite link?</AlertDialogTitle>
                      <AlertDialogDescription>
                        {inviteToCancel?.kind === "personal"
                          ? `${inviteToCancel?.email} won't be able to use it to join.`
                          : "Nobody will be able to use it to join. People who already joined stay on the team."}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Keep it</AlertDialogCancel>
                      <AlertDialogAction onClick={() => inviteToCancel && cancelInviteLink(inviteToCancel)}>
                        Cancel link
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>}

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
