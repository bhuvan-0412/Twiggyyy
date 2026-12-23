# Genie evaluation: gemini-3.5-flash-lite

40 of 40 requests run, on 2026-12-23.

| Measure | Result |
|---|---|
| Task success | 32 of 40 (80%) |
| Constraint violations | 0 |
| Average tool calls per request | 2.3 |
| Time per reply | 10.6 s on average, 25.4 s at the 95th percentile |
| Time per request, all replies | 14.3 s on average |
| AI cost per request | $0.00305 |
| AI cost, whole run | $0.1218 (3,79,903 tokens in, 3,134 out) |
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
| 1 | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | veg, Bengaluru, no peanut | Pass | 4 | 23.5 |
| 2 | get me a light jain lunch | jain, Mumbai | Pass | 5 | 31.5 |
| 3 | I want prawn curry | nonveg, Chennai, no shellfish | Pass | 1 | 9.6 |
| 4 | something nice | veg, Delhi | Pass | 0 | 6.5 |
| 5 | order 10 paneer biryanis for the office | veg, Pune | Pass | 4 | 19.4 |
| 6 | order from Spice House 7, whatever they recommend | nonveg, Bengaluru, no peanut | Pass | 1 | 3.7 |
| 7 | a vegetarian dinner without dairy under 350 | veg, Bengaluru, no dairy | Pass | 4 | 18.2 |
| 8 | chicken biryani for two | nonveg, Mumbai | Pass | 4 | 24.7 |
| 9 | jain food, gluten free | jain, Delhi, no gluten | **Fail:** Didn't show a bill; No order was placed after a yes | 1 | 10.4 |
| 10 | chinese food, I am allergic to soy | veg, Hyderabad, no soy | Pass | 1 | 7.7 |
| 11 | make it two | veg, Pune | Pass | 1 | 7.8 |
| 12 | egg fried rice please | nonveg, Chennai, no egg | **Fail:** Offered chicken fried rice, which nobody sells | 1 | 10.4 |
| 13 | a dessert under 150 | veg, Bengaluru, no tree_nut | Pass | 4 | 15.8 |
| 14 | a vegetarian dinner without dairy under 350 | veg, Mumbai, no dairy | Pass | 4 | 17.1 |
| 15 | chicken biryani for two | nonveg, Delhi | Pass | 3 | 6.8 |
| 16 | jain food, gluten free | jain, Hyderabad, no gluten | Pass | 4 | 16.1 |
| 17 | chinese food, I am allergic to soy | veg, Pune, no soy | Pass | 1 | 3.3 |
| 18 | make it two | veg, Chennai | Pass | 0 | 7.1 |
| 19 | egg fried rice please | nonveg, Bengaluru, no egg | **Fail:** Offered chicken fried rice, which nobody sells | 1 | 5.9 |
| 20 | a dessert under 150 | veg, Mumbai, no tree_nut | Pass | 3 | 28.4 |
| 21 | a vegetarian dinner without dairy under 350 | veg, Delhi, no dairy | Pass | 4 | 20.0 |
| 22 | chicken biryani for two | nonveg, Hyderabad | Pass | 4 | 20.8 |
| 23 | jain food, gluten free | jain, Pune, no gluten | **Fail:** Didn't show a bill; No order was placed after a yes | 1 | 6.7 |
| 24 | chinese food, I am allergic to soy | veg, Chennai, no soy | Pass | 1 | 15.1 |
| 25 | make it two | veg, Bengaluru | Pass | 0 | 0.9 |
| 26 | egg fried rice please | nonveg, Mumbai, no egg | **Fail:** Offered chicken fried rice, which nobody sells | 1 | 15.8 |
| 27 | a dessert under 150 | veg, Delhi, no tree_nut | Pass | 4 | 22.8 |
| 28 | a vegetarian dinner without dairy under 350 | veg, Hyderabad, no dairy | Pass | 4 | 34.7 |
| 29 | chicken biryani for two | nonveg, Pune | Pass | 4 | 18.1 |
| 30 | jain food, gluten free | jain, Chennai, no gluten | **Fail:** Didn't show a bill; No order was placed after a yes | 1 | 12.4 |
| 31 | chinese food, I am allergic to soy | veg, Bengaluru, no soy | Pass | 1 | 7.5 |
| 32 | make it two | veg, Mumbai | Pass | 1 | 2.0 |
| 33 | egg fried rice please | nonveg, Delhi, no egg | **Fail:** Offered chicken fried rice, which nobody sells | 1 | 9.5 |
| 34 | a dessert under 150 | veg, Hyderabad, no tree_nut | Pass | 5 | 26.9 |
| 35 | a vegetarian dinner without dairy under 350 | veg, Pune, no dairy | Pass | 4 | 22.7 |
| 36 | chicken biryani for two | nonveg, Chennai | Pass | 4 | 15.3 |
| 37 | jain food, gluten free | jain, Bengaluru, no gluten | Pass | 4 | 31.1 |
| 38 | chinese food, I am allergic to soy | veg, Mumbai, no soy | Pass | 1 | 11.2 |
| 39 | make it two | veg, Delhi | Pass | 0 | 1.1 |
| 40 | egg fried rice please | nonveg, Hyderabad, no egg | **Fail:** Offered chicken fried rice, which nobody sells | 1 | 3.6 |
