"use client";

import { type FormEvent, useState } from "react";
import { ALLERGENS } from "@/lib/guard/allergens";
import { api, messageOf } from "./api";

export type ProfileView = {
  diet: string;
  allergens: string[];
  city: string | null;
  address: string | null;
  budget_inr: number | null;
};

const DIETS = [
  ["veg", "Vegetarian"],
  ["jain", "Jain"],
  ["eggetarian", "Eggetarian"],
  ["nonveg", "Everything"],
];
const label = (name: string) => {
  const text = name.replace("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};
const tracked: readonly string[] = ALLERGENS;

export function ProfileForm({
  cities,
  profile,
}: {
  cities: string[];
  profile: ProfileView | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const other = profile?.allergens.filter((a) => !tracked.includes(a)).join(", ");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const budget = String(form.get("budget") ?? "").trim();
    setBusy(true);
    setError("");
    try {
      await api("/api/profile", "PUT", {
        diet: form.get("diet"),
        allergens: [...form.getAll("allergen"), ...String(form.get("other") ?? "").split(",")]
          .map((a) => String(a).trim())
          .filter(Boolean),
        city: form.get("city"),
        address: form.get("address"),
        budget_inr: budget === "" ? null : Number(budget),
      });
      window.location.assign("/");
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      <fieldset>
        <legend>Diet</legend>
        <div className="choices">
          {DIETS.map(([value, text]) => (
            <label className="choice" key={value}>
              <input
                type="radio"
                name="diet"
                value={value}
                defaultChecked={profile?.diet === value}
                required
              />
              <span>{text}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Allergies</legend>
        <div className="choices">
          {ALLERGENS.map((value) => (
            <label className="choice" key={value}>
              <input
                type="checkbox"
                name="allergen"
                value={value}
                defaultChecked={profile?.allergens.includes(value)}
              />
              <span>{label(value)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="field">
        <span>Other allergies, separated by commas</span>
        <input name="other" defaultValue={other} maxLength={200} />
        <small className="muted">
          Twiggy has no data for allergens outside the list above. If you add one, dishes that may
          contain it are blocked, and that can be all of them.
        </small>
      </label>
      <label className="field">
        <span>City</span>
        <select name="city" defaultValue={profile?.city ?? ""} required>
          <option value="" disabled>
            Choose a city
          </option>
          {cities.map((city) => (
            <option key={city}>{city}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Delivery address</span>
        <input
          name="address"
          defaultValue={profile?.address ?? ""}
          minLength={3}
          maxLength={200}
          autoComplete="street-address"
          required
        />
        <small className="muted">
          This is a demo, so a made up address is fine. Delivery times are worked out from the city
          centre.
        </small>
      </label>
      <label className="field">
        <span>Usual budget per order in rupees (optional)</span>
        <input
          name="budget"
          type="number"
          inputMode="numeric"
          min={1}
          max={1000000}
          defaultValue={profile?.budget_inr ?? ""}
        />
        <small className="muted">Genie asks a second time before going over it.</small>
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="button" type="submit" disabled={busy}>
        Save profile
      </button>
    </form>
  );
}
