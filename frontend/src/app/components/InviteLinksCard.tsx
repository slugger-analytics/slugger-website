"use client";

/**
 * Make, list and cancel invite links. Used for team links (Teams page) and
 * site links for staff accounts (Admin Staff page). The server
 * decides who may make which link; this card only offers what it allows.
 *
 * `apiBase` is the route prefix with POST /invite, GET /invites and
 * DELETE /invites/:id, e.g. `${API_URL}/api/teams/<teamId>` or
 * `${API_URL}/api/site-invites`.
 */

import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  Link as LinkIcon,
  Clipboard as ClipboardIcon,
  Info,
} from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./ui/tooltip";
import { useToast } from "@/hooks/use-toast";

/** One-person links are for one email, once, for 24 hours. Shared links are for anyone, for 7 days. */
export type InviteKind = "personal" | "shared";
const INVITE_KIND_LABELS: Record<InviteKind, string> = {
  personal: "One person (24 hours)",
  shared: "Shared link (7 days)",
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

type InviteDetails = {
  inviteId: string;
  kind: InviteKind;
  email: string | null;
  teamName: string | null;
  accountType: string;
  expiresAt: string;
};

/** How the two kinds of link differ, shown in the link-kind info tip. */
const KIND_INFO: { term: string; text: string }[] = [
  {
    term: "One person (24 hours)",
    text: "Locked to the email you type. Only that person can use it, and only once. It stops working 24 hours after you make it. Use it for a specific person, and for admin accounts.",
  },
  {
    term: "Shared link (7 days)",
    text: "Anyone who has the link can join with it, as many times as needed, for 7 days. Good for a whole group, like posting it in a team chat. Anyone it's forwarded to can join too.",
  },
];
const KIND_FOOTNOTE = "You can cancel either kind at any time.";

/** What each account type can do, shown in the account-type info tip. */
const ACCOUNT_TYPE_INFO: Record<string, string> = {
  Player: "Sees this team's roster and the team's widgets.",
  Coach: "Same access as Player, for coaching staff.",
  "Clubhouse Manager": "Only the clubhouse tools. Can't see the roster.",
  "Private Widget Developer":
    "What a Player sees, plus builds private widgets for this team.",
  "Team Admin":
    "Everything above, plus invites people, changes account types and removes members. One-person links only.",
  "Public Widget Developer":
    "Builds public widgets for the whole site and gets an API key by email. Not on a team.",
  "League Office":
    "ALPB front office. Sees every team's roster, invites people to any team, and invites other League Office staff. Can't change widgets.",
  "Website Admin":
    "Full control of the site: every team, every widget and site activity. One-person links only.",
};

/** A list of terms and what they mean, for an info tip. */
function TermList({ items }: { items: { term: string; text: string }[] }) {
  return (
    <dl className="space-y-1.5">
      {items.map(({ term, text }) => (
        <div key={term}>
          <dt className="font-semibold">{term}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  );
}

const ACTIVE_HELP =
  "Links that can still be used. Cancelling a link stops anyone new from joining with it; people who already joined keep their accounts.";
const USED_HELP = "How many people have joined with this link.";

/** A small "i" icon that explains something on hover or keyboard focus. */
function InfoTip({ label, text }: { label: string; text: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`About ${label}`}
          className="inline-flex items-center text-gray-400 hover:text-alpbBlue focus:outline-none focus-visible:text-alpbBlue"
        >
          <Info className="h-4 w-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-sm text-left leading-snug">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

const formatInviteTime = (value: string) =>
  new Date(value).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });

export function InviteLinksCard({
  apiBase,
  title,
  description,
  accountTypesFor,
  emptyText = "No invite links are active.",
}: {
  apiBase: string | null;
  title: string;
  description: ReactNode;
  /** Account types to offer for each kind of link. */
  accountTypesFor: (kind: InviteKind) => string[];
  emptyText?: string;
}) {
  const { toast } = useToast();
  const [kind, setKind] = useState<InviteKind>("personal");
  const [email, setEmail] = useState("");
  const accountTypes = accountTypesFor(kind);
  // Every type this card can give (on either kind of link), for the info tip.
  const offeredTypeInfo = Array.from(
    new Set([...accountTypesFor("personal"), ...accountTypesFor("shared")]),
  ).map((type) => ({ term: type, text: ACCOUNT_TYPE_INFO[type] ?? "" }));
  const [accountType, setAccountType] = useState(accountTypes[0] ?? "");
  const [link, setLink] = useState<string | null>(null);
  const [details, setDetails] = useState<InviteDetails | null>(null);
  const [activeInvites, setActiveInvites] = useState<ActiveInvite[]>([]);
  const [inviteToCancel, setInviteToCancel] = useState<ActiveInvite | null>(
    null,
  );

  useEffect(() => {
    if (!accountTypes.includes(accountType))
      setAccountType(accountTypes[0] ?? "");
  }, [accountTypes, accountType]);

  // A link shown for one team, kind, person or account type must not linger after any of them changes.
  useEffect(() => {
    setLink(null);
    setDetails(null);
  }, [apiBase, accountType, kind, email]);

  const loadInvites = useCallback(async () => {
    if (!apiBase) {
      setActiveInvites([]);
      return;
    }
    try {
      const response = await fetch(`${apiBase}/invites`, {
        credentials: "include",
      });
      const data = await response.json();
      setActiveInvites(data.success ? data.data : []);
    } catch (error) {
      console.error("Error loading invite links:", error);
      setActiveInvites([]);
    }
  }, [apiBase]);

  useEffect(() => {
    loadInvites();
  }, [loadInvites]);

  const generate = async () => {
    if (!apiBase) return;
    try {
      const response = await fetch(`${apiBase}/invite`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountType,
          kind,
          email: kind === "personal" ? email : undefined,
        }),
      });
      const data = await response.json();
      if (!data.success) throw new Error(data.message);
      setLink(`${window.location.origin}/register?invite=${data.token}`);
      setDetails({
        inviteId: data.inviteId,
        kind: data.kind,
        email: data.email,
        teamName: data.teamName,
        accountType: data.accountType,
        expiresAt: data.expiresAt,
      });
      loadInvites();
    } catch (error) {
      toast({
        title: "Failed to generate invite link",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    }
  };

  const cancel = async (invite: ActiveInvite) => {
    try {
      const response = await fetch(`${apiBase}/invites/${invite.inviteId}`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await response.json();
      if (!data.success) throw new Error(data.message);
      toast({ title: "Invite link cancelled", variant: "success" });
      if (details?.inviteId === invite.inviteId) {
        setLink(null);
        setDetails(null);
      }
      loadInvites();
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

  return (
    <TooltipProvider delayDuration={150}>
      <div className="bg-white rounded-lg shadow-sm border p-6">
        <div className="flex flex-col items-center gap-4">
          <h2 className="text-xl font-semibold">{title}</h2>
          <p className="text-gray-500 text-center max-w-md">{description}</p>
          <div className="flex flex-col sm:flex-row flex-wrap justify-center items-center gap-3">
            <div className="flex items-center gap-1.5">
              <Select
                value={kind}
                onValueChange={(value) => setKind(value as InviteKind)}
              >
                <SelectTrigger
                  className="w-[230px]"
                  aria-label="Kind of invite link"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(INVITE_KIND_LABELS) as InviteKind[]).map(
                    (option) => (
                      <SelectItem key={option} value={option}>
                        {INVITE_KIND_LABELS[option]}
                      </SelectItem>
                    ),
                  )}
                </SelectContent>
              </Select>
              <InfoTip
                label="link kinds"
                text={
                  <>
                    <TermList items={KIND_INFO} />
                    <p className="mt-1.5">{KIND_FOOTNOTE}</p>
                  </>
                }
              />
            </div>
            {kind === "personal" && (
              <Input
                type="email"
                className="w-[260px]"
                placeholder="Their email address"
                aria-label="Email of the person you're inviting"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            )}
            <div className="flex items-center gap-1.5">
              <Select value={accountType} onValueChange={setAccountType}>
                <SelectTrigger
                  className="w-[230px]"
                  aria-label="Account type for the invite"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {accountTypes.map((type) => (
                    <SelectItem key={type} value={type}>
                      {type}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <InfoTip
                label="account types"
                text={<TermList items={offeredTypeInfo} />}
              />
            </div>
            <Button
              variant="outline"
              className="flex items-center gap-2"
              onClick={generate}
              disabled={
                !apiBase ||
                !accountType ||
                (kind === "personal" && !email.trim())
              }
            >
              <LinkIcon className="h-4 w-4" />
              Generate Invite Link
            </Button>
          </div>

          {link && details && (
            <div className="w-full mt-4">
              <div className="p-4 bg-gray-50 rounded-lg border">
                <p className="text-sm font-medium text-gray-600 mb-1">
                  Invite link
                  {details.teamName ? ` for ${details.teamName},` : ""} joining
                  as {details.accountType}:
                </p>
                <p className="text-xs text-gray-500 mb-2">
                  {details.kind === "personal"
                    ? `Only ${details.email} can use this link, once, until ${formatInviteTime(details.expiresAt)}.`
                    : `Anyone with this link can join until ${formatInviteTime(details.expiresAt)}. Share it only with the people you mean to invite.`}
                </p>
                <div className="w-full p-3 bg-white rounded border break-all text-sm font-mono text-gray-700">
                  {link}
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  className="flex items-center gap-2 mt-4"
                  onClick={async () => {
                    await navigator.clipboard.writeText(link);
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
            <h3 className="text-base font-semibold mb-2 flex items-center gap-1.5">
              Active invite links
              <InfoTip label="active invite links" text={ACTIVE_HELP} />
            </h3>
            {activeInvites.length === 0 ? (
              <p className="text-sm text-gray-500">{emptyText}</p>
            ) : (
              <div className="overflow-x-auto">
                <table
                  className="w-full text-sm"
                  aria-label="Active invite links"
                >
                  <thead>
                    <tr className="text-left text-gray-500 border-b">
                      <th className="py-2 pr-3 font-medium">For</th>
                      <th className="py-2 pr-3 font-medium">Account type</th>
                      <th className="py-2 pr-3 font-medium">Made by</th>
                      <th className="py-2 pr-3 font-medium">Expires</th>
                      <th className="py-2 pr-3 font-medium">
                        <span className="inline-flex items-center gap-1">
                          Used
                          <InfoTip label="the Used count" text={USED_HELP} />
                        </span>
                      </th>
                      <th className="py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {activeInvites.map((invite) => (
                      <tr
                        key={invite.inviteId}
                        className="border-b last:border-0"
                      >
                        <td className="py-2 pr-3">
                          {invite.kind === "personal"
                            ? invite.email
                            : "Anyone with the link"}
                        </td>
                        <td className="py-2 pr-3">{invite.accountType}</td>
                        <td className="py-2 pr-3">{invite.createdBy ?? "—"}</td>
                        <td className="py-2 pr-3 whitespace-nowrap">
                          {formatInviteTime(invite.expiresAt)}
                        </td>
                        <td className="py-2 pr-3">{invite.useCount}</td>
                        <td className="py-2 text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setInviteToCancel(invite)}
                          >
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
        <AlertDialog
          open={inviteToCancel !== null}
          onOpenChange={(open) => !open && setInviteToCancel(null)}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Cancel this invite link?</AlertDialogTitle>
              <AlertDialogDescription>
                {inviteToCancel?.kind === "personal"
                  ? `${inviteToCancel?.email} won't be able to use it to join.`
                  : "Nobody will be able to use it to join. People who already joined keep their accounts."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep it</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => inviteToCancel && cancel(inviteToCancel)}
              >
                Cancel link
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </TooltipProvider>
  );
}
