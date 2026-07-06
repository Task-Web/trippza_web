"use client";

import { useEffect, useState } from "react";
import { api } from "./apiClient";

const defaultPayload = `{
  "data": {
    "cities": {},
    "trains": [],
    "bookings": [],
    "refunds": [],
    "user": { "passengers": [] }
  },
  "note": "Editable runtime state"
}`;

export default function StateManage() {
  const [text, setText] = useState(defaultPayload);
  const [status, setStatus] = useState("Ready");
  const [loading, setLoading] = useState(false);

  const refresh = async () => {
    setLoading(true);
    try {
      const state = await api.getState();
      setText(JSON.stringify(state.state || state, null, 2));
      setStatus("State loaded");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const save = async () => {
    setLoading(true);
    try {
      const payload = JSON.parse(text);
      const data = payload.data ?? payload.state?.data ?? payload;
      const note = payload.note ?? "Updated from state manager";
      const meta = payload.meta ?? payload.state?.meta;
      const saved = await api.replaceState(data, note, meta);
      setText(JSON.stringify(saved.state || saved, null, 2));
      setStatus("State saved");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  };

  return (
    <main style={{ maxWidth: 1100, margin: "32px auto", padding: "0 20px", fontFamily: "Arial, sans-serif" }}>
      <h1 style={{ marginBottom: 8 }}>Trippza State Manager</h1>
      <p style={{ color: "#566", marginTop: 0 }}>Inspect and replace the state for the current user cookie.</p>
      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        <button onClick={refresh} disabled={loading} style={buttonStyle}>Refresh</button>
        <button onClick={save} disabled={loading} style={buttonStyle}>Save</button>
        <a href="/index.html" style={{ ...buttonStyle, textDecoration: "none" }}>Open Site</a>
      </div>
      <div style={{ marginBottom: 12, color: status === "State saved" || status === "State loaded" ? "#0f7b38" : "#334" }}>{status}</div>
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        spellCheck={false}
        style={{ width: "100%", minHeight: 640, fontFamily: "Consolas, monospace", fontSize: 13, padding: 14, border: "1px solid #ccd6e0", borderRadius: 8 }}
      />
    </main>
  );
}

const buttonStyle = {
  background: "#1f5ff0",
  color: "white",
  border: 0,
  borderRadius: 6,
  padding: "9px 14px",
  cursor: "pointer"
};
