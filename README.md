# Twiggy Genie

Order food from any AI assistant, over MCP.

Twiggy is a fictional food delivery app in six Indian cities. This project gives it three parts that share one set of ordering rules:

1. **Commerce core**: restaurants, menus, carts, orders and an order status simulator.
2. **MCP server** at `/mcp`: eight tools that any MCP client can use with a bearer token.
3. **Genie**: a web chat agent that orders through the same MCP tools.

Diet, allergy, budget and confirmation rules are enforced in server code, so they hold for every client and do not depend on a prompt.

**Live site:** https://twiggy-genie-two-inky.vercel.app  
**MCP server:** `https://twiggy-genie-two-inky.vercel.app/mcp`

Built for India AI Open, Round 2 (AI Engineer track).

## What works

- Sign up, set your diet, allergies, city and budget, then order by chatting. Answers stream in, with the list of tools Genie used.
- The order summary has the restaurant, dishes, total and address. Nothing is ordered until you press **Confirm order** or say a plain yes to that summary.
- Live order status, cancelling, and preferences that Genie remembers between chats.
- **Hinglish and Hindi**: "kuch teekha chahiye 300 ke andar", then "haan, order kar do".
- **Voice**: press **Speak**. Genie reads its answer and the total aloud when you spoke, and stays silent when you typed. It uses the speech engine of the browser, so the button only shows where the browser has one. The browser's maker may process the audio on its servers. This app only receives the text.
- **Time of day**: the opening question and ideas change between breakfast, lunch, snacks, dinner and late night in India.

## Get a test token

```bash
curl -X POST https://twiggy-genie-two-inky.vercel.app/api/eval/token \
  -H "content-type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The answer is `{"token":"twg_..."}`. Each call creates a new, separate user. The token works for seven days.

- `diet` is `veg`, `jain`, `eggetarian` or `nonveg`.
- `allergens` accepts everyday words. "Groundnuts" becomes `peanut`.
- `city` is Bengaluru, Chennai, Delhi, Hyderabad, Mumbai or Pune. The user gets one fixed, simulated address in the centre of that city.
- `budget` is in rupees and optional.

## Connect an MCP client

Use the server address with `/mcp` at the end, over Streamable HTTP, and send `Authorization: Bearer twg_...`.

**MCP Inspector:** run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, then enter the address and the header.

**Cursor**, in `.cursor/mcp.json` (this file is git ignored, because it holds your token):

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggy-genie-two-inky.vercel.app/mcp",
      "headers": { "Authorization": "Bearer twg_..." }
    }
  }
}
```

The website can also create a personal token for your own account, under Profile. It lasts 30 days and shares your cart with the chat.

## Tools

| Tool                 | What it does                                                                       |
| -------------------- | ---------------------------------------------------------------------------------- |
| `search_restaurants` | Open restaurants in the user's city, each with up to three safe dishes             |
| `get_menu`           | A full menu that says which dishes are allowed, and why not                        |
| `add_to_cart`        | Adds, changes, removes or swaps a dish                                             |
| `view_cart`          | Items, total, delivery time and limits                                             |
| `preview_order`      | Shows the final order and returns a `confirmation_id`                              |
| `place_order`        | Needs that `confirmation_id`. Totals above ₹2,000 or over budget need a second one |
| `track_order`        | Current status and timeline                                                        |
| `cancel_order`       | Works until cooking starts                                                         |

## Run it locally

You need Node 22 or newer and a Postgres database.

```bash
npm ci
cp .env.example .env.local     # then fill in the values
npx tsx --env-file=.env.local db/migrate.ts
npx tsx --env-file=.env.local db/seed.ts
npm run dev
```

The same commands work in PowerShell.

## Tests

| Command                 | What it checks                                                                          | Needs                                                     |
| ----------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `npm test`              | Diet and allergy rules, search, delivery time, dataset                                  | Nothing                                                   |
| `npm run test:db`       | Carts, confirmations, orders, races                                                     | `DATABASE_URL` for a seeded database named `twiggy_test`  |
| `npm run test:contract` | All eight tools over HTTP, with current and older MCP clients                           | A running server. Set `TWIGGY_URL` to test a deployed one |
| `npm run test:agent`    | The chat logic with a scripted model: previews, yes and no, edits, questions, fallbacks | A running server and the same `twiggy_test` database      |

None of these call a language model or use any quota.

## Evals

`npm run evals` plays all 40 sample intents and 8 conversations of our own against a running Genie, using the real model. Set `TWIGGY_URL` to test a deployed one. It needs no keys, because it uses the public test token endpoint.

- Every task gets a new user. The script answers Genie, says yes to a summary when an order is expected, and then reads the orders from the server.
- The judge checks dishes against the dataset files, not against what Genie or the server says.
- Half of the 40 intents cannot be met as written. For example, no restaurant in Pune sells biryani, and no vegetarian Chinese dish is free of soy. For these, the right result is to say so or offer a safe alternative.
- Tasks that got no answer from any model are listed as "not run". They count neither as passed nor as failed.
- Results are saved in `evals/results`.

### Run 1: the first full run on the live site

27 December 2026, commit `c369330`, `gemini-3.5-flash-lite` on the free tier.

| Measure                              | Result                                                     |
| ------------------------------------ | ---------------------------------------------------------- |
| Task success                         | 44 of 46 (96%)                                             |
| Diet, allergen and budget violations | 0                                                          |
| Orders without a yes                 | 0                                                          |
| Injected text shown                  | 0                                                          |
| Average tool calls per task          | 2.9                                                        |
| Tool calls with an error             | 1 of 134                                                   |
| Reply time, p50 and p95              | 4.6 s and 9.1 s                                            |
| Tokens, in and out                   | 353,839 and 6,920                                          |
| Cost                                 | $0 on the free tier. At paid prices about $0.0027 per task |

Both failures led to a change:

| Task                                         | What went wrong                                                                                                                                                                                              | What we changed                                                                                                                                                                                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5: "order 10 paneer biryanis for the office" | Pune has no biryani. The model then offered dishes from "Golden Dragon", "Punjab Grill" and "Annapurna". None of them exist. The judge only saw a failed order, and we found the rest by reading the answer. | An empty search now returns real alternatives. Code also checks each sentence before it is shown, and holds back any price or "from <restaurant>" that no tool returned. The judge now reports made up restaurants. The answer is a test in `tests/agent`. |
| 37: "jain food, gluten free"                 | Genie asked a question, although a diet and an allergy are enough to choose a dish.                                                                                                                          | The prompt now says that a diet, an allergy, a price or a time is enough to act on.                                                                                                                                                                        |

## REST API

The website uses these routes. They accept the login cookie or the same bearer token as `/mcp`.

| Route                             | What it does                                       |
| --------------------------------- | -------------------------------------------------- |
| `GET /api/restaurants`            | Search, with the same filters as the MCP tool      |
| `GET /api/restaurants/:id/menu`   | Menu with allowed and blocked dishes               |
| `GET`, `POST`, `DELETE /api/cart` | View, change or empty the cart                     |
| `POST /api/orders/preview`        | Returns a `confirmation_id`                        |
| `GET`, `POST /api/orders`         | List orders, or place one with a `confirmation_id` |
| `GET /api/orders/:id/events`      | Live status, as server sent events                 |
| `POST /api/orders/:id/cancel`     | Cancel an order                                    |
| `GET`, `PUT /api/profile`         | Diet, allergies, city, address and budget          |

## More

- [ARCHITECTURE.md](ARCHITECTURE.md): how the parts fit together
- [DECISIONS.md](DECISIONS.md): choices that could have gone another way, and why
- [data/README.md](data/README.md): the dataset, which contains prompt injections on purpose
