"use client";

import { useState } from "react";
import { api } from "./api";

function Copyable({ label, text }: { label: string; text: string }) {
  const [status, setStatus] = useState("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setStatus("Copied"); } catch { setStatus("Select the text and copy it"); }
  };
  return (
    <div className="copyable">
      <div><h3>{label}</h3><button type="button" className="link" onClick={copy} aria-label={`Copy ${label}`}>Copy</button><span role="status" className="muted">{status}</span></div>
      <pre tabIndex={0} aria-label={label}>{text}</pre>
    </div>
  );
}

/** Lets a customer order from their own AI assistant instead of Genie. */
export function Connect() {
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    setError("");
    try { setToken((await api<{ token: string }>("/api/auth/mcp-token", "POST")).token); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  const url = token && `${window.location.origin}/mcp`;
  return (
    <section className="connect" aria-labelledby="connect-title">
      <h2 id="connect-title">Use another AI assistant</h2>
      <p className="muted">Order from Claude Code, Cursor or any assistant that supports MCP. Your diet and allergies still apply.</p>
      {!token && <button type="button" className="secondary" onClick={create} disabled={busy}>{busy ? "Creating…" : "Create a token"}</button>}
      {error && <p className="error" role="alert">{error}</p>}
      {token && <>
        <p className="notice">Copy this now: it won&apos;t be shown again. It works for 30 days, and anyone who has it can order as you.</p>
        <Copyable label="Token" text={token} />
        <Copyable label="Claude Code" text={`claude mcp add --transport http twiggy ${url} --header "Authorization: Bearer ${token}"`} />
        <Copyable label="Cursor (mcp.json)" text={JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)} />
      </>}
    </section>
  );
}
