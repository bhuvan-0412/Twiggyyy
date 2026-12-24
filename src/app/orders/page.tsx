import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { OrderCard } from "@/components/order-cards";
import { getDb } from "@/server/db";
import { sessionUser } from "@/server/http";
import { listOrders } from "@/server/orders";

export const metadata: Metadata = { title: "Your orders | Twiggy Genie" };

export default async function OrdersPage() {
  const user = await sessionUser();
  if (!user) redirect("/login");
  const orders = await listOrders(await getDb(), user.id);
  return (
    <div className="page">
      <AppHeader city={user.city} />
      <main className="panel">
        <h1>Your orders</h1>
        {orders.length === 0
          ? <div className="empty"><p>You haven&apos;t ordered yet. Tell Genie what you feel like, and your order will show up here.</p><Link href="/" className="primary">Find something to eat</Link></div>
          : <div className="orders">{orders.map((order) => <OrderCard key={order.order_id} initial={order} />)}</div>}
      </main>
    </div>
  );
}
