"use client";

import { useState } from "react";
import { api, messageOf } from "./api";

type TokenRow = { id: string; created_at: string; expires_at: string };

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Kolkata",
  });

export function ConnectAssistant({ tokens }: { tokens: TokenRow[] }) {
  const [rows, setRows] = useState(tokens);
  const [fresh, setFresh] = useState("");
  const [error, setError] = useState("");

  async function run(work: () => Promise<void>) {
    setError("");
    try {
      await work();
      setRows(await api<TokenRow[]>("/api/tokens"));
    } catch (e) {
      setError(messageOf(e));
    }
  }

  return (
    <section>
      <h2>Order from another assistant</h2>
      <p className="muted">
        Create a token, then add this site's address with /mcp at the end to Claude, Cursor or any
        other MCP client. It uses the same cart and the same safety rules as this page.
      </p>
      {fresh && (
        <div>
          <pre className="token">{fresh}</pre>
          <p className="small">
            Copy it now, because it is shown only once. Treat it like a password.
          </p>
        </div>
      )}
      {rows.map((row) => (
        <div className="row" key={row.id}>
          <span>
            Token from {day(row.created_at)}, works until {day(row.expires_at)}
          </span>
          <button
            className="link"
            type="button"
            onClick={() =>
              run(async () => {
                await api(`/api/tokens/${row.id}`, "DELETE");
                setFresh("");
              })
            }
          >
            Remove
          </button>
        </div>
      ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div>
        <button
          className="button quiet"
          type="button"
          onClick={() =>
            run(async () => setFresh((await api<{ token: string }>("/api/tokens", "POST")).token))
          }
        >
          Create a token
        </button>
      </div>
    </section>
  );
}
