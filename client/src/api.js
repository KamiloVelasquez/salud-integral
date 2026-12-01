let csrf = "";
export async function api(path, options = {}) {
  const { body, ...rest } = options;
  const response = await fetch("/api" + path, {
    credentials: "same-origin",
    ...rest,
    headers: {
      ...(body !== undefined
        ? { "Content-Type": "application/json", "X-CSRF-Token": csrf }
        : {}),
      ...rest.headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || "No se pudo completar la operación.");
    error.status = response.status;
    throw error;
  }
  if (data.csrf) csrf = data.csrf;
  return data;
}
export const post = (path, body = {}) => api(path, { method: "POST", body });
