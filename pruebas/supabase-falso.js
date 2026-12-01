/**
 * Supabase de mentira, en memoria, para las pruebas automáticas.
 *
 * Imita lo que usa la plataforma de /auth/v1 y /rest/v1, con las mismas
 * reglas que supabase/001_acceso_y_recursos.sql:
 *   - Solo se envía enlace a correos dados de alta en «perfiles» (403 si no).
 *   - El enlace y el código sirven una vez, caducan y el último anula al anterior.
 *   - Leer recursos y categorías: perfil activo. Cambiar: solo admin.
 *
 *   const fake = crearSupabaseFalso({ perfiles: [...] });
 *   fake.fetch(url, opciones)        → para pruebas sin navegador
 *   fake.handle(method, url, headers, body) → { status, body }
 */
const crypto = require("node:crypto");

function crearSupabaseFalso({ perfiles = [], expiraEnMs = 15 * 60 * 1000, ahora = () => Date.now() } = {}) {
  const db = {
    perfiles: perfiles.map((p) => ({ activo: true, rol: "docente", creado_en: new Date(0).toISOString(), ...p })),
    recursos: new Map(),
    categorias: new Map()
  };
  const otps = new Map(); // email → { tokenHash, code, expira }
  const tokens = new Map(); // access_token → email
  const refreshes = new Map(); // refresh_token → email
  const correos = []; // correos «enviados»
  const peticiones = []; // registro de llamadas

  const json = (status, body) => ({ status, body: body === undefined ? "" : JSON.stringify(body) });
  const perfilActivo = (email) => db.perfiles.find((p) => p.email === email && p.activo);
  const esAdmin = (email) => {
    const p = perfilActivo(email);
    return Boolean(p && p.rol === "admin");
  };

  function nuevaSesion(email) {
    const access = `acc-${crypto.randomBytes(8).toString("hex")}`;
    const refresh = `ref-${crypto.randomBytes(8).toString("hex")}`;
    tokens.set(access, email);
    refreshes.set(refresh, email);
    return { access_token: access, refresh_token: refresh, expires_in: 3600, token_type: "bearer", user: { email } };
  }

  function auth(method, url, body) {
    const path = url.pathname.replace("/auth/v1", "");
    if (method === "POST" && path === "/otp") {
      const email = String(body.email || "").toLowerCase();
      if (!perfilActivo(email)) return json(403, { code: 403, error_code: "hook_error", msg: "Este correo no está dado de alta en Recursos SAFA." });
      const prev = otps.get(email);
      if (prev && ahora() - prev.enviado < 60 * 1000) {
        return json(429, { code: 429, error_code: "over_email_send_rate_limit", msg: "For security purposes, you can only request this after 60 seconds." });
      }
      const otp = {
        tokenHash: crypto.randomBytes(16).toString("hex"),
        code: String(crypto.randomInt(100000, 999999)),
        expira: ahora() + expiraEnMs,
        enviado: ahora()
      };
      otps.set(email, otp); // anula el anterior
      const redirect = url.searchParams.get("redirect_to");
      correos.push({ email, code: otp.code, link: `${redirect}&token_hash=${otp.tokenHash}` });
      return json(200, {});
    }
    if (method === "POST" && path === "/verify") {
      let email = null;
      if (body.token_hash) {
        for (const [e, o] of otps) if (o.tokenHash === body.token_hash) email = e;
      } else if (body.email) {
        const o = otps.get(String(body.email).toLowerCase());
        if (o && o.code === body.token) email = String(body.email).toLowerCase();
      }
      const otp = email && otps.get(email);
      if (!otp || otp.expira < ahora()) {
        return json(403, { code: 403, error_code: "otp_expired", msg: "Email link is invalid or has expired" });
      }
      otps.delete(email); // un solo uso
      return json(200, nuevaSesion(email));
    }
    if (method === "POST" && path === "/token") {
      const email = refreshes.get(body.refresh_token);
      if (!email) return json(400, { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
      refreshes.delete(body.refresh_token);
      return json(200, nuevaSesion(email));
    }
    if (method === "POST" && path === "/logout") {
      return json(204);
    }
    return json(404, { msg: "not found" });
  }

  /** Lee filtros sencillos de PostgREST: col=eq.valor, id=in.("a","b"). */
  function filtros(url) {
    const out = [];
    for (const [k, v] of url.searchParams) {
      if (v.startsWith("eq.")) out.push((row) => String(row[k]) === v.slice(3));
      if (v.startsWith("in.(")) {
        const vals = v
          .slice(4, -1)
          .split(",")
          .map((x) => x.replace(/^"|"$/g, ""));
        out.push((row) => vals.includes(String(row[k])));
      }
    }
    return (row) => out.every((f) => f(row));
  }

  function rest(method, url, headers, body) {
    const email = tokens.get(String(headers.Authorization || headers.authorization || "").replace("Bearer ", ""));
    if (!email) return json(401, { code: "PGRST301", message: "JWT expired" });
    const table = url.pathname.replace("/rest/v1/", "");
    const match = filtros(url);

    if (table === "perfiles") {
      if (method === "GET") {
        const rows = db.perfiles.filter((p) => (p.email === email || esAdmin(email)) && match(p));
        return json(200, rows.slice().sort((a, b) => a.nombre.localeCompare(b.nombre)));
      }
      if (!esAdmin(email)) return json(403, { code: "42501", message: "new row violates row-level security policy" });
      if (method === "POST") {
        if (db.perfiles.some((p) => p.email === body.email)) return json(409, { code: "23505", message: "duplicate key" });
        db.perfiles.push({ activo: true, creado_en: new Date().toISOString(), creado_por: email, ...body });
        return json(201);
      }
      if (method === "DELETE") {
        const quitar = db.perfiles.filter(match);
        const quedanAdmins = db.perfiles.filter((p) => p.rol === "admin" && p.activo && !quitar.includes(p)).length;
        if (quitar.some((p) => p.rol === "admin") && quedanAdmins === 0) {
          return json(400, { code: "P0001", message: "Debe quedar al menos una cuenta de administración." });
        }
        db.perfiles = db.perfiles.filter((p) => !quitar.includes(p));
        return json(204);
      }
    }

    if (table === "recursos" || table === "categorias") {
      const store = db[table];
      if (method === "GET") {
        if (!perfilActivo(email)) return json(200, []);
        const all = [...store.values()].sort((a, b) => a.orden - b.orden || a.id.localeCompare(b.id));
        const [from, to] = String(headers.Range || "0-999").split("-").map(Number);
        return json(200, all.slice(from, to + 1));
      }
      if (!esAdmin(email)) return json(403, { code: "42501", message: "new row violates row-level security policy" });
      if (method === "POST") {
        for (const row of body) store.set(row.id, { id: row.id, datos: JSON.parse(JSON.stringify(row.datos)), orden: row.orden });
        return json(201);
      }
      if (method === "DELETE") {
        for (const row of [...store.values()]) if (match(row)) store.delete(row.id);
        return json(204);
      }
    }
    return json(404, { message: "not found" });
  }

  function handle(method, rawUrl, headers = {}, body) {
    const url = new URL(rawUrl);
    const parsed = typeof body === "string" && body ? JSON.parse(body) : body || {};
    peticiones.push({ method, path: url.pathname, search: url.search, body: parsed });
    if (url.pathname.startsWith("/auth/v1/")) return auth(method, url, parsed);
    if (url.pathname.startsWith("/rest/v1/")) return rest(method, url, headers, parsed);
    return json(404, {});
  }

  /** fetch compatible para pruebas sin navegador. */
  async function fakeFetch(url, opts = {}) {
    const r = handle(opts.method || "GET", url, opts.headers || {}, opts.body);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      statusText: String(r.status),
      text: async () => r.body
    };
  }

  return { handle, fetch: fakeFetch, db, correos, peticiones, otps, ultimoCorreo: (email) => correos.filter((c) => c.email === email).pop() };
}

module.exports = { crearSupabaseFalso };
