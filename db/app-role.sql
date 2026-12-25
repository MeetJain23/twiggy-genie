-- Creates the limited role for the live site. Run it once as the database owner,
-- after the first migration, with a strong password in place of PASSWORD_HERE.
-- Do not save the password in this file.
create role twiggy_app login password 'PASSWORD_HERE';
grant usage on schema public to twiggy_app;
grant select on cities, restaurants, dishes to twiggy_app;
grant select, insert, update, delete on "user", profiles, mcp_tokens, carts, cart_items, confirmations, orders, order_items, order_events, tool_calls, rate_limits to twiggy_app;
grant usage on all sequences in schema public to twiggy_app;
alter default privileges in schema public grant select, insert, update, delete on tables to twiggy_app;
alter default privileges in schema public grant usage on sequences to twiggy_app;
