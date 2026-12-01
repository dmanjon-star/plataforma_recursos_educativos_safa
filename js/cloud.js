/**
 * ============================================================================
 *  cloud.js — Cliente mínimo de Supabase (acceso y base de datos)
 * ============================================================================
 *  Habla con dos servicios de Supabase usando solo fetch (sin librerías,
 *  como el resto de la plataforma):
 *    /auth/v1  → enviar el enlace de acceso, comprobarlo y renovar la sesión
 *    /rest/v1  → leer y guardar perfiles, recursos y categorías
 *
 *  La sesión (tokens de Supabase) se guarda en localStorage para que siga
 *  abierta en ese dispositivo hasta pulsar «Salir». Los permisos de verdad
 *  los comprueba Supabase con las reglas RLS: el navegador no decide nada.
 * ============================================================================
 */
window.EduCloud = (function () {
  const SESSION_KEY = "eduinclusiva_cloud_session_v1";
  /** Se renueva la sesión si le queda menos de un minuto. */
  const REFRESH_MARGIN_S = 60;

  class CloudError extends Error {
    constructor(message, status, code) {
      super(message);
      this.name = "CloudError";
      this.status = status;
      this.code = code;
    }
  }

  const cfg = () => window.EDU_CLOUD || {};
  const base = () => String(cfg().supabaseUrl || "").replace(/\/+$/, "");
  const nowS = () => Math.floor(Date.now() / 1000);

  function configured() {
    return Boolean(cfg().supabaseUrl && cfg().supabaseAnonKey);
  }

  function readSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  let session = readSession();

  function storeSession(value) {
    session = value;
    try {
      if (value) localStorage.setItem(SESSION_KEY, JSON.stringify(value));
      else localStorage.removeItem(SESSION_KEY);
    } catch (e) {
      /* sin localStorage: la sesión dura lo que dure la página */
    }
  }

  /** Llamada HTTP a Supabase. Lanza CloudError si algo falla. */
  async function call(path, { method = "GET", body, token, headers = {} } = {}) {
    const h = { apikey: cfg().supabaseAnonKey, Authorization: `Bearer ${token || cfg().supabaseAnonKey}`, ...headers };
    if (body !== undefined) h["Content-Type"] = "application/json";
    let res;
    try {
      res = await fetch(base() + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    } catch (e) {
      throw new CloudError("No hay conexión con la plataforma. Revisa Internet y vuelve a probar.", 0, "network");
    }
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (e) {
        data = text;
      }
    }
    if (!res.ok) {
      const d = data && typeof data === "object" ? data : {};
      throw new CloudError(String(d.msg || d.message || d.error_description || res.statusText || "Error"), res.status, String(d.error_code || d.code || d.error || ""));
    }
    return data;
  }

  /** Convierte la respuesta de Supabase en la sesión que se guarda. */
  function toSession(d, previousEmail) {
    return {
      access_token: d.access_token,
      refresh_token: d.refresh_token,
      expires_at: d.expires_at || nowS() + (d.expires_in || 3600),
      email: String((d.user && d.user.email) || previousEmail || "").toLowerCase()
    };
  }

  /**
   * Pide a Supabase que envíe el correo con el enlace y el código.
   * create_user: true deja que se cree la cuenta de acceso la primera vez,
   * pero el gancho «antes de crear usuario» de la base de datos lo impide
   * si administración no ha dado de alta ese correo.
   */
  async function sendLink(email, redirectTo) {
    await call(`/auth/v1/otp?redirect_to=${encodeURIComponent(redirectTo)}`, {
      method: "POST",
      body: { email, create_user: true }
    });
  }

  async function verify(body) {
    const data = await call("/auth/v1/verify", { method: "POST", body });
    storeSession(toSession(data));
    return session;
  }

  /** Comprueba el enlace del correo (un solo uso; caduca a los 15 minutos). */
  const verifyTokenHash = (tokenHash) => verify({ type: "email", token_hash: tokenHash });

  /** Comprueba el código de 6 cifras del correo. */
  const verifyCode = (email, token) => verify({ type: "email", email, token });

  /**
   * Devuelve un token válido, renovándolo si está a punto de caducar.
   * Devuelve null si no hay sesión o Supabase ya no la acepta.
   */
  async function accessToken() {
    if (!session) return null;
    if (session.expires_at - REFRESH_MARGIN_S > nowS()) return session.access_token;
    try {
      const data = await call("/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        body: { refresh_token: session.refresh_token }
      });
      storeSession(toSession(data, session.email));
      return session.access_token;
    } catch (e) {
      if (e.code === "network") throw e;
      storeSession(null);
      return null;
    }
  }

  /** Cierra la sesión aquí y en Supabase (si hay conexión). */
  async function signOut() {
    const token = session && session.access_token;
    storeSession(null);
    if (!token) return;
    try {
      await call("/auth/v1/logout", { method: "POST", token });
    } catch (e) {
      /* la sesión local ya está cerrada */
    }
  }

  /** Llamada a la base de datos con la sesión de la persona. */
  async function rest(path, { method = "GET", body, prefer, range } = {}) {
    const token = await accessToken();
    if (!token) throw new CloudError("Tu sesión ha caducado. Vuelve a entrar.", 401, "session");
    const headers = {};
    if (prefer) headers.Prefer = prefer;
    if (range) headers.Range = range;
    return call(`/rest/v1/${path}`, { method, body, token, headers });
  }

  /** Lee todas las filas de una tabla, de 1000 en 1000. */
  async function selectAll(table, query) {
    const PAGE = 1000;
    const out = [];
    for (let from = 0; ; from += PAGE) {
      const rows = (await rest(`${table}?${query}`, { range: `${from}-${from + PAGE - 1}` })) || [];
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
  }

  return {
    CloudError,
    configured,
    sendLink,
    verifyTokenHash,
    verifyCode,
    accessToken,
    signOut,
    rest,
    selectAll,
    hasSession: () => Boolean(session),
    currentEmail: () => (session ? session.email : null)
  };
})();
