import { headers } from "next/headers";
import { db } from "@/db";
import { getProfile, type Profile } from "@/lib/core/profile";
import { CoreError } from "@/lib/core/result";
import { auth } from "./server";

/** Who is looking at a page. The profile is null until the user has filled it in. */
export async function visitor(): Promise<
  { userId: string; name: string; profile: Profile | null } | undefined
> {
  const session = await auth().api.getSession({ headers: await headers() });
  if (!session) return undefined;
  const { id: userId, name } = session.user;
  try {
    return { userId, name, profile: await getProfile(db(), userId) };
  } catch (error) {
    if (error instanceof CoreError) return { userId, name, profile: null };
    throw error;
  }
}
