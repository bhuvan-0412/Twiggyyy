import { redirect } from "next/navigation";
import { Genie } from "@/components/genie";
import { loadChat } from "@/server/agent/genie";
import { viewCart } from "@/server/cart";
import { getDb } from "@/server/db";
import { sessionUser } from "@/server/http";

export default async function Home() {
  const user = await sessionUser();
  if (!user) redirect("/login");
  const db = await getDb();
  const [messages, cart] = await Promise.all([loadChat(db, user.id), viewCart(db, user)]);
  return <Genie name={user.name} diet={user.diet} allergens={user.allergens} city={user.city} initialMessages={messages} initialCart={cart} />;
}
