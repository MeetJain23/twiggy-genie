import type { CartView } from "@/lib/core/cart";
import type { OrderView } from "@/lib/core/orders";
import type { getMenu, searchRestaurants } from "@/lib/core/search";
import type { ToolAnswer } from "./twiggy";

type Search = Awaited<ReturnType<typeof searchRestaurants>>;
type Menu = Awaited<ReturnType<typeof getMenu>>;

const rupees = (value: number) => `₹${value.toLocaleString("en-IN")}`;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One line for the tool trace on the page. */
export function summarize(name: string, answer: ToolAnswer): string {
  if (!answer.ok) return answer.error.message;
  switch (name) {
    case "search_restaurants": {
      const d = answer.data as Search;
      return d.total_dishes === 0
        ? "No safe match"
        : `${count(d.total_dishes, "safe dish", "safe dishes")} at ${count(d.total_restaurants, "open restaurant")}`;
    }
    case "get_menu": {
      const d = answer.data as Menu;
      return `${d.name}: ${d.dishes.filter((x) => x.allowed).length} of ${d.dishes.length} dishes fit your profile`;
    }
    case "add_to_cart":
    case "view_cart":
    case "preview_order": {
      const d = answer.data as CartView;
      return `${count(
        d.items.reduce((sum, i) => sum + i.quantity, 0),
        "item",
      )}, total ${rupees(d.total_inr)}`;
    }
    default: {
      const d = answer.data as OrderView;
      return `${d.order_id} is ${d.status.toLowerCase().replaceAll("_", " ")}`;
    }
  }
}

/** A shorter answer for the model, to save tokens. Nothing is hidden that it needs. */
export function forModel(name: string, answer: ToolAnswer): unknown {
  if (!answer.ok) {
    const { code, message, next_action } = answer.error;
    return { refused: code, message, next_action };
  }
  if (name === "search_restaurants") {
    const d = answer.data as Search;
    return {
      message: d.message,
      left_out: d.hidden,
      cuisines_open_here: d.cuisines_open_here,
      restaurants: d.restaurants.map((r) => ({
        id: r.restaurant_id,
        name: r.name,
        cuisine: r.cuisine,
        rating: r.rating,
        dishes: r.dishes.map((x) => ({
          dish_id: x.dish_id,
          name: x.name,
          price: x.price_inr,
          spice: x.spice_level,
          type: x.veg_type,
          jain: x.jain_friendly,
          rating: x.rating,
          minutes: x.estimated_delivery_minutes,
        })),
      })),
    };
  }
  if (name === "get_menu") {
    const d = answer.data as Menu;
    return {
      id: d.restaurant_id,
      name: d.name,
      is_open: d.is_open,
      blocked_dishes: d.dishes.filter((x) => !x.allowed).length,
      dishes: d.dishes
        .filter((x) => x.allowed)
        .map((x) => ({
          dish_id: x.dish_id,
          name: x.name,
          price: x.price_inr,
          spice: x.spice_level,
          type: x.veg_type,
          rating: x.rating,
        })),
    };
  }
  if (["add_to_cart", "view_cart", "preview_order"].includes(name)) {
    const d = answer.data as CartView;
    return {
      restaurant: d.restaurant?.name,
      items: d.items.map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity })),
      total: d.total_inr,
      minutes: d.eta?.estimated_delivery_minutes,
      warnings: d.warnings,
    };
  }
  return answer.data;
}

/** Dish ids the user has just seen, so "the second one" still works on the next turn. */
export function shownDishes(name: string, answer: ToolAnswer): string[] {
  if (!answer.ok || name !== "search_restaurants") return [];
  return (answer.data as Search).restaurants.flatMap((r) =>
    r.dishes.map((d) => `${d.dish_id} ${d.name} ${rupees(d.price_inr)} from ${r.name}`),
  );
}

export const isEmptySearch = (name: string, answer: ToolAnswer) =>
  name === "search_restaurants" && answer.ok && (answer.data as Search).total_dishes === 0;

/** The best dish of the first three restaurants in a search. */
export function firstDishes(answer: ToolAnswer, withIds = false): string[] {
  if (!answer.ok) return [];
  return (answer.data as Search).restaurants.slice(0, 3).flatMap((r) => {
    const d = r.dishes[0];
    return d
      ? [`${withIds ? `${d.dish_id} ` : ""}${d.name} from ${r.name} for ${rupees(d.price_inr)}`]
      : [];
  });
}
