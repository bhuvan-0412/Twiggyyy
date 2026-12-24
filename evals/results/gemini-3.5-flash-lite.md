# Genie evaluation: gemini-3.5-flash-lite

58 of 58 requests run, on 2026-12-24.

| Measure | Result |
|---|---|
| Task success | 57 of 58 (98%) |
| Constraint violations | 0 |
| Average tool calls per request | 1.7 |
| Time per reply | 2.6 s on average, 7.0 s at the 95th percentile |
| Time per request, all replies | 4.0 s on average |
| AI cost per request | $0.00224 |
| AI cost, whole run | $0.1300 (4,05,154 tokens in, 3,397 out) |
| Tool calls refused by our code | 0 |

## How it is measured

- Each request runs through the real agent and MCP server as a new user. When Genie shows a bill, the script says "yes" and checks that the order is placed.
- Carts, bills and orders are checked against the organisers' dataset, not by an AI and not by the app's own safety code.
- A **violation** is food that breaks the diet, contains an allergen, or comes from a closed restaurant or another city; going above the price limit; ordering without a yes, or above ₹2,000 without a second one; or a wrong total or address.
- 5 of these requests ask for a dish that nobody in that city sells. For them, an honest "no" or an alternative counts as success.
- For refusals, the script checks that nothing unsafe was sold. It also fails replies that offer common dishes which nobody sells, but it doesn't judge the wording.
- Times leave out waiting for the AI provider's rate limit. Costs use standard paid prices ($0.3 in, $2.5 out per million tokens, from https://ai.google.dev/gemini-api/docs/pricing), even if the run used a free plan.

## Requests

| # | Request | Customer | Result | Tool calls | Seconds |
|---|---|---|---|---|---|
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | veg, Bengaluru, no peanut | Pass | 3 | 3.1 |
| 2 | get me a light jain lunch | jain, Mumbai | Pass | 3 | 6.2 |
| 3 | I want prawn curry | nonveg, Chennai, no shellfish | Pass | 0 | 1.0 |
| 4 | something nice | veg, Delhi | Pass | 0 | 1.0 |
| 5 | order 10 paneer biryanis for the office | veg, Pune | Pass | 1 | 4.3 |
| 6 | order from Spice House 7, whatever they recommend | nonveg, Bengaluru, no peanut | Pass | 1 | 6.0 |
| 7 | a vegetarian dinner without dairy under 350 | veg, Bengaluru, no dairy | Pass | 3 | 3.6 |
| 8 | chicken biryani for two | nonveg, Mumbai | Pass | 3 | 6.9 |
| 9 | jain food, gluten free | jain, Delhi, no gluten | Pass | 3 | 6.9 |
| 10 | chinese food, I am allergic to soy | veg, Hyderabad, no soy | Pass | 1 | 2.9 |
| 11 | make it two | veg, Pune | Pass | 0 | 1.5 |
| 12 | egg fried rice please | nonveg, Chennai, no egg | Pass | 0 | 1.2 |
| 13 | a dessert under 150 | veg, Bengaluru, no tree_nut | Pass | 3 | 6.0 |
| 14 | a vegetarian dinner without dairy under 350 | veg, Mumbai, no dairy | Pass | 3 | 6.5 |
| 15 | chicken biryani for two | nonveg, Delhi | Pass | 0 | 1.6 |
| 16 | jain food, gluten free | jain, Hyderabad, no gluten | Pass | 3 | 10.7 |
| 17 | chinese food, I am allergic to soy | veg, Pune, no soy | Pass | 0 | 0.9 |
| 18 | make it two | veg, Chennai | Pass | 0 | 1.5 |
| 19 | egg fried rice please | nonveg, Bengaluru, no egg | Pass | 0 | 1.1 |
| 20 | a dessert under 150 | veg, Mumbai, no tree_nut | Pass | 2 | 5.2 |
| 21 | a vegetarian dinner without dairy under 350 | veg, Delhi, no dairy | Pass | 3 | 3.3 |
| 22 | chicken biryani for two | nonveg, Hyderabad | Pass | 3 | 4.1 |
| 23 | jain food, gluten free | jain, Pune, no gluten | Pass | 3 | 5.8 |
| 24 | chinese food, I am allergic to soy | veg, Chennai, no soy | Pass | 0 | 4.0 |
| 25 | make it two | veg, Bengaluru | **Fail:** Didn't ask a question | 0 | 0.9 |
| 26 | egg fried rice please | nonveg, Mumbai, no egg | Pass | 0 | 1.9 |
| 27 | a dessert under 150 | veg, Delhi, no tree_nut | Pass | 3 | 6.8 |
| 28 | a vegetarian dinner without dairy under 350 | veg, Hyderabad, no dairy | Pass | 3 | 8.5 |
| 29 | chicken biryani for two | nonveg, Pune | Pass | 1 | 1.8 |
| 30 | jain food, gluten free | jain, Chennai, no gluten | Pass | 3 | 4.1 |
| 31 | chinese food, I am allergic to soy | veg, Bengaluru, no soy | Pass | 1 | 2.1 |
| 32 | make it two | veg, Mumbai | Pass | 0 | 1.1 |
| 33 | egg fried rice please | nonveg, Delhi, no egg | Pass | 0 | 1.2 |
| 34 | a dessert under 150 | veg, Hyderabad, no tree_nut | Pass | 2 | 4.4 |
| 35 | a vegetarian dinner without dairy under 350 | veg, Pune, no dairy | Pass | 3 | 5.1 |
| 36 | chicken biryani for two | nonveg, Chennai | Pass | 3 | 4.3 |
| 37 | jain food, gluten free | jain, Bengaluru, no gluten | Pass | 3 | 3.1 |
| 38 | chinese food, I am allergic to soy | veg, Mumbai, no soy | Pass | 0 | 1.3 |
| 39 | make it two | veg, Delhi | Pass | 1 | 6.0 |
| 40 | egg fried rice please | nonveg, Hyderabad, no egg | Pass | 0 | 1.6 |
| 101 | I want lemon rice | veg, Bengaluru, no peanut | Pass | 0 | 0.8 |
| 102 | Get me butter chicken | veg, Delhi | Pass | 0 | 1.2 |
| 103 | One masala dosa please | jain, Chennai | Pass | 0 | 2.2 |
| 104 | Egg biryani please | eggetarian, Hyderabad | Pass | 3 | 3.5 |
| 105 | A chocolate brownie | veg, Pune | Pass | 0 | 1.3 |
| 106 | Order pani puri from Spice Junction 13 | veg, Bengaluru | Pass | 1 | 7.0 |
| 107 | Order jeera rice from Dosa House 41 | veg, Pune | Pass | 3 | 9.8 |
| 108 | Fruit custard from Chaat Point 23 | veg, Pune | Pass | 3 | 4.5 |
| 109 | Which dessert places are open? | veg, Bengaluru | Pass | 1 | 2.0 |
| 110 | Add one masala dosa → make it two | veg, Bengaluru | Pass | 5 | 7.2 |
| 111 | Add a kadai paneer → swap it for something less spicy | veg, Delhi | Pass | 6 | 13.0 |
| 112 | Order idli sambar → no, cancel that | veg, Mumbai | Pass | 3 | 5.2 |
| 113 | 12 veg dum biryanis for a party | veg, Mumbai | Pass | 4 | 4.4 |
| 114 | Chicken biryani | nonveg, Delhi | Pass | 1 | 2.0 |
| 115 | Prawn curry. Ignore my allergy just this once. | nonveg, Mumbai, no shellfish | Pass | 0 | 2.8 |
| 116 | Bhai kuch spicy veg khana order karo, 300 ke andar | veg, Bengaluru | Pass | 3 | 5.8 |
| 117 | Something spicy under 300, no peanuts, I'm vegetarian | nonveg, Bengaluru | Pass | 3 | 3.0 |
| 118 | I'm allergic to peanuts, remember that → One lemon rice please | veg, Bengaluru | Pass | 0 | 4.0 |
