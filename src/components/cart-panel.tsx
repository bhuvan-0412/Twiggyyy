"use client";

import { rupees, type Cart } from "./api";
import { FoodIcon } from "./food";
import { Icon } from "./icons";

type Props = { cart: Cart; disabled: boolean; error: string; onQuantity: (dishId: string, quantity: number) => void; onReview: () => void };

export function CartPanel({ cart, disabled, error, onQuantity, onReview }: Props) {
  if (cart.items.length === 0) {
    return <div className="cart-body"><p className="muted">Nothing here yet. Tell Genie what you feel like, or tap a dish, and it will appear here with its price.</p></div>;
  }
  return (
    <div className="cart-body">
      <p className="cart-from"><strong>{cart.restaurant?.name}</strong><span className="with-icon"><Icon name="clock" />{cart.eta_minutes} min</span></p>
      <ul className="cart-items">{cart.items.map((item) => {
        const problem = cart.problems.find((p) => p.dish_id === item.dish_id);
        return (
          <li key={item.dish_id}>
            <FoodIcon dish={item.name} />
            <span>{item.name}{problem && <small className="error">{problem.reason}</small>}</span>
            <span className="num">{rupees(item.line_total)}</span>
            {problem ? <button className="secondary" disabled={disabled} onClick={() => onQuantity(item.dish_id, 0)}>Remove<span className="sr-only"> {item.name}</span></button> : (
            <span className="stepper">
              <button disabled={disabled} onClick={() => onQuantity(item.dish_id, item.quantity - 1)}
                aria-label={item.quantity === 1 ? `Remove ${item.name}` : `One less ${item.name}`}><Icon name="minus" /></button>
              <span className="num" aria-label={`${item.quantity} in cart`}>{item.quantity}</span>
              <button disabled={disabled} onClick={() => onQuantity(item.dish_id, item.quantity + 1)} aria-label={`One more ${item.name}`}><Icon name="plus" /></button>
            </span>)}
          </li>);
      })}</ul>
      <p className="total"><span>Total</span><span className="num">{rupees(cart.total)}</span></p>
      {cart.over_budget && <p className="notice">Above your usual budget of {rupees(cart.budget)}.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={disabled || cart.problems.length > 0} onClick={onReview}>Review order</button>
    </div>
  );
}
