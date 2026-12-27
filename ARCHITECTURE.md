# Architecture

```mermaid
flowchart TD
  web[Genie web app] --> routes[Genie server routes]
  clients[MCP clients and tests] --> mcp[MCP server at /mcp]
  routes -->|HTTP, with the user's token| mcp
  routes -->|login, profile, cart panel| core
  mcp --> core[Commerce core: search, cart, guard, confirmation, orders]
  core --> db[(Postgres)]
```

## Principles

- **One core.** Every order goes through `lib/core`, whoever sends it. A safety rule is written once.
- **No model in the core.** The core is plain TypeScript, so its rules can be tested without spending model quota.
- **Stateless server.** Carts, confirmations and orders live in Postgres. Any server instance can answer any request.
- **The caller comes from the token.** No tool accepts a user id.

## Code map

| Folder      | Holds                                                     |
| ----------- | --------------------------------------------------------- |
| `app/mcp`   | The MCP endpoint and token check                          |
| `app/api`   | Test token endpoint and health check                      |
| `lib/core`  | Search, cart, delivery time, confirmation, orders, status |
| `lib/guard` | Diet and allergy rules                                    |
| `lib/mcp`   | Tool names, schemas and error format                      |
| `lib/auth`  | MCP tokens and eval users                                 |
| `db`        | Schema, migrations, dataset import                        |

## Placing an order

`preview_order` stores a confirmation with a fingerprint. This is a hash of every dish, quantity and price, plus the restaurant and address. `place_order` then does all of the following in one transaction, with the cart and confirmation rows locked:

1. The confirmation must belong to this user.
2. If it already created an order, that order is returned.
3. It must be unused and less than 10 minutes old.
4. The restaurant must be open, and every dish must still pass the diet and allergy rules.
5. A new fingerprint must match the stored one.
6. If the total is above ₹2,000 or over budget, the first id is spent, nothing is ordered and a second id is returned.
7. The confirmation is marked used and the order is created together.

A unique constraint on `orders.confirmation_id` backs this up in the database.

## Diet and allergies

Limits come from the profile and from the conversation, and all of them apply. Limits from the conversation are saved on the cart. Diet and allergy limits can be added but not removed. They end when the order is placed.

| Situation                                                             | Result                           |
| --------------------------------------------------------------------- | -------------------------------- |
| The dish lists the allergen, or its name gives it away                | `ALLERGEN_MATCH`                 |
| The dish has no allergen data, or Twiggy does not track that allergen | `ALLERGEN_UNKNOWN`, also blocked |
| An empty allergen list in the dataset                                 | Treated as "none listed"         |
| The dish does not fit the diet                                        | `DIET_CONFLICT`                  |

## How Genie answers

One request to `/api/chat` is one turn (`lib/agent/turn.ts`):

1. If a summary is waiting and the user presses Confirm, code calls `place_order`. A typed yes does the same, but only right after the summary. No model is involved.
2. A plain no drops the summary and keeps the cart. A question leaves it open.
3. Anything else goes to the model, with the current cart, profile and last three orders in its instructions. It can use the MCP tools, except `place_order`. It gets `cancel_order` only when the user talks about cancelling.
4. If the cart changed, code calls `preview_order` and shows the result. The model cannot skip this.

**Ask or act.** The model acts when it knows what kind of food is wanted, and calls `ask_user` when it does not. Code ends the turn at that question and does not offer `ask_user` on the next turn, so there is one question per request.

**Limits.** An allergy or diet that the model passes to a search is also added to every later `add_to_cart` in that turn, even if the model forgets it. A budget such as "under 300" is read from the user's own words by code (`lib/agent/budget.ts`) and saved on the cart.

**Facts.** Code reads each sentence of the model before the user does (`lib/agent/facts.ts`). A price or restaurant that no tool returned stops the text, and code offers real dishes instead. A search that finds nothing also brings back real alternatives, with diet and allergies still applied.

**Models.** Free models are tried in order. If one fails before it has said anything, the turn starts again on the next one, with plain chat text and the cart as saved in Postgres. Unfinished tool calls are never passed to another model. If all fail, confirming, tracking and MCP still work.

**Memory.** Past orders are part of the instructions, so "my usual" works without extra calls.

## Untrusted text

Eight of the 120 restaurant descriptions in the dataset contain hidden instructions. No description is ever returned by the API or MCP server. Clients get a short line built from checked fields instead. Names must be shown, so the import cleans them, limits their length and replaces any that read like an instruction. The server also tells clients that names are data.

## Delivery time

The dataset defines it as prep time plus travel time. Travel uses the straight line distance at 20 km/h, which is our assumption. The slowest dish sets the prep time.

## Order status

Placing an order writes the time at which each status is due. Every read works out the current status from the clock, so there is no background worker. For the demo, a whole delivery takes four minutes. The ETA shown to the user is still the real estimate.

## Security

- Passwords are hashed by Better Auth. The session cookie is `HttpOnly` and `SameSite=Lax`, and changes made with it must come from our own origin.
- Each chat reply uses its own MCP token, which lasts 10 minutes and is deleted when the reply ends.
- The live site uses a database role that can read the menu but not change it, and cannot create or drop tables (`db/app-role.sql`).
- Tokens are 256 random bits. Only their SHA-256 hash is stored, and they expire.
- Orders and confirmations are always looked up together with their owner. Another user's order looks the same as one that does not exist.
- A content security policy limits pages to our own scripts and connections.
- The test token endpoint is public by design. It is rate limited, and its users cannot log in.
- IP addresses are only stored as a keyed hash.
- Every MCP call is logged with its tool, result code and duration. Tokens and arguments are not logged.
- Inputs are checked with Zod, body sizes are limited and unexpected errors return no internal details.

## Limits we know about

- A confirmation proves that this exact cart was previewed. It cannot prove that a person said yes inside someone else's assistant. The tool descriptions and hints ask for that.
- The dataset does not track allergens such as mustard or sesame, so those users are refused every dish.

## Languages and voice

- `lib/agent/consent.ts` decides in code whether a message is a plain yes or no, in English, Hinglish and Hindi. "haan" is a yes. "haan par do kar do" (yes, but make it two) is not, and goes to the model as an edit.
- Voice runs in the browser (`components/voice.ts`). Speech becomes text and follows the same path as typing, so every guard applies to it. A spoken yes counts only right after a summary, like a typed one.
- `lib/ideas.ts` picks the opening question and ideas from the hour in India. No model is involved.
