"use client";

import { useEffect, useState } from "react";
import { api, rupees, type Order } from "./api";
import { Food, FoodIcon } from "./food";
import { Icon } from "./icons";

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

export function BillCard({ bill, safety, active, onYes, onChange }: { bill: Bill; safety: string } & Actions) {
  return (
    <section className="card" aria-label="Your bill">
      <div className="stage"><Food dish={bill.items[0]?.name ?? ""} /></div>
      <div className="card-body">
        <h2>{bill.restaurant.name}</h2>
        <p className="big-price num">{rupees(bill.total)}</p>
        <ul className="facts">
          <li><Icon name="clock" />{bill.eta_minutes} min</li>
          <li><Icon name="shield" />{safety}</li>
        </ul>
        <Lines items={bill.items} />
        <p className="muted with-icon"><Icon name="pin" />{bill.delivery_address}</p>
        {bill.over_budget && <p className="notice">This is above your usual budget of {rupees(bill.budget)}.</p>}
        {active && <Confirm onYes={onYes} onChange={onChange} label={`Yes, order for ${rupees(bill.total)}`} />}
      </div>
    </section>
  );
}

export function SecondConfirmCard({ total, active, onYes, onChange }: { total: number } & Actions) {
  return (
    <section className="card" aria-label="Confirm a large order">
      <div className="card-body">
        <h2>Nothing is ordered yet</h2>
        <p>This order comes to <strong className="num">{rupees(total)}</strong>. We ask twice for anything above ₹2,000.</p>
        {active && <Confirm onYes={onYes} onChange={onChange} label={`Yes, order for ${rupees(total)}`} />}
      </div>
    </section>
  );
}

const STEPS = [
  ["PLACED", "Placed"], ["ACCEPTED", "Accepted"], ["PREPARING", "Being prepared"], ["OUT_FOR_DELIVERY", "On its way"], ["DELIVERED", "Delivered"],
] as const;

export function OrderCard({ initial }: { initial: Order }) {
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState("");
  const cancelled = order.status === "CANCELLED";
  const ended = order.status === "DELIVERED" || cancelled;

  useEffect(() => {
    if (ended) return;
    const events = new EventSource(`/api/orders/${initial.order_id}/events`);
    events.onmessage = (event) => setOrder(JSON.parse(event.data) as Order);
    return () => events.close();
  }, [initial.order_id, ended]);

  const cancel = async () => {
    setError("");
    try { setOrder(await api<Order>(`/api/orders/${order.order_id}/cancel`, "POST")); } catch (e) { setError((e as Error).message); }
  };

  const reached = STEPS.findIndex(([status]) => status === order.status);
  const dish = order.items[0]?.name ?? "";
  return (
    <section className="order tile" data-ended={ended || undefined} aria-label={`Order from ${order.restaurant.name}`}>
      <header><FoodIcon dish={dish} /><h2>{order.restaurant.name}</h2><span className="price num">{rupees(order.total)}</span></header>
      <Food dish={dish} />
      <div className="order-end">
        <Lines items={order.items} />
        {!cancelled && <ol className="steps" aria-hidden="true">{STEPS.map(([status], i) => <li key={status} data-reached={i <= reached || undefined} />)}</ol>}
        <p className="status" role="status">
          <strong>{cancelled ? "Cancelled" : STEPS[reached]?.[1]}</strong>
          {!ended && <span>about {order.eta_minutes} minutes in all</span>}
          {order.can_cancel && <button className="link" onClick={cancel}>Cancel order</button>}
        </p>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </section>
  );
}
