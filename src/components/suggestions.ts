type Meal = { greeting: string; phrase: string; dishes: string[] };

const BREAKFAST: Meal = { greeting: "Good morning", phrase: "for breakfast", dishes: ["Masala Dosa", "Idli Sambar", "Medu Vada", "Rava Upma", "Aloo Paratha"] };
const LUNCH: Meal = { greeting: "Good afternoon", phrase: "for lunch", dishes: ["Hyderabadi Chicken Biryani", "Veg Thali", "Paneer Biryani", "Chole Bhature", "Millet Khichdi", "Jeera Rice"] };
const SNACK: Meal = { greeting: "Good evening", phrase: "as a snack", dishes: ["Pani Puri", "Chicken Kathi Roll", "Pav Bhaji", "Vada Pav", "Sprouts Chaat", "Medu Vada"] };
const DINNER: Meal = { greeting: "Good evening", phrase: "for dinner", dishes: ["Butter Chicken", "Paneer Butter Masala", "Dal Makhani", "Kadai Paneer", "Millet Khichdi", "Idli Sambar"] };
const LATE: Meal = { greeting: "Hello", phrase: "for a late-night bite", dishes: ["Gulab Jamun", "Egg Fried Rice", "Schezwan Fried Rice", "Fruit Custard", "Jeera Rice", "Idli Sambar"] };

function mealAt(hour: number): Meal {
  if (hour >= 5 && hour < 11) return BREAKFAST;
  if (hour >= 11 && hour < 16) return LUNCH;
  if (hour >= 16 && hour < 19) return SNACK;
  return hour >= 19 && hour < 23 ? DINNER : LATE;
}

/** Ideas that suit the time in India, using only dishes this customer can order in their city today. */
export function suggestionsFor(now: Date, canOrder: ReadonlySet<string>, hasOrdered: boolean) {
  const hour = Number(now.toLocaleString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false })) % 24;
  const { greeting, phrase, dishes } = mealAt(hour);
  return {
    greeting, phrase, dishes: dishes.filter((d) => canOrder.has(d)),
    ideas: [hasOrdered ? "My usual, please" : "Bhai, kuch meetha mangwa do", "Something spicy under ₹300"],
  };
}
