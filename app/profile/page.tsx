import Link from "next/link";
import { redirect } from "next/navigation";
import { ConnectAssistant } from "@/components/connect-assistant";
import { ProfileForm } from "@/components/profile-form";
import { db } from "@/db";
import { cities } from "@/db/schema";
import { listTokens } from "@/lib/auth/tokens";
import { visitor } from "@/lib/auth/visitor";
import { profileView } from "@/lib/core/profile";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your profile, Twiggy Genie" };

export default async function ProfilePage() {
  const person = await visitor();
  if (!person) redirect("/");
  const served = (await db().select({ name: cities.name }).from(cities)).map((c) => c.name).sort();
  return (
    <main className="sheet">
      <section>
        <h1>{person.profile ? "Your food profile" : "First, what can you eat?"}</h1>
        <p className="muted">
          Genie never adds a dish that breaks your diet or contains your allergens, whatever anyone
          types in the chat.
        </p>
        <ProfileForm
          cities={served}
          profile={person.profile ? profileView(person.profile) : null}
        />
        {person.profile && (
          <p>
            <Link href="/">Back to the chat</Link>
          </p>
        )}
      </section>
      {person.profile && <ConnectAssistant tokens={await listTokens(db(), person.userId)} />}
    </main>
  );
}
