"use client";

import { useRouter } from "next/navigation";
import { useSearchParams } from "next/navigation";
import SubmitButton from "../components/input/SubmitButton";
import { loginUser } from "../../api/auth";
import { useAuth } from "../contexts/AuthContext";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/app/components/ui/card";
import { Input } from "@/app/components/ui/input";
import LogoButton from "../components/navbar/LogoButton";
import { setUser } from "@/lib/userStore";
import { permissionsForSeat, resolveAccountSeat } from "@/lib/accountPermissions";
import { LoginType, UserAPIResType } from "@/data/types";
import { useToast } from "@/hooks/use-toast";
import Link from "next/link";

const LoginForm = () => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { setIdToken, setAccessToken, setLoading, storeTokens } = useAuth();
  const { toast } = useToast();

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const email = formData.get("email") as string;
    const password = formData.get("password") as string;
    const inviteToken = searchParams.get("invite") || undefined;

    try {
      setLoading(true);
      const result = (await loginUser(email, password, inviteToken)) as LoginType;
      // TODO set user info here!!!
      console.log("[LoginForm] Login successful, storing tokens...");
      console.log("[LoginForm] authData:", {
        accessToken: result.authData.accessToken?.substring(0, 50) + "...",
        idToken: result.authData.idToken?.substring(0, 50) + "...",
        expiresIn: result.authData.expiresIn,
      });
      
      setUser(result.user);
      setAccessToken(result.authData.accessToken); // Set the access token in the context
      setIdToken(result.authData.idToken); // Set the ID token in the context
      
      // Store tokens with expiry for widget integration (include user info)
      storeTokens(result.authData, result.user);
      
      // Verify storage
      console.log("[LoginForm] Tokens stored. Checking localStorage...");
      const stored = localStorage.getItem("slugger_auth_tokens");
      console.log("[LoginForm] localStorage result:", stored ? "STORED" : "NOT STORED");
      console.log("[LoginForm] Current origin:", window.location.origin);

      if (inviteToken && result.inviteAccepted) {
        toast({
          title: result.inviteTeamName ? "Team invite accepted" : "Invite accepted",
          description: result.inviteTeamName
            ? `You have joined ${result.inviteTeamName}.`
            : result.inviteAccountType === "Public Widget Developer"
              ? "Your account is now a Public Widget Developer. Your API key is on its way by email."
              : `Your account is now ${result.inviteAccountType ?? "updated"}.`,
          variant: "success",
        });
      }

      // Handle successful login and redirect based on user role
      const signedInSeat = resolveAccountSeat({
        role: result.user.role,
        is_admin: result.user.is_admin,
        teamId: result.user.teamId,
        teamRole: typeof result.user.teamRole === "string" ? result.user.teamRole : undefined,
      });
      const signedInPerms = permissionsForSeat(signedInSeat);
      if (signedInPerms.home) {
        router.push("/homepage");
      } else if (signedInPerms.approveSite) {
        router.push("/admin-staff");
      } else {
        router.push("/around-league");
      }
    } catch (error) {
      toast({
        title: "Login failed",
        description:
          error instanceof Error
            ? error.message
            : "Please check your credentials and try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="w-[450px] max-w-[calc(100%-2rem)] pb-5 px-5">
      <CardHeader className="flex flex-col items-center justify-center">
        <div className="mb-2">
          <LogoButton width={70} height={70} />
        </div>
        <CardDescription>Sign in to continue to SLUGGER</CardDescription>
      </CardHeader>
      <CardContent>
        {searchParams.get("invite") && (
          <div className="mb-4 p-4 bg-blue-50 rounded-md">
            <p className="text-sm text-blue-600">
              You were invited to join a team. Sign in to accept the invite.
            </p>
          </div>
        )}
        <form onSubmit={handleSubmit}>
          <div className="grid w-full items-center gap-4">
            <div className="flex flex-col space-y-1.5">
              <Input
                name="email"
                type="email"
                required={true}
                placeholder="Email"
              />
            </div>
            <div className="flex flex-col space-y-1.5">
              <Input
                name="password"
                type="password"
                required={true}
                placeholder="Password"
              />
            </div>
          </div>
          <SubmitButton btnText="Continue" className="mt-8" />
          <div className="flex items-center justify-center mt-5">
            <Link href="/reset-password" className="text-[#2272B4] text-xs">
              Forgot your password?
            </Link>
          </div>
        </form>
      </CardContent>
    </Card>
  );
};

export default LoginForm;
