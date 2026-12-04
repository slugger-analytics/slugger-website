"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import SubmitButton from "../components/input/SubmitButton";
import { RoleType, signUpUser } from "../../api/auth";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/app/components/ui/card";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/app/components/ui/select";
import { Separator } from "@/app/components/ui/separator";
import LogoButton from "../components/navbar/LogoButton";
import dynamic from "next/dynamic";
import { useToast } from "@/hooks/use-toast";
import { validatePassword } from "@/lib/utils";
import Link from "next/link";
import { API_URL } from "@/api/config";

const initialSubmitStatus = {
  message: "",
  textClass: "text-black",
};

const PasswordRequirements = dynamic(() => import("./PasswordRequirements"), {
  ssr: false,
});

export function SignupForm() {
  const [submitStatus, setSubmitStatus] = useState(initialSubmitStatus);
  const router = useRouter();
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [invitedTeam, setInvitedTeam] = useState<{
    team_name: string;
    team_id: string;
  } | null>(null);
  const [invitedAccountType, setInvitedAccountType] = useState<string | null>(null);
  const [inviteProblem, setInviteProblem] = useState<string | null>(null);
  // A one-person invite only works for this email, so the field is locked to it.
  const [invitedEmail, setInvitedEmail] = useState<string | null>(null);
  const { toast } = useToast();
  const [accountType, setAccountType] = useState("");

  useEffect(() => {
    const fetchInvitedTeam = async () => {
      const searchParams = new URLSearchParams(window.location.search);
      const inviteTokenFromUrl = searchParams.get("invite");
      setInviteToken(inviteTokenFromUrl);

      if (inviteTokenFromUrl) {
        try {
          const response = await fetch(`${API_URL}/api/teams/validate-invite`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ inviteToken: inviteTokenFromUrl }),
          });

          const data = await response.json().catch(() => ({}));
          if (!response.ok || !data.success) {
            setInviteProblem(data.message || "This invite link is invalid or has expired. Ask for a new one.");
            return;
          }
          setInvitedTeam(data.team);
          setInvitedAccountType(data.accountType ?? null);
          setInvitedEmail(data.kind === "personal" && data.email ? data.email : null);
        } catch (error) {
          console.error("Error validating invite:", error);
          setInviteProblem("We couldn't check this invite link. Try again in a moment.");
        }
      }
    };

    fetchInvitedTeam();
  }, []);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const data = Object.fromEntries(formData.entries());

    // Add password validation
    const password = data["password"] as string;
    const confirmPassword = data["confirm-password"] as string;

    const { isValid, error } = validatePassword(password);
    if (!isValid) {
      toast({
        title: "Error",
        description: error,
        variant: "destructive",
      });
      return;
    }

    if (password !== confirmPassword) {
      toast({
        title: "Passwords do not match",
        variant: "destructive",
      });
      return;
    }

    // Checks if a valid account type has been selected by the user
    if (!(data["account-type"] as RoleType)) {
      toast({
        title: "Invalid account type",
        description: "Please select a valid account type",
        variant: "destructive",
      });
      return;
    }

    // Checks if the user is trying to create an admin account without permission
    if (data["account-type"] === "admin") {
      toast({
        title: "You must have permission from an administrator to create an admin account",
        description: "Please select a different account type",
        variant: "destructive",
      });
      return;
    }

    const searchParams = new URLSearchParams(window.location.search);
    const inviteToken = searchParams.get("invite");

    try {
      const userData = {
        email: data["email"] as string,
        password: data["password"] as string,
        firstName: data["first-name"] as string,
        lastName: data["last-name"] as string,
        role: data["account-type"] as RoleType,
        teamId: invitedTeam ? invitedTeam.team_id : undefined,
        inviteToken: inviteToken || undefined,
      };

      await signUpUser(userData);
      setSubmitStatus({
        message:
          "Account created! Please check your email for confirmation code.",
        textClass: "text-green-600",
      });
      const isDeveloper = userData.role === "widget developer";
      setTimeout(() => router.push(
        `/confirm?email=${encodeURIComponent(userData.email)}${isDeveloper ? '&type=developer' : ''}`),
        isDeveloper ? 2000 : 200
      );
    } catch (error) {
      setSubmitStatus({
        message:
          error instanceof Error
            ? error.message
            : "Sign up failed. Please try again.",
        textClass: "text-red-600",
      });
      console.error("Sign up error:", error);
    }
  };

  return (
    <Card className="w-[450px] max-w-[calc(100%-2rem)] py-10 px-5">
      <CardHeader className="flex flex-col items-center justify-center">
        <div className="mb-2">
          <LogoButton width={70} height={70} />
        </div>
        <CardTitle className="text-alpbBlue">
          Get started with SLUGGER
        </CardTitle>
      </CardHeader>
      <CardContent>
        {inviteProblem && (
          <div className="mb-4 p-4 bg-red-50 rounded-md">
            <p className="text-sm text-red-700">{inviteProblem}</p>
            <p className="text-xs text-red-600 mt-1">
              You can still create an account below, but it won&apos;t be added to a team.
            </p>
          </div>
        )}
        {invitedTeam && (
          <div className="mb-4 p-4 bg-blue-50 rounded-md">
            <p className="text-sm text-blue-600">
              You&apos;ve been invited to join <strong>{invitedTeam.team_name}</strong>
              {invitedAccountType && (
                <>
                  {" "}as a <strong>{invitedAccountType}</strong>
                </>
              )}
              .
            </p>
            {invitedEmail && (
              <p className="text-xs text-blue-600 mt-1">
                This invite is for <strong>{invitedEmail}</strong> and works once.
              </p>
            )}
            <div className="mt-2">
              <Link
                href={`/sign-in?invite=${encodeURIComponent(inviteToken || "")}`}
                className="text-sm text-[#2272B4] underline"
              >
                Already have an account? Sign in instead
              </Link>
            </div>
          </div>
        )}
        <form onSubmit={handleSubmit}>
          <div className="grid w-full items-center gap-4">
            <div className="flex flex-col space-y-1.5">
              <Label htmlFor="first-name">First name</Label>
              <Input
                id="first-name"
                name="first-name"
                type="text"
                required={true}
              />
            </div>
            <div className="flex flex-col space-y-1.5">
              <Label htmlFor="last-name">Last name</Label>
              <Input
                id="last-name"
                name="last-name"
                type="text"
                required={true}
              />
            </div>
            <div className="flex flex-col space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                required={true}
                placeholder="your@email.com"
                {...(invitedEmail
                  ? { value: invitedEmail, readOnly: true, className: "bg-gray-50" }
                  : {})}
              />
            </div>
            <div className="flex flex-col space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                name="password"
                type="password"
                required={true}
                placeholder="Password"
              />
              <PasswordRequirements />
            </div>
            <div className="flex flex-col space-y-1.5">
              <Label htmlFor="confirm-password">Confirm password</Label>
              <Input
                id="confirm-password"
                name="confirm-password"
                type="password"
                required={true}
                placeholder="Confirm password"
              />
            </div>
            <Separator className="my-4" />
            {!invitedTeam ? (
              <div className="flex flex-col space-y-1.5">
                <Select
                  value={accountType || undefined}
                  onValueChange={setAccountType}
                  required={true}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select an account type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="team side">Team Side</SelectItem>
                      <SelectItem value="widget developer">Site Side</SelectItem>
                      <SelectItem value="public">Public Access Account</SelectItem>
                      {/*<SelectItem value="master">Master</SelectItem>
                      <SelectItem value="admin">Admin</SelectItem>
                      */}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <input type="hidden" name="account-type" value={accountType} />
              </div>
            ) : (
              <div className="flex flex-col space-y-1.5">
                <p className="text-sm text-gray-600">
                  Your account type is set by your invite
                  {invitedAccountType ? `: ${invitedAccountType}` : ""}. Your team admin can change it later.
                </p>
                <input type="hidden" name="account-type" value="league" />
              </div>
            )}
          </div>
          <SubmitButton btnText="Sign up" className="mt-8" />
        </form>
      </CardContent>
      <div className="flex justify-center text-sm">
        <p className={submitStatus?.textClass}>{submitStatus?.message}</p>
      </div>
    </Card>
  );
}
