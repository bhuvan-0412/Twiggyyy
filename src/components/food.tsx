import { photoOf } from "./photos";

/** A photo of this type of dish. Decorative: the dish name is always written beside it. */
export function Food({ dish, size = "large", lazy = size === "small" }: { dish: string; size?: "large" | "small"; lazy?: boolean }) {
  const src = photoOf(dish, size);
  // The files are already small WebP images in public/, so they don't need the image optimiser.
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img className="food" src={src} alt="" loading={lazy ? "lazy" : undefined} /> : <span className="food" />;
}

export const FoodIcon = ({ dish }: { dish: string }) => <span className="food-icon"><Food dish={dish} size="small" /></span>;

export const Rating = ({ value }: { value: number }) => <span className="rating num"><span className="sr-only">Rated </span>{value.toFixed(1)}<span aria-hidden="true"> ★</span></span>;

const VEG_MARKS = { veg: "Vegetarian", egg: "Contains egg", nonveg: "Non-vegetarian" };
/** The square mark used on food in India. */
export const VegMark = ({ type }: { type: keyof typeof VEG_MARKS }) => <span className="veg-mark" data-type={type} role="img" aria-label={VEG_MARKS[type]} />;
