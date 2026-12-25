# Twiggy Genie

Order food from any AI assistant, over MCP.

Twiggy is a fictional food delivery app in six Indian cities. This project gives it three parts that share one set of ordering rules:

1. **Commerce core**: restaurants, menus, carts, orders and an order status simulator.
2. **MCP server** at `/mcp`: eight tools that any MCP client can use with a bearer token.
3. **Genie**: a web chat agent that orders through the same MCP tools.

Diet, allergy, budget and confirmation rules are enforced in server code, so they hold for every client and do not depend on a prompt.

Built for India AI Open, Round 2 (AI Engineer track).

## Status

In progress. Setup steps, test results and eval numbers will be added here as each part is finished.
