/**
 * Prueba de extremo a extremo con un navegador real (Playwright).
 * Ejecutar:  node pruebas/e2e.js  [carpeta-capturas]
 *
 * Recorre los flujos principales: acceso con enlace en el correo y con
 * código, enlace de un solo uso, permisos de docente, alta de recurso
 * (clasificado, rechazado, sección nueva y duplicado), cuentas, edición y
 * borrado. Abre index.html con file:// y responde a las llamadas a Supabase
 * con un Supabase de mentira (supabase-falso.js).
 */
const { chromium } = require("playwright");
const path = require("node:path");
const assert = require("node:assert/strict");
const { crearSupabaseFalso } = require("./supabase-falso");

const INDEX = "file://" + path.join(__dirname, "..", "index.html");
const SUPABASE = "https://falso.supabase.co";
const SHOTS = process.argv[2];
const ADMIN = "admin@fundacionsafa.es";
const DOCENTE = "docente@fundacionsafa.es";

(async () => {
  const fake = crearSupabaseFalso({
    perfiles: [
      { email: ADMIN, nombre: "Administración SAFA", rol: "admin" },
      { email: DOCENTE, nombre: "Docente de prueba", rol: "docente" }
    ]
  });
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  await context.addInitScript(
    ({ url, site }) => (window.EDU_CLOUD = { supabaseUrl: url, supabaseAnonKey: "anon-publica", siteUrl: site }),
    { url: SUPABASE, site: INDEX }
  );
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS"
  };
  await context.route(`${SUPABASE}/**`, (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const r = fake.handle(req.method(), req.url(), req.headers(), req.postData());
    return route.fulfill({ status: r.status, headers: { ...cors, "content-type": "application/json" }, body: r.body });
  });

  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/status of (40[139]|429)/.test(m.text()) && errors.push(m.text()));
  const shot = async (name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
  const pedirEnlace = async (email) => {
    await page.fill("#login-email", email);
    await page.click("#login-form button[type=submit]");
    await page.waitForSelector("#login-step-sent:not([hidden])");
  };
  const esperar = async (cond, msg) => {
    for (let i = 0; i < 50 && !cond(); i++) await page.waitForTimeout(100);
    assert.ok(cond(), msg);
  };

  await page.goto(INDEX);
  await page.waitForSelector("#login-step-email:not([hidden])");
  await shot("01-login");

  // 1. Correo mal escrito → aviso; correo no dado de alta → mismo mensaje y ningún correo
  await page.fill("#login-email", "maria@");
  await page.click("#login-form button[type=submit]");
  assert.match(await page.textContent("#login-error"), /correo completo/);
  await pedirEnlace("nadie@ejemplo.com");
  assert.match(await page.textContent("#login-sent-text"), /Si tu correo está dado de alta/);
  assert.equal(fake.correos.length, 0);
  assert.ok(await page.isDisabled("#btn-resend"), "hay que esperar para reenviar");
  await page.click("#btn-other-email");

  // 2. Docente: pide el enlace, lo abre, pulsa «Entrar» y ve el catálogo
  await pedirEnlace(DOCENTE);
  await shot("01b-revisa-tu-correo");
  const enlace = fake.ultimoCorreo(DOCENTE).link;
  await page.goto(enlace);
  await page.waitForSelector("#login-step-link:not([hidden])");
  assert.equal(fake.peticiones.filter((x) => x.path === "/auth/v1/verify").length, 0, "abrir el enlace no lo gasta");
  await shot("01c-pulsa-entrar");
  await page.click("#btn-use-link");
  await page.waitForSelector("#view-catalog:not([hidden])");
  assert.ok(!page.url().includes("token_hash"), "el enlace se quita de la dirección");
  const total = await page.evaluate(() => window.__eduApp.getCatalog().length);
  assert.ok(total > 300, "catálogo cargado");
  assert.ok(await page.isHidden('.nav-link[data-route="admin"]'), "docente no ve Administrar");
  assert.equal(await page.locator('[data-action="edit"]').count(), 0, "docente no ve Editar");
  await shot("02-catalogo-docente");

  // 3. Búsqueda y filtros (AND)
  await page.fill("#search-input", "sumas");
  await page.click("#search-form button[type=submit]");
  assert.match(await page.textContent("#results-count"), /Hemos encontrado \d+/);
  await page.click("#btn-reset-filters");
  await page.selectOption("#filter-area", "Matemáticas");
  await page.selectOption("#filter-grade", "2º Primaria");
  assert.ok((await page.locator(".resource-card").count()) > 0, "hay recursos de Matemáticas en 2º");
  await shot("03-filtros");
  await page.click("#btn-reset-filters");

  // 4. Docente intenta entrar en #admin → vuelve al catálogo
  await page.goto(INDEX + "#admin");
  await page.waitForSelector("#view-catalog:not([hidden])");
  assert.ok(await page.isHidden("#view-admin"));

  // 5. El mismo enlace no sirve dos veces
  await page.click("#btn-logout");
  await page.waitForSelector("#login-step-email:not([hidden])");
  await page.goto(enlace);
  await page.click("#btn-use-link");
  await page.waitForSelector("#link-error:not([hidden])");
  assert.match(await page.textContent("#link-error"), /ya se ha usado o ha caducado/);
  await page.click("#btn-link-back");

  // 6. Administración entra con el código de 6 cifras y vuelve a #admin
  await page.goto(INDEX + "#admin");
  await page.waitForSelector("#login-step-email:not([hidden])");
  await pedirEnlace(ADMIN);
  assert.match(fake.ultimoCorreo(ADMIN).link, /next=admin/, "el enlace vuelve a la página pedida");
  await page.fill("#login-code", "000000");
  await page.click("#code-form button[type=submit]");
  await page.waitForSelector("#code-error:not([hidden])");
  assert.match(await page.textContent("#code-error"), /no es correcto/);
  await page.fill("#login-code", fake.ultimoCorreo(ADMIN).code);
  await page.click("#code-form button[type=submit]");
  await page.waitForSelector("#panel-add:not([hidden])");
  await esperar(() => fake.db.recursos.size > 300, "la semilla se guarda en Supabase");

  // 6. Recurso educativo que encaja → clasificado y publicado
  await page.fill("#res-name", "Sumas Divertidas");
  await page.fill("#res-url", "https://sumas-divertidas.example.com");
  await page.fill("#res-desc", "Juego para practicar sumas y restas con números hasta el 100 en 2º de primaria.");
  await page.click("#resource-form button[type=submit]");
  await page.waitForSelector(".analysis-success");
  assert.match(await page.textContent("#analysis-panel"), /Matemáticas/);
  await shot("04-clasificado");
  await page.click('[data-analysis="publish"]');
  await page.waitForSelector("#toast:not([hidden])");
  assert.ok(await page.evaluate(() => window.__eduApp.getCatalog().some((r) => r.name === "Sumas Divertidas" && r.subcategory === "Matemáticas")));
  await esperar(() => [...fake.db.recursos.values()].some((r) => r.datos.name === "Sumas Divertidas"), "recurso guardado en Supabase");

  // 7. Recurso sin utilidad educativa → rechazado con motivo
  await page.fill("#res-name", "Zapatillas Baratas");
  await page.fill("#res-url", "https://www.zapatillas-baratas.es");
  await page.fill("#res-desc", "Tienda online con ofertas y descuentos en zapatillas. Envío gratis.");
  await page.click("#resource-form button[type=submit]");
  await page.waitForSelector(".analysis-danger");
  assert.match(await page.textContent("#analysis-panel"), /No tiene utilidad educativa/);
  await shot("05-rechazado");
  await page.click('[data-analysis="discard"]');

  // 8. Recurso educativo sin sección → propuesta de sección nueva
  await page.fill("#res-name", "Flauta Fácil");
  await page.fill("#res-url", "https://flauta-facil.example.com");
  await page.fill("#res-desc", "Aprende a tocar la flauta en el colegio con partituras sencillas para el alumnado.");
  await page.click("#resource-form button[type=submit]");
  await page.waitForSelector(".analysis-info");
  assert.equal(await page.inputValue("#prop-name"), "Música y expresión artística");
  await shot("06-nueva-seccion");
  await page.click('[data-analysis="create-and-publish"]');
  await page.waitForSelector("#toast:not([hidden])");
  assert.ok(await page.evaluate(() => window.__eduApp.getCategories()[0].subcategories.some((s) => s.name === "Música y expresión artística")));

  // 9. Duplicado → tres opciones
  await page.fill("#res-name", "ScratchJr");
  await page.fill("#res-url", "https://www.scratchjr.org/");
  await page.fill("#res-desc", "Programación con bloques para infantil y primaria.");
  await page.click("#resource-form button[type=submit]");
  await page.waitForSelector(".analysis-warning");
  assert.equal(await page.locator('[data-analysis="variant"], [data-analysis="force"], [data-analysis="discard"]').count(), 3);
  await page.click('[data-analysis="discard"]');

  // 10. Formulario vacío → errores en los campos
  await page.click("#resource-form button[type=submit]");
  assert.equal(await page.getAttribute("#res-name", "aria-invalid"), "true");

  // 11. Pestañas de categorías, cuentas y copias se pintan
  await page.click("#tab-categories");
  assert.ok((await page.locator(".sub-admin").count()) > 10);
  await shot("07-categorias");
  await page.click("#tab-users");
  await page.waitForSelector("#users-body tr");
  assert.equal(await page.locator("#users-body tr").count(), 2);
  await page.fill("#usr-name", "Luis Pérez");
  await page.fill("#usr-email", "luis.perez@fundacionsafa.es");
  await page.click("#user-form button[type=submit]");
  await page.waitForSelector("#user-form-msg.alert-success");
  assert.ok(fake.ultimoCorreo("luis.perez@fundacionsafa.es"), "invitación enviada");
  await page.waitForFunction(() => document.querySelectorAll("#users-body tr").length === 3);
  await shot("09-cuentas");

  // 11b. Al volver a abrir la página la sesión sigue abierta y los datos vienen de Supabase
  await page.reload();
  await page.waitForSelector("#view-admin:not([hidden])");
  assert.ok(await page.evaluate(() => window.__eduApp.getCatalog().some((r) => r.name === "Sumas Divertidas")));

  // 12. Editar y borrar desde el catálogo
  await page.click('.nav-link[data-route="catalogo"]');
  await page.fill("#search-input", "Sumas Divertidas");
  await page.click("#search-form button[type=submit]");
  await page.click('.resource-card [data-action="delete"]');
  await page.click("#dialog-confirm");
  assert.ok(!(await page.evaluate(() => window.__eduApp.getCatalog().some((r) => r.name === "Sumas Divertidas"))));
  await esperar(() => ![...fake.db.recursos.values()].some((r) => r.datos.name === "Sumas Divertidas"), "borrado en Supabase");

  // 13. Tableta (768 px) y alto contraste
  await page.click("#btn-reset-filters");
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.click("header .js-toggle-contrast");
  await shot("08-tableta-contraste");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, "sin desplazamiento horizontal en tableta");

  assert.deepEqual(errors, [], "sin errores de JavaScript");
  await browser.close();
  console.log("✅ Prueba de extremo a extremo superada");
})().catch((e) => {
  console.error("❌", e);
  process.exit(1);
});
