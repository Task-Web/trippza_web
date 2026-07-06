const baseUrl = "";

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    credentials: "include",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new Error(data?.detail || data?.error || `Request failed: ${response.status}`);
  }
  return data;
}

export const api = {
  baseUrl,
  getState() {
    return request("/api/state");
  },
  replaceState(data, note = null, meta = undefined) {
    return request("/api/state", {
      method: "PUT",
      body: JSON.stringify({ data, note, meta })
    });
  }
};
