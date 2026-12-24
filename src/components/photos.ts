/** Every type of dish we have a photo for, by cuisine. The files are in public/dishes and the credits in photo-credits.json. */
export const CUISINE_DISHES = {
  "South Indian": ["Masala Dosa", "Mysore Masala Dosa", "Idli Sambar", "Medu Vada", "Rava Upma", "Lemon Rice", "Chettinad Chicken"],
  "North Indian": ["Butter Chicken", "Paneer Butter Masala", "Kadai Paneer", "Dal Makhani", "Chole Bhature", "Aloo Paratha", "Rogan Josh", "Jeera Rice", "Veg Thali"],
  Biryani: ["Hyderabadi Chicken Biryani", "Paneer Biryani", "Veg Dum Biryani", "Mutton Biryani", "Egg Biryani"],
  "Street food": ["Pani Puri", "Pav Bhaji", "Vada Pav", "Chicken Kathi Roll", "Dabeli", "Bhel Puri"],
  Chinese: ["Veg Hakka Noodles", "Schezwan Fried Rice", "Chilli Paneer", "Veg Manchurian", "Kung Pao Chicken", "Egg Fried Rice"],
  Healthy: ["Paneer Tikka Salad", "Millet Khichdi", "Grilled Chicken Bowl", "Quinoa Salad", "Sprouts Chaat"],
  Seafood: ["Prawn Curry", "Fish Fry", "Crab Masala"],
  Desserts: ["Gulab Jamun", "Rasmalai", "Chocolate Brownie", "Fruit Custard", "Peanut Chikki"],
};
export const DISHES = Object.values(CUISINE_DISHES).flat();

const LONGEST_FIRST = DISHES.toSorted((a, b) => b.length - a.length); // "Mysore Masala Dosa" must match before "Masala Dosa".

/** The photo for a dish, such as "Masala Dosa (Large)". */
export function photoOf(text: string, size: "large" | "small" = "large"): string | undefined {
  const dish = LONGEST_FIRST.find((d) => text.toLowerCase().includes(d.toLowerCase()));
  return dish && `/dishes/${dish.toLowerCase().replaceAll(" ", "-")}${size === "small" ? "-small" : ""}.webp`;
}
