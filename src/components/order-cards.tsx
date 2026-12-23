"use client";

import { useEffect, useState } from "react";
import { rupees, type Order } from "./api";

export type Bill = {
  restaurant: { name: string }; items: Order["items"]; total: number; delivery_address: string; eta_minutes: number;
  over_budget: boolean; budget: number;
};

const Lines = ({ items }: { items: Order["items"] }) => (
  <ul className="lines">{items.map((i) => (
    <li key={i.dish_id}><span>{i.quantity} × {i.name}</span><span className="num">{rupees(i.line_total)}</span></li>))}
  </ul>
);

const Confirm = ({ onYes, onChange, label }: { onYes: () => void; onChange: () => void; label: string }) => (
  <div className="actions">
    <button className="primary" onClick={onYes}>{label}</button>
    <button className="secondary" onClick={onChange}>Change something</button>
  </div>
);

type Actions = { active: boolean; onYes: () => void; onChange: () => void };

export function BillCard({ bill, active, onYes, onChange }: { bill: Bill } & Actions) {
  return (
    <section className="card" aria-label="Your bill">
      <h2>{bill.restaurant.name}</h2>
      <Lines items={bill.items} />
      <p className="total"><span>Total</span><span className="num">{rupees(bill.total)}</span></p>
      <p className="muted">About {bill.eta_minutes} minutes to {bill.delivery_address}</p>
      {bill.over_budget && <p className="notice">This is above your usual budget of {rupees(bill.budget)}.</p>}
      {active && <Confirm onYes={onYes} onChange={onChange} label="Yes, place the order" />}
    </section>
  );
}

export function SecondConfirmCard({ total, active, onYes, onChange }: { total: number } & Actions) {
  return (
    <section className="card" aria-label="Confirm a large order">
      <h2>Nothing is ordered yet</h2>
      <p>This order comes to <strong className="num">{rupees(total)}</strong>. We ask twice for anything above ₹2,000.</p>
      {active && <Confirm onYes={onYes} onChange={onChange} label="Yes, place the order" />}
    </section>
  );
}

const STEPS = [
  ["PLACED", "Placed"], ["ACCEPTED", "Accepted"], ["PREPARING", "Preparing"], ["OUT_FOR_DELIVERY", "On its way"], ["DELIVERED", "Delivered"],
] as const;

export function OrderCard({ initial }: { initial: Order }) {
  const [order, setOrder] = useState(initial);
  const ended = order.status === "DELIVERED" || order.status === "CANCELLED";

  useEffect(() => {
    if (ended) return;
    const events = new EventSource(`/api/orders/${initial.order_id}/events`);
    events.onmessage = (event) => setOrder(JSON.parse(event.data) as Order);
    return () => events.close();
  }, [initial.order_id, ended]);

  const reached = STEPS.findIndex(([status]) => status === order.status);
  return (
    <section className="card" aria-label="Order status">
      <h2>{order.restaurant.name}</h2>
      <Lines items={order.items} />
      <p className="total"><span>Total</span><span className="num">{rupees(order.total)}</span></p>
      {order.status === "CANCELLED" ? <p className="notice">This order was cancelled.</p> : (
        <ol className="steps" aria-live="polite">{STEPS.map(([status, label], i) => (
          <li key={status} data-state={i < reached || order.status === "DELIVERED" ? "done" : i === reached ? "now" : "next"}
            aria-current={i === reached ? "step" : undefined}>{label}</li>))}
        </ol>)}
    </section>
  );
}
