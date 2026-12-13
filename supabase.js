(() => {
  "use strict";

  const SESSION_KEY = "aziel36.supabase-session.v1";
  const config = window.AZIEL_CONFIG || {};
  let session = null;

  try {
    session = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
  } catch (error) {
    console.error("No se pudo leer la sesión sincronizada:", error);
  }

  function isConfigured() {
    return typeof config.supabaseUrl === "string" && config.supabaseUrl.startsWith("https://") &&
      typeof config.supabaseAnonKey === "string" && config.supabaseAnonKey.length > 10;
  }

  function persistSession(value) {
    session = value;
    try {
      if (value) localStorage.setItem(SESSION_KEY, JSON.stringify(value));
      else localStorage.removeItem(SESSION_KEY);
    } catch (error) {
      console.error("No se pudo persistir la sesión Supabase:", error);
      throw new Error("No se pudo guardar la sesión en este navegador.");
    }
  }

  async function decodeResponse(response) {
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) {
      throw new Error(data?.msg || data?.message || data?.error_description || data?.error || `Supabase respondió ${response.status}`);
    }
    return data;
  }

  async function refreshSession() {
    if (!session?.refresh_token) throw new Error("La sesión expiró. Inicia sesión de nuevo.");
    const response = await fetch(`${config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json", apikey: config.supabaseAnonKey },
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    });
    const refreshed = await decodeResponse(response);
    persistSession({ ...refreshed, expires_at: Date.now() + refreshed.expires_in * 1000 });
  }

  async function request(path, { method = "GET", body, authenticated = true, retry = true } = {}) {
    if (!isConfigured()) throw new Error("Supabase aún no está configurado.");
    if (authenticated && !session?.access_token) throw new Error("Inicia sesión para sincronizar el historial.");
    if (authenticated && session.expires_at && session.expires_at < Date.now() + 30_000) await refreshSession();
    const headers = { apikey: config.supabaseAnonKey, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (authenticated && session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
    const response = await fetch(`${config.supabaseUrl}/${path}`, {
      method, cache: "no-store", headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 401 && authenticated && retry) {
      await refreshSession();
      return request(path, { method, body, authenticated, retry: false });
    }
    return decodeResponse(response);
  }

  async function signUp(email, password) {
    const result = await request("auth/v1/signup", { method: "POST", authenticated: false, body: { email, password } });
    if (result.access_token) persistSession({ ...result, expires_at: Date.now() + result.expires_in * 1000 });
    return { user: result.user, needsEmailConfirmation: !result.access_token };
  }

  async function signIn(email, password) {
    const result = await request("auth/v1/token?grant_type=password", {
      method: "POST", authenticated: false, body: { email, password },
    });
    persistSession({ ...result, expires_at: Date.now() + result.expires_in * 1000 });
    return result.user;
  }

  async function signOut() {
    if (session?.access_token) await request("auth/v1/logout", { method: "POST", body: {} });
    persistSession(null);
  }

  async function getUser() {
    if (!session?.access_token) return null;
    try {
      return await request("auth/v1/user");
    } catch (error) {
      if (/session expired|invalid.*token|refresh token/i.test(error.message)) persistSession(null);
      throw error;
    }
  }

  function callFunction(name, body) {
    return request(`functions/v1/${name}`, { method: "POST", body });
  }

  window.AzielBackend = {
    isConfigured,
    isSignedIn: () => Boolean(session?.access_token),
    signUp,
    signIn,
    signOut,
    getUser,
    callFunction,
  };
})();
