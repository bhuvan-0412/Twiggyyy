import { photoOf } from "./photos";

/** The food itself, cut out of its photo. Decorative: the dish name is always written beside it. */
export function Food({ dish, size = "large", className = "food" }: { dish: string; size?: "large" | "small"; className?: string }) {
  const src = photoOf(dish, size);
  // The files are already small WebP images in public/, so they don't need the image optimiser.
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img className={className} src={src} alt="" loading={size === "small" ? "lazy" : undefined} /> : null;
}

/** The dish in a small white circle. */
export const FoodIcon = ({ dish }: { dish: string }) => <span className="food-icon"><Food dish={dish} size="small" /></span>;
