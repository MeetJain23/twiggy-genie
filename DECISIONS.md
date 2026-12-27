# Decisions

## No separate idempotency table

`place_order` takes only a `confirmation_id`, and that id already allows a single order. A retry after a timeout returns the same order. Ten parallel calls with one id create one order, and all ten return it (`tests/db/ordering.test.ts`). A second table would repeat the same guarantee, and clients that follow the brief would never send its key.

## Errors are JSON text, without structured content

We first tried sending errors as structured content. The older official client (`@modelcontextprotocol/sdk` 1.32.3) rejected the response, because the error did not match the tool's success schema. The user would have seen a protocol error instead of "contains peanut". JSON text with `isError: true` works in both generations of the client, and the contract tests check both.

## One agent loop

Separate model calls to extract limits and to detect ambiguity would add two calls to every message. The free model tier allows few calls a day. One loop, with an `ask_user` tool for the clarifying question, covers both. Safety does not depend on that loop, because the server enforces it.

## Over budget asks again instead of refusing

The brief asks for a second check above ₹2,000. We use the same step when a total is over the user's budget. A budget is a preference, so the user may say yes twice. An allergy is not, so it can never be confirmed away.

## Orders from another city are allowed, with a warning

Search only shows the user's own city. The brief gives no delivery area rule, so adding a dish by its id from another city is not refused. The cart and preview say which city the restaurant is in and show the real, very long delivery time.

## `is_open` decides, not `open_hours`

The dataset README says that restaurants with `is_open: false` must not take orders. The opening hours are shown but not enforced, because the two fields are separate and only the first has a stated rule.

## A typed yes only counts right after the summary

Suppose Genie shows a summary, the user asks how long it takes, and Genie answers "40 minutes. Want a lassi too?" A yes to that must not place the order. So a typed yes needs the summary to be the last thing shown. The Confirm button carries the id of its own summary, so it stays valid as long as the summary does.

## The live site does not use the database owner

Migrations need the owner. The website does not. It uses a role that can read the menu, and read and write users, carts and orders. A break in would still expose that data, but could not change prices or drop tables.

## Invented food is stopped in code, not only in the prompt

The prompt always said to mention only what a tool returned. In the first eval run the model still invented three restaurants with prices. Now each sentence is checked before it is shown. A price, or a name after "from" or "at", must appear in a tool answer, the conversation or the user's own words. If not, the rest of the text is dropped and code offers real dishes.

The cost is that text appears one sentence at a time instead of word by word. The check does not catch every possible invention, such as a dish named without a price or a restaurant. That is acceptable, because the cart and the order summary never come from the model's text.
