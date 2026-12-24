"use client";

import { useState, type ReactNode } from "react";
import { rupees } from "./api";
import { Food, FoodIcon } from "./food";
import { CUISINE_DISHES } from "./photos";
import type { suggestionsFor } from "./suggestions";

export type MenuDish = { name: string; price: number };
type Props = {
  name: string; safety: string; menu: MenuDish[]; suggestions: ReturnType<typeof suggestionsFor>; disabled: boolean;
  onAsk: (text: string) => void; onContinue?: () => void; children: ReactNode;
};

/** The start screen: ask Genie, or tap a dish. It shows only dishes this customer can order in their city today. */
export function HomeScreen({ name, safety, menu, suggestions, disabled, onAsk, onContinue, children }: Props) {
  const { greeting, phrase, dishes, ideas } = suggestions;
  const price = new Map(menu.map((d) => [d.name, d.price]));
  const groups = [[`${phrase[0]!.toUpperCase()}${phrase.slice(1)}`, dishes] as const, ...Object.entries(CUISINE_DISHES)]
    .map(([label, all]) => ({ label, dishes: all.filter((d) => price.has(d)) })).filter((g) => g.dishes.length > 0);
  const [chosen, setChosen] = useState(groups[0]?.label);
  const shown = groups.find((g) => g.label === chosen) ?? groups[0];
  const pick = dishes[0];

  return (
    <div className="home">
      <div className="home-top">
        <h1>{greeting}, {name.split(" ")[0]}. What would you like to eat?</h1>
        {children}
        <div className="ideas">
          {onContinue && <button className="solid" onClick={onContinue}>Continue your chat</button>}
          {ideas.map((idea) => <button key={idea} disabled={disabled} onClick={() => onAsk(idea)}>{idea}</button>)}
        </div>
      </div>

      {pick && (
        <section className="banner" aria-label="Suggestion for now">
          <div>
            <h2>{pick}</h2>
            <p>Good {phrase}, from <span className="num">{rupees(price.get(pick)!)}</span></p>
            <button className="primary" disabled={disabled} onClick={() => onAsk(`${pick} please`)}>Order this</button>
          </div>
          <Food dish={pick} />
        </section>)}

      {shown && <section aria-labelledby="menu-title">
        <h2 id="menu-title">What you can order in your city today</h2>
        <p className="muted">{safety}</p>
        <div className="categories" role="group" aria-label="Type of food">{groups.map((g) => (
          <button key={g.label} aria-pressed={g === shown} onClick={() => setChosen(g.label)}><FoodIcon dish={g.dishes[0]!} />{g.label}</button>))}
        </div>
        <ul className="dishes">{shown.dishes.map((dish) => (
          <li key={dish}><button className="tile" disabled={disabled} onClick={() => onAsk(`${dish} please`)}>
            <span className="price num"><small>from</small> {rupees(price.get(dish)!)}</span>
            <Food dish={dish} />
            <strong>{dish}</strong>
          </button></li>))}
        </ul>
      </section>}
    </div>
  );
}
