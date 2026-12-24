"use client";

import { useState, type ReactNode } from "react";
import { rupees } from "./api";
import type { RestaurantCard } from "./browse";
import { Food, Rating } from "./food";
import { Icon } from "./icons";
import type { suggestionsFor } from "./suggestions";

type Props = {
  name: string; city: string; safety: string; restaurants: RestaurantCard[]; suggestions: ReturnType<typeof suggestionsFor>; disabled: boolean;
  onAsk: (text: string) => void; onOpen: (id: string) => void; onContinue?: () => void; children: ReactNode;
};

const FILTERS: [label: string, test: (r: RestaurantCard) => boolean][] = [
  ["Rated 4.0+", (r) => r.rating >= 4], ["Within 30 min", (r) => r.minutes <= 30], ["Dishes under ₹150", (r) => r.from < 150], ["Open now", (r) => r.isOpen],
];
const SORTS: Record<string, (a: RestaurantCard, b: RestaurantCard) => number> = {
  Rating: (a, b) => b.rating - a.rating, "Delivery time": (a, b) => a.minutes - b.minutes, "Lowest price": (a, b) => a.from - b.from,
};

/** The start screen: ask Genie, or browse. It shows only food this customer can order in their city. */
export function HomeScreen({ name, city, safety, restaurants, suggestions, disabled, onAsk, onOpen, onContinue, children }: Props) {
  const [dish, setDish] = useState<string>();
  const [filters, setFilters] = useState<string[]>([]);
  const [sort, setSort] = useState("Rating");

  // Dishes that suit this time of day come first.
  const kinds = [...new Set([...suggestions.dishes, ...restaurants.filter((r) => r.isOpen).flatMap((r) => r.dishes.map((d) => d.name))])];
  const cards = restaurants
    .flatMap((r) => {
      const match = dish ? r.dishes.find((d) => d.name === dish) : undefined;
      return dish && !match ? [] : [match ? { ...r, cover: match.name, from: match.price } : r];
    })
    .filter((r) => FILTERS.every(([label, test]) => !filters.includes(label) || test(r)))
    .sort((a, b) => Number(b.isOpen) - Number(a.isOpen) || SORTS[sort]!(a, b));
  const pick = kinds[0];
  const pickPrice = Math.min(...restaurants.filter((r) => r.isOpen).flatMap((r) => r.dishes.filter((d) => d.name === pick).map((d) => d.price)));
  const toggle = (label: string) => setFilters((now) => (now.includes(label) ? now.filter((f) => f !== label) : [...now, label]));

  return (
    <>
      <section className="home-top">
        <div className="home-ask">
        <h1>{suggestions.greeting}, {name.split(" ")[0]}. What would you like to eat?</h1>
        {children}
        <div className="ideas">
          {onContinue && <button className="solid" onClick={onContinue}>Continue your chat</button>}
          {suggestions.ideas.map((idea) => <button key={idea} disabled={disabled} onClick={() => onAsk(idea)}>{idea}</button>)}
        </div>
        </div>
        {pick && (
          <div className="pick"><Food dish={pick} />
            <p><strong>{pick}</strong>Good {suggestions.phrase}, from <span className="num">{rupees(pickPrice)}</span></p>
            <button className="primary" disabled={disabled} onClick={() => onAsk(`${pick} please`)}>Order this</button></div>)}
      </section>

      <section aria-labelledby="kinds-title">
        <h2 id="kinds-title">What&apos;s on your mind?</h2>
        <div className="kinds" role="group" aria-label="Show restaurants that sell a dish">{kinds.map((kind) => (
          <button key={kind} aria-pressed={kind === dish} onClick={() => setDish(kind === dish ? undefined : kind)}><Food dish={kind} size="small" />{kind}</button>))}
        </div>
      </section>

      <section aria-labelledby="places-title">
        <h2 id="places-title">{dish ? `${dish} in ${city}` : `Restaurants delivering to you in ${city}`}</h2>
        <p className="muted">Showing only what suits you: {safety}.</p>
        <div className="filters">
          <label className="filter">Sort by <select value={sort} onChange={(e) => setSort(e.target.value)}>{Object.keys(SORTS).map((s) => <option key={s}>{s}</option>)}</select></label>
          {dish && <button className="filter" aria-pressed="true" onClick={() => setDish(undefined)}>{dish}<Icon name="close" size={16} /><span className="sr-only">, show every dish</span></button>}
          {FILTERS.map(([label]) => <button key={label} className="filter" aria-pressed={filters.includes(label)} onClick={() => toggle(label)}>{label}</button>)}
        </div>
        {cards.length === 0 && (
          <div className="empty"><p>No restaurant matches all of these filters.</p><button className="secondary" onClick={() => { setFilters([]); setDish(undefined); }}>Clear filters</button></div>
        )}
        <ul className="places">{cards.map((r, i) => (
          <li key={r.id}><button className="place" data-closed={!r.isOpen || undefined} onClick={() => onOpen(r.id)}>
            <span className="place-photo"><Food dish={r.cover} lazy={i > 5} />
              <span className="tag">{r.isOpen ? `${dish ? dish : "Dishes"} from ${rupees(r.from)}` : `Closed. Open ${r.hours}`}</span></span>
            <span className="place-line"><strong>{r.name}</strong><Rating value={r.rating} /></span>
            <span className="place-line muted"><span className="one-line">{r.cuisine}. {r.dishes.slice(0, 3).map((d) => d.name).join(", ")}</span><span className="num">{r.minutes} min</span></span>
          </button></li>))}
        </ul>
      </section>
    </>
  );
}
