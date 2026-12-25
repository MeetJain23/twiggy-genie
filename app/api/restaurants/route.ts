import { db } from "@/db";
import { getProfile } from "@/lib/core/profile";
import { CoreError } from "@/lib/core/result";
import { searchRestaurants } from "@/lib/core/search";
import { route } from "@/lib/http";
import { inputs } from "@/lib/mcp/schemas";

const NUMBERS = ["max_price", "min_rating", "max_eta_minutes", "min_spice", "max_spice", "limit"];

export const GET = route(async (request, { userId }) => {
  const query = Object.fromEntries(new URL(request.url).searchParams);
  const filters = Object.fromEntries(
    Object.entries(query).map(([key, value]) => {
      if (key === "avoid_allergens") return [key, value.split(",")];
      return [key, NUMBERS.includes(key) ? Number(value) : value];
    }),
  );
  const parsed = inputs.search_restaurants.safeParse(filters);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    throw new CoreError(
      "INVALID_INPUT",
      `${issue?.path.join(".")}: ${issue?.message}`,
      "Correct this filter and try again.",
    );
  }
  return searchRestaurants(db(), await getProfile(db(), userId), parsed.data);
});
