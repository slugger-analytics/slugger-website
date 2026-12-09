import { redirect } from "next/navigation";

/** Team admins are managed on each team's page (change account type or remove). */
export default function TeamAdminsPage() {
  redirect("/team-page");
}
