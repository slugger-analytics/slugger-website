import { redirect } from "next/navigation";

/** The developer approval queue was replaced by invite links on the Admin Staff page. */
export default function PendingDevelopersPage() {
  redirect("/admin-staff");
}
