import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { Genie } from "@/components/genie";
import { db } from "@/db";
import { latestChat } from "@/lib/agent/store";
import { visitor } from "@/lib/auth/visitor";
import { viewCart } from "@/lib/core/cart";
import { profileView } from "@/lib/core/profile";
import { ideasFor } from "@/lib/ideas";

export const dynamic = "force-dynamic";

export default async function Home() {
  const person = await visitor();
  if (!person) {
    return (
      <main className="landing">
        <section className="pitch">
          <h1>Say what you feel like eating</h1>
          <p className="said">Something spicy under ₹300, no peanuts, here in 30 minutes</p>
          <p>
            Genie finds it, checks it against your diet and allergies, and orders only after your
            yes. Twiggy is a demo, so no real food or money is involved.
          </p>
        </section>
        <AuthForm />
      </main>
    );
  }
  if (!person.profile) redirect("/profile");
  const [chat, cart] = await Promise.all([
    latestChat(db(), person.userId),
    viewCart(db(), person.userId),
  ]);
  const { greeting, ideas } = ideasFor(new Date());
  return (
    <Genie
      chat={chat}
      cart={cart}
      profile={profileView(person.profile)}
      start={{ greeting, ideas: ideas.map((i) => i.text) }}
    />
  );
}
