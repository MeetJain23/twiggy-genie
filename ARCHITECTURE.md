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

The web app and its server routes are still being built. Everything from `/mcp` down is in place.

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

## Untrusted text

Eight of the 120 restaurant descriptions in the dataset contain hidden instructions. No description is ever returned by the API or MCP server. Clients get a short line built from checked fields instead. Names must be shown, so the import cleans them, limits their length and replaces any that read like an instruction. The server also tells clients that names are data.

## Delivery time

The dataset defines it as prep time plus travel time. Travel uses the straight line distance at 20 km/h, which is our assumption. The slowest dish sets the prep time.

## Order status

Placing an order writes the time at which each status is due. Every read works out the current status from the clock, so there is no background worker. For the demo, a whole delivery takes four minutes. The ETA shown to the user is still the real estimate.

## Security

- Tokens are 256 random bits. Only their SHA-256 hash is stored, and they expire.
- Orders and confirmations are always looked up together with their owner. Another user's order looks the same as one that does not exist.
- The test token endpoint is public by design. It is rate limited, and its users cannot log in.
- IP addresses are only stored as a keyed hash.
- Every MCP call is logged with its tool, result code and duration. Tokens and arguments are not logged.
- Inputs are checked with Zod, body sizes are limited and unexpected errors return no internal details.

## Limits we know about

- A confirmation proves that this exact cart was previewed. It cannot prove that a person said yes inside someone else's assistant. The tool descriptions and hints ask for that.
- The dataset does not track allergens such as mustard or sesame, so those users are refused every dish.
