import { redirect } from "next/navigation";
import { LoginForm } from "@/components/account-forms";
import { sessionUser } from "@/server/http";

export default async function LoginPage() {
  if (await sessionUser()) redirect("/");
  return <LoginForm />;
}
