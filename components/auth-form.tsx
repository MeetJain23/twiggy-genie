"use client";

import { type FormEvent, useState } from "react";
import { api, messageOf } from "./api";

export function AuthForm() {
  const [isNew, setIsNew] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await api(`/api/auth/${isNew ? "sign-up" : "sign-in"}/email`, "POST", {
        email: form.get("email"),
        password: form.get("password"),
        ...(isNew && { name: form.get("name") }),
      });
      window.location.assign("/");
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  return (
    <section className="entry">
      <h2>{isNew ? "Create an account" : "Welcome back"}</h2>
      <form className="form" onSubmit={submit}>
        {isNew && (
          <label className="field">
            <span>Name</span>
            <input name="name" autoComplete="name" maxLength={60} required />
          </label>
        )}
        <label className="field">
          <span>Email</span>
          <input name="email" type="email" autoComplete="email" maxLength={120} required />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            name="password"
            type="password"
            autoComplete={isNew ? "new-password" : "current-password"}
            minLength={10}
            maxLength={128}
            required
          />
          {isNew && <small className="muted">At least 10 characters.</small>}
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="button" type="submit" disabled={busy}>
          {isNew ? "Create account" : "Sign in"}
        </button>
      </form>
      <button className="link" type="button" onClick={() => setIsNew(!isNew)}>
        {isNew ? "I already have an account" : "I need an account"}
      </button>
    </section>
  );
}
