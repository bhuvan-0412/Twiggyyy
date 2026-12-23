import { redirect } from "next/navigation";
import { ProfileForm } from "@/components/account-forms";
import { sessionUser } from "@/server/http";

export default async function SignupPage() {
  if (await sessionUser()) redirect("/");
  return <ProfileForm />;
}
