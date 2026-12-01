/**
 * Pruebas del acceso por enlace y del guardado en Supabase (sin navegador).
 * Ejecutar:  node --test pruebas/*.test.js
 *
 * Carga config.js, cloud.js, storage.js y auth.js en un contexto aislado
 * (vm) con un Supabase de mentira (supabase-falso.js).
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const { crearSupabaseFalso } = require("./supabase-falso");

const SITE = "https://dmanjon-star.github.io/plataforma_recursos_educativos_safa/";
const ADMIN = "admin@fundacionsafa.es";
const DOCENTE = "docente@fundacionsafa.es";

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k)
  };
}

/** Plataforma cargada con un Supabase falso. */
function loadPlatform(opts = {}) {
  let reloj = Date.parse("2026-12-01T08:00:00Z");
  const fake = crearSupabaseFalso({
    perfiles: [
      { email: ADMIN, nombre: "Administración", rol: "admin" },
      { email: DOCENTE, nombre: "María López", rol: "docente" },
      { email: "baja@fundacionsafa.es", nombre: "Antigua", rol: "docente", activo: false }
    ],
    ahora: () => reloj,
    ...opts
  });
  const localStorage = opts.localStorage || memoryStorage();
  const ctx = {
    console,
    TextEncoder,
    URL,
    URLSearchParams,
    localStorage,
    fetch: fake.fetch,
    location: { href: SITE, origin: "https://dmanjon-star.github.io", pathname: "/plataforma_recursos_educativos_safa/", hash: "" },
    EDU_CLOUD: { supabaseUrl: "https://falso.supabase.co", supabaseAnonKey: "anon-publica", siteUrl: SITE }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ["data-catalogo.js", "data.js", "utils.js", "config.js", "cloud.js", "storage.js", "auth.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", f), "utf8"), ctx, { filename: f });
  }
  return { W: ctx, fake, localStorage, avanzar: (ms) => (reloj += ms) };
}

/** Otra pestaña u otro dispositivo contra el mismo Supabase. */
function otroDispositivo(p, opts = {}) {
  const p2 = loadPlatform(opts);
  p2.W.fetch = p.fake.fetch;
  p2.fake = p.fake;
  p2.avanzar = p.avanzar;
  return p2;
}

/** Pide el enlace y entra con él. */
async function entrar(p, email) {
  const r = await p.W.EduAuth.requestLink(email, "catalogo");
  assert.equal(r.ok, true);
  const link = p.fake.ultimoCorreo(email).link;
  const incoming = p.W.EduAuth.readIncomingLink(link);
  return p.W.EduAuth.completeLink(incoming.tokenHash);
}

test("el enlace vuelve a la plataforma con la página pedida (y solo a páginas conocidas)", () => {
  const { W } = loadPlatform();
  const url = new URL(W.EduAuth.redirectUrl("admin"));
  assert.equal(url.origin + url.pathname, SITE.replace(/\/$/, "/"));
  assert.equal(url.searchParams.get("next"), "admin");
  assert.equal(new URL(W.EduAuth.redirectUrl("https://malo.example")).searchParams.get("next"), "catalogo");
  assert.equal(new URL(W.EduAuth.redirectUrl("//malo.example")).hostname, "dmanjon-star.github.io");
});

test("readIncomingLink lee el token y limpia el destino", () => {
  const { W } = loadPlatform();
  assert.equal(W.EduAuth.readIncomingLink(SITE), null);
  const r = W.EduAuth.readIncomingLink(`${SITE}?acceso=1&next=ayuda&token_hash=abc`);
  assert.equal(r.tokenHash, "abc");
  assert.equal(r.next, "ayuda");
  assert.equal(W.EduAuth.readIncomingLink(`${SITE}?acceso=1&next=javascript:alert(1)&token_hash=abc`).next, "catalogo");
  assert.ok(W.EduAuth.readIncomingLink(`${SITE}#error=access_denied&error_description=Email+link+is+invalid`).error);
});

test("mismo mensaje para un correo dado de alta y para uno que no lo está", async () => {
  const p = loadPlatform();
  const dadoDeAlta = await p.W.EduAuth.requestLink(DOCENTE, "catalogo");
  const p2 = loadPlatform();
  const desconocido = await p2.W.EduAuth.requestLink("nadie@ejemplo.com", "catalogo");
  assert.equal(dadoDeAlta.ok, true);
  assert.equal(desconocido.ok, true);
  assert.equal(dadoDeAlta.message, desconocido.message);
  assert.equal(p2.fake.correos.length, 0, "no se envía correo a quien no está dado de alta");
  assert.equal(p.fake.correos.length, 1);
});

test("correo mal escrito → aviso claro y no se llama a Supabase", async () => {
  const p = loadPlatform();
  const r = await p.W.EduAuth.requestLink("maria@", "catalogo");
  assert.equal(r.ok, false);
  assert.match(r.message, /correo completo/);
  assert.equal(p.fake.peticiones.length, 0);
});

test("hay que esperar 60 segundos para pedir otro enlace", async () => {
  const p = loadPlatform();
  assert.equal((await p.W.EduAuth.requestLink(DOCENTE)).ok, true);
  const segundo = await p.W.EduAuth.requestLink(DOCENTE);
  assert.equal(segundo.ok, false);
  assert.ok(segundo.wait > 0 && segundo.wait <= 60);
});

test("el enlace del correo abre la sesión con el perfil y el rol", async () => {
  const p = loadPlatform();
  const r = await entrar(p, DOCENTE);
  assert.equal(r.ok, true);
  const u = p.W.EduAuth.currentUser();
  assert.equal(u.email, DOCENTE);
  assert.equal(u.displayName, "María López");
  assert.equal(p.W.EduAuth.isAdmin(), false);
  assert.equal(p.W.EduAuth.can("resource:create"), false);
  assert.throws(() => p.W.EduAuth.require("user:manage"), /No tienes permiso/);
});

test("el enlace sirve una sola vez", async () => {
  const p = loadPlatform();
  await p.W.EduAuth.requestLink(DOCENTE);
  const { link } = p.fake.ultimoCorreo(DOCENTE);
  const hash = p.W.EduAuth.readIncomingLink(link).tokenHash;
  assert.equal((await p.W.EduAuth.completeLink(hash)).ok, true);
  await p.W.EduAuth.logout();
  const segunda = await p.W.EduAuth.completeLink(hash);
  assert.equal(segunda.ok, false);
  assert.match(segunda.message, /ya se ha usado o ha caducado/);
});

test("el enlace caduca a los 15 minutos", async () => {
  const p = loadPlatform();
  await p.W.EduAuth.requestLink(DOCENTE);
  const hash = p.W.EduAuth.readIncomingLink(p.fake.ultimoCorreo(DOCENTE).link).tokenHash;
  p.avanzar(15 * 60 * 1000 + 1000);
  const r = await p.W.EduAuth.completeLink(hash);
  assert.equal(r.ok, false);
  assert.match(r.message, /15 minutos/);
});

test("pedir un enlace nuevo anula el anterior", async () => {
  const p = loadPlatform();
  await p.W.EduAuth.requestLink(DOCENTE);
  const viejo = p.W.EduAuth.readIncomingLink(p.fake.ultimoCorreo(DOCENTE).link).tokenHash;
  p.avanzar(61 * 1000);
  const p2 = otroDispositivo(p);
  assert.equal((await p2.W.EduAuth.requestLink(DOCENTE)).ok, true);
  assert.notEqual(p.W.EduAuth.readIncomingLink(p.fake.ultimoCorreo(DOCENTE).link).tokenHash, viejo);
  assert.equal((await p.W.EduAuth.completeLink(viejo)).ok, false);
});

test("también se puede entrar con el código de 6 cifras", async () => {
  const p = loadPlatform();
  await p.W.EduAuth.requestLink(ADMIN);
  const malo = await p.W.EduAuth.verifyCode(ADMIN, "000000");
  assert.equal(malo.ok, false);
  const r = await p.W.EduAuth.verifyCode(ADMIN, ` ${p.fake.ultimoCorreo(ADMIN).code} `);
  assert.equal(r.ok, true);
  assert.equal(p.W.EduAuth.isAdmin(), true);
});

test("la sesión sigue abierta al volver a abrir la página, y «Salir» la cierra", async () => {
  const storage = memoryStorage();
  const p = loadPlatform({ localStorage: storage });
  await entrar(p, DOCENTE);
  const p2 = otroDispositivo(p, { localStorage: storage });
  await p2.W.EduAuth.init();
  assert.equal(p2.W.EduAuth.currentUser().email, DOCENTE);
  await p2.W.EduAuth.logout();
  assert.equal(storage.getItem("eduinclusiva_cloud_session_v1"), null);
});

test("una cuenta desactivada o borrada no puede entrar aunque tenga sesión", async () => {
  const p = loadPlatform();
  await entrar(p, DOCENTE);
  p.fake.db.perfiles = p.fake.db.perfiles.filter((x) => x.email !== DOCENTE);
  const r = await p.W.EduAuth.init();
  assert.equal(p.W.EduAuth.currentUser(), null);
  assert.match(r.message, /no está activa/);
});

test("administración da de alta una cuenta y se le envía la invitación", async () => {
  const p = loadPlatform();
  await entrar(p, ADMIN);
  const r = await p.W.EduAuth.createUser({ displayName: "Luis Pérez", email: " Luis.Perez@FundacionSAFA.es ", role: "docente" });
  assert.equal(r.ok, true, r.message);
  assert.ok(p.fake.ultimoCorreo("luis.perez@fundacionsafa.es"), "invitación enviada");
  const users = await p.W.EduAuth.listUsers();
  assert.ok(users.some((u) => u.email === "luis.perez@fundacionsafa.es" && u.role === "docente"));
  const repetida = await p.W.EduAuth.createUser({ displayName: "Otra", email: DOCENTE, role: "docente" });
  assert.equal(repetida.ok, false);
  assert.match(repetida.message, /Ya existe/);
});

test("no se puede borrar la propia cuenta ni dejar sin administración", async () => {
  const p = loadPlatform();
  await entrar(p, ADMIN);
  assert.equal((await p.W.EduAuth.deleteUser(ADMIN)).ok, false);
  const r = await p.W.EduAuth.deleteUser(DOCENTE);
  assert.equal(r.ok, true);
  assert.ok(!p.fake.db.perfiles.some((x) => x.email === DOCENTE));
});

test("el primer acceso de administración guarda la semilla; un docente la lee", async () => {
  const p = loadPlatform();
  await entrar(p, ADMIN);
  const admin = await p.W.EduStorage.loadAll(true);
  assert.equal(admin.seeded, true);
  assert.equal(p.fake.db.recursos.size, admin.catalog.length);
  assert.equal(p.fake.db.categorias.size, admin.categories.length);

  const p2 = otroDispositivo(p);
  await entrar(p2, DOCENTE);
  const docente = await p2.W.EduStorage.loadAll(false);
  assert.equal(docente.catalog.length, admin.catalog.length);
  assert.equal(JSON.stringify(docente.catalog.map((r) => r.id)), JSON.stringify(admin.catalog.map((r) => r.id)), "mismo orden");
});

test("solo se envía lo que ha cambiado", async () => {
  const p = loadPlatform();
  await entrar(p, ADMIN);
  const { catalog } = await p.W.EduStorage.loadAll(true);
  const reloaded = await p.W.EduStorage.loadAll(true); // claves en otro orden, como jsonb
  assert.equal(reloaded.seeded, false);

  const list = reloaded.catalog;
  list[3] = { ...list[3], name: "Nombre cambiado" };
  const borrado = list.splice(5, 1)[0];
  list.unshift({ id: "rec_nuevo", name: "Recurso nuevo", url: "https://nuevo.example.com" });
  const r = await p.W.EduStorage.saveCatalog(list);
  assert.deepEqual({ ...r }, { upserted: 2, deleted: 1 });
  assert.equal(p.fake.db.recursos.get(list[4].id).datos.name, "Nombre cambiado");
  assert.ok(!p.fake.db.recursos.has(borrado.id));

  const again = await p.W.EduStorage.loadAll(true);
  assert.equal(again.catalog[0].id, "rec_nuevo", "lo nuevo sale primero");
  assert.equal(again.catalog.length, catalog.length);
});

test("un docente no puede guardar aunque lo intente desde el navegador", async () => {
  const p = loadPlatform();
  await entrar(p, ADMIN);
  await p.W.EduStorage.loadAll(true);
  const p2 = otroDispositivo(p);
  await entrar(p2, DOCENTE);
  const { catalog } = await p2.W.EduStorage.loadAll(false);
  catalog[0] = { ...catalog[0], name: "Cambiado por un docente" };
  await assert.rejects(p2.W.EduStorage.saveCatalog(catalog), (e) => e.status === 403);
  assert.notEqual(p.fake.db.recursos.get(catalog[0].id).datos.name, "Cambiado por un docente");
});

test("si la sesión ha caducado se renueva sola", async () => {
  const p = loadPlatform();
  await entrar(p, DOCENTE);
  const raw = JSON.parse(p.localStorage.getItem("eduinclusiva_cloud_session_v1"));
  raw.expires_at = Math.floor(Date.now() / 1000) - 10;
  const storage = memoryStorage();
  storage.setItem("eduinclusiva_cloud_session_v1", JSON.stringify(raw));
  const p2 = otroDispositivo(p, { localStorage: storage });
  await p2.W.EduAuth.init();
  assert.equal(p2.W.EduAuth.currentUser().email, DOCENTE);
  assert.ok(p.fake.peticiones.some((x) => x.path === "/auth/v1/token"));
});

test("sin configurar Supabase se avisa en vez de fallar", async () => {
  const p = loadPlatform();
  p.W.EDU_CLOUD = { supabaseUrl: "", supabaseAnonKey: "" };
  const r = await p.W.EduAuth.init();
  assert.equal(r.ok, false);
  assert.match(r.message, /no está conectada/);
});
