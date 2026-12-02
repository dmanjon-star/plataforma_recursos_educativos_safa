/**
 * ============================================================================
 *  auth.js — Acceso por enlace en el correo, cuentas y permisos
 * ============================================================================
 *  Cómo se entra (sin contraseña):
 *    1. La persona escribe su correo y pulsa «Enviarme el enlace».
 *    2. Supabase le envía un correo con un enlace y un código de 6 cifras.
 *    3. El enlace abre la plataforma con un botón «Entrar» (así los filtros
 *       de correo que abren enlaces no lo gastan). También vale el código.
 *    4. El enlace y el código sirven UNA vez y caducan a los 15 minutos.
 *
 *  Roles:
 *    - «docente»: puede ver, buscar, abrir y descargar recursos.
 *    - «admin»:   además puede añadir, modificar y borrar recursos,
 *                 categorías y cuentas de docentes.
 *
 *  Las cuentas son filas de la tabla «perfiles» (correo, nombre, rol,
 *  activo). Solo entra quien administración haya dado de alta. Las
 *  comprobaciones de aquí ordenan la interfaz; las que protegen los datos
 *  están en Supabase (reglas RLS de supabase/001_acceso_y_recursos.sql).
 * ============================================================================
 */
window.EduAuth = (function () {
  const Cloud = () => window.EduCloud;

  /** Qué puede hacer cada rol. */
  const PERMISSIONS = {
    docente: ["resource:view", "resource:download"],
    admin: [
      "resource:view",
      "resource:download",
      "resource:create",
      "resource:update",
      "resource:delete",
      "category:create",
      "category:update",
      "category:delete",
      "user:manage",
      "data:import",
      "data:export"
    ]
  };

  /** Páginas a las que se puede volver después de entrar. */
  const ROUTES = ["catalogo", "admin", "ayuda"];
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  /** Tiempo mínimo entre dos enlaces para el mismo correo. */
  const RESEND_WAIT_MS = 60 * 1000;

  /** Mismo mensaje exista o no la cuenta: no se da pista de qué correos hay. */
  const SENT_MESSAGE = "Si tu correo está dado de alta, te hemos enviado un enlace para entrar.";
  const NOT_ACTIVE_MESSAGE = "Tu cuenta no está activa en la plataforma. Pide ayuda al equipo de administración del colegio.";

  let session = null;
  /** Cuándo se pidió el último enlace para cada correo, en esta pantalla. */
  const lastSentAt = new Map();

  const normEmail = (e) => String(e || "").trim().toLowerCase();

  /** Solo se acepta volver a una página de la plataforma. */
  function safeNext(value) {
    return ROUTES.includes(value) ? value : "catalogo";
  }

  /**
   * Dirección a la que lleva el enlace del correo. Siempre es la de la
   * plataforma (siteUrl); solo cambia la página de destino.
   */
  function redirectUrl(next) {
    const site = (window.EDU_CLOUD || {}).siteUrl || `${location.origin}${location.pathname}`;
    const url = new URL(site);
    url.search = "";
    url.hash = "";
    url.searchParams.set("acceso", "1");
    url.searchParams.set("next", safeNext(next));
    return url.toString();
  }

  /**
   * Lee el enlace del correo en la dirección actual:
   *   …/?acceso=1&next=admin&token_hash=…
   * @returns {{tokenHash:string|null, next:string, error:string|null}|null}
   */
  function readIncomingLink(href) {
    const url = new URL(href || location.href);
    const p = url.searchParams;
    const fromHash = new URLSearchParams(url.hash.replace(/^#/, ""));
    const tokenHash = p.get("token_hash");
    const error = p.get("error_description") || fromHash.get("error_description");
    if (!tokenHash && !error && !p.has("acceso")) return null;
    return { tokenHash: tokenHash || null, next: safeNext(p.get("next")), error: error || null };
  }

  /** Lee el perfil de la persona. Sin perfil activo, no hay acceso. */
  async function startSession() {
    const email = Cloud().currentEmail();
    if (!email) return { ok: false };
    const rows = await Cloud().rest(`perfiles?select=email,nombre,rol,activo&email=eq.${encodeURIComponent(email)}`);
    const profile = rows && rows[0];
    if (!profile || !profile.activo) {
      await Cloud().signOut();
      session = null;
      return { ok: false, message: NOT_ACTIVE_MESSAGE };
    }
    session = {
      userId: profile.email,
      username: profile.email,
      email: profile.email,
      displayName: profile.nombre,
      role: profile.rol === "admin" ? "admin" : "docente"
    };
    return { ok: true, user: session };
  }

  /**
   * Recupera la sesión guardada en este dispositivo.
   * @returns {Promise<{ok:boolean, message?:string}>}
   */
  async function init() {
    session = null;
    if (!Cloud().configured()) {
      return { ok: false, message: "La plataforma todavía no está conectada a su base de datos. Avisa al equipo de administración." };
    }
    if (!Cloud().hasSession()) return { ok: false };
    try {
      return await startSession();
    } catch (e) {
      if (e.status === 401 || e.code === "session") await Cloud().signOut();
      return { ok: false, message: e.code === "network" ? e.message : undefined };
    }
  }

  /**
   * Pide el enlace de acceso para un correo.
   * @returns {Promise<{ok:boolean, message:string, email?:string, wait?:number}>}
   */
  async function requestLink(email, next) {
    const addr = normEmail(email);
    if (!EMAIL_RE.test(addr)) {
      return { ok: false, message: "Escribe tu correo completo. Por ejemplo: nombre@fundacionsafa.es" };
    }
    const wait = (lastSentAt.get(addr) || 0) + RESEND_WAIT_MS - Date.now();
    if (wait > 0) {
      const secs = Math.ceil(wait / 1000);
      return { ok: false, wait: secs, message: `Espera ${secs} segundos para pedir otro enlace.` };
    }
    try {
      await Cloud().sendLink(addr, redirectUrl(next));
    } catch (e) {
      if (e.code === "network") return { ok: false, message: e.message };
      if (e.status === 429) return { ok: false, message: "Has pedido varios enlaces seguidos. Espera un minuto y vuelve a probar." };
      if (e.status >= 500) return { ok: false, message: "No hemos podido enviar el correo ahora. Prueba en unos minutos o avisa a administración." };
      // 4xx: el correo no está dado de alta. Se responde igual que si lo estuviera.
    }
    lastSentAt.set(addr, Date.now());
    return { ok: true, email: addr, message: SENT_MESSAGE };
  }

  async function finishSignIn() {
    try {
      const result = await startSession();
      if (result.ok) lastSentAt.clear();
      return result.ok ? result : { ok: false, message: result.message || NOT_ACTIVE_MESSAGE };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  }

  /** Entra con el enlace del correo (después de pulsar «Entrar»). */
  async function completeLink(tokenHash) {
    if (!tokenHash) return { ok: false, message: "Este enlace no está completo. Pide uno nuevo." };
    try {
      await Cloud().verifyTokenHash(tokenHash);
    } catch (e) {
      return {
        ok: false,
        message: e.code === "network" ? e.message : "Este enlace ya se ha usado o ha caducado (dura 15 minutos). Pide uno nuevo."
      };
    }
    return finishSignIn();
  }

  /** Entra con el código de 6 cifras del correo. */
  async function verifyCode(email, code) {
    const token = String(code || "").replace(/\s+/g, "");
    if (!/^\d{6,10}$/.test(token)) return { ok: false, message: "Escribe el código de 6 números que viene en el correo." };
    try {
      await Cloud().verifyCode(normEmail(email), token);
    } catch (e) {
      return {
        ok: false,
        message: e.code === "network" ? e.message : "El código no es correcto o ha caducado. Revísalo o pide un enlace nuevo."
      };
    }
    return finishSignIn();
  }

  /** Cierra la sesión en este dispositivo. */
  function logout() {
    session = null;
    return Cloud().signOut();
  }

  function currentUser() {
    return session;
  }

  function isAdmin() {
    return Boolean(session && session.role === "admin");
  }

  /** ¿Puede el usuario actual hacer esta acción? */
  function can(action) {
    return Boolean(session && (PERMISSIONS[session.role] || []).includes(action));
  }

  /**
   * Lanza un error si el usuario no tiene permiso. Todas las funciones que
   * cambian datos en app.js llaman a esto ANTES de hacer nada.
   */
  function require(action) {
    if (!can(action)) {
      throw new Error("No tienes permiso para hacer esto. Solo el equipo de administración puede.");
    }
  }

  /* ------------------------------------------------------------------ */
  /* Cuentas (solo administración)                                        */
  /* ------------------------------------------------------------------ */
  async function listUsers() {
    require("user:manage");
    const rows = await Cloud().rest("perfiles?select=email,nombre,rol,activo,creado_en&order=nombre.asc");
    return (rows || []).map((p) => ({
      id: p.email,
      email: p.email,
      displayName: p.nombre,
      role: p.rol,
      active: p.activo,
      createdAt: p.creado_en
    }));
  }

  /** Envía a una persona el enlace para entrar (invitación o reenvío). */
  async function sendInvite(email) {
    require("user:manage");
    try {
      await Cloud().sendLink(normEmail(email), redirectUrl("catalogo"));
      return { ok: true, message: `Hemos enviado a ${normEmail(email)} un enlace para entrar.` };
    } catch (e) {
      if (e.status === 429) return { ok: false, message: "Se han enviado varios correos seguidos. Espera un minuto y vuelve a probar." };
      return { ok: false, message: `No se pudo enviar el correo: ${e.message}` };
    }
  }

  /**
   * Da de alta una cuenta y le envía la invitación.
   * @returns {Promise<{ok:boolean, message:string}>}
   */
  async function createUser({ displayName, email, role }) {
    require("user:manage");
    const addr = normEmail(email);
    const name = String(displayName || "").trim();
    if (!name) return { ok: false, message: "Escribe el nombre de la persona." };
    if (!EMAIL_RE.test(addr)) return { ok: false, message: "Escribe un correo válido. Por ejemplo: maria.lopez@fundacionsafa.es" };
    try {
      await Cloud().rest("perfiles", {
        method: "POST",
        body: { email: addr, nombre: name, rol: role === "admin" ? "admin" : "docente" },
        prefer: "return=minimal"
      });
    } catch (e) {
      if (e.status === 409 || e.code === "23505") return { ok: false, message: "Ya existe una cuenta con ese correo." };
      return { ok: false, message: `No se pudo crear la cuenta: ${e.message}` };
    }
    const invite = await sendInvite(addr);
    return {
      ok: true,
      message: invite.ok
        ? `Cuenta creada. Hemos enviado a ${addr} un enlace para entrar.`
        : `Cuenta creada, pero no se pudo enviar el correo ahora. Pulsa «Enviar enlace» en la lista más tarde.`
    };
  }

  /** Borra una cuenta. No se puede borrar la propia ni el último admin. */
  async function deleteUser(email) {
    require("user:manage");
    const addr = normEmail(email);
    if (session.email === addr) return { ok: false, message: "No puedes borrar tu propia cuenta." };
    const users = await listUsers();
    const user = users.find((u) => u.email === addr);
    if (!user) return { ok: false, message: "No se encuentra la cuenta." };
    if (user.role === "admin" && users.filter((u) => u.role === "admin" && u.active).length <= 1) {
      return { ok: false, message: "Debe quedar al menos una cuenta de administración." };
    }
    try {
      await Cloud().rest(`perfiles?email=eq.${encodeURIComponent(addr)}`, { method: "DELETE", prefer: "return=minimal" });
    } catch (e) {
      return { ok: false, message: `No se pudo borrar: ${e.message}` };
    }
    return { ok: true, message: `Cuenta de «${user.displayName}» borrada. Ya no podrá entrar.` };
  }

  return {
    init,
    readIncomingLink,
    redirectUrl,
    requestLink,
    completeLink,
    verifyCode,
    logout,
    currentUser,
    isAdmin,
    can,
    require,
    listUsers,
    createUser,
    sendInvite,
    deleteUser,
    RESEND_WAIT_MS
  };
})();
