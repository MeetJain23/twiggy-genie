import { expect, test } from "vitest";
import { spokenReply } from "@/components/voice";
import type { GenieMessage } from "@/lib/agent/types";
import { ideasFor } from "@/lib/ideas";

test.each([
  ["2026-12-27T03:30:00Z", "breakfast"], // 9 AM in India
  ["2026-12-27T07:30:00Z", "lunch"],
  ["2026-12-27T11:30:00Z", "snack"],
  ["2026-12-27T15:00:00Z", "dinner"],
  ["2026-12-27T19:00:00Z", "late"], // 12:30 AM in India
])("at %s the greeting is about %s", (time, word) => {
  const { greeting, ideas } = ideasFor(new Date(time));
  expect(greeting).toContain(word);
  expect(ideas).toHaveLength(3);
});

test("a summary is read aloud with its dishes and total", () => {
  const message = {
    id: "1",
    role: "assistant",
    parts: [
      { type: "text", text: "A spicy pick for ₹272." },
      {
        type: "data-preview",
        data: {
          items: [{ quantity: 1, name: "Mysore Masala Dosa" }],
          restaurant: { id: "R085", name: "Sweet Corner 85" },
          total_inr: 272,
        },
      },
    ],
  } as unknown as GenieMessage;
  expect(spokenReply(message)).toBe(
    "A spicy pick for rupees 272. 1 Mysore Masala Dosa, from Sweet Corner 85. Total 272 rupees. Say yes to order, or no.",
  );
});
