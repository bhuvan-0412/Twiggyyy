import { redirect } from "next/navigation";
import { ProfileForm } from "@/components/account-forms";
import { publicProfile } from "@/server/auth";
import { sessionUser } from "@/server/http";

export default async function ProfilePage() {
  const user = await sessionUser();
  if (!user) redirect("/login");
  return <ProfileForm profile={publicProfile(user)} />;
}
