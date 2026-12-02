/**
 * ============================================================================
 *  storage.js — Datos en Supabase, preferencias e importación/exportación
 * ============================================================================
 *  Recursos y categorías viven en Supabase (tablas «recursos» y
 *  «categorias»), así todo el profesorado ve lo mismo. Si las tablas están
 *  vacías, se usa la «semilla» (data.js + data-catalogo.js) y, si quien
 *  entra es administración, se guarda en Supabase.
 *
 *  Para no reescribir todo en cada cambio, se recuerda lo último guardado
 *  y solo se envían las filas nuevas o cambiadas, y se borran las quitadas.
 *  Los guardados van en cola, uno detrás de otro.
 *
 *  En el navegador solo quedan las preferencias:
 *    localStorage: eduinclusiva_prefs_v1 → alto contraste y letra grande
 *  (la sesión la guarda cloud.js).
 * ============================================================================
 */
window.EduStorage = {
  PREFS_KEY: "eduinclusiva_prefs_v1",
  /** Filas por petición al guardar o borrar. */
  BATCH_SIZE: 100,

  /* ------------------------------------------------------------------ */
  /* Utilidades internas                                                  */
  /* ------------------------------------------------------------------ */
  _read(key, store) {
    try {
      const raw = (store || localStorage).getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      console.warn("No se pudo leer del almacenamiento local:", key, e);
      return null;
    }
  },

  _write(key, value, store) {
    try {
      (store || localStorage).setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      console.error("No se pudo escribir en el almacenamiento local.", e);
      return false;
    }
  },

  /** Copia profunda sencilla (los datos son JSON puro). */
  _clone(value) {
    return JSON.parse(JSON.stringify(value));
  },

  /* ------------------------------------------------------------------ */
  /* Catálogo                                                             */
  /* ------------------------------------------------------------------ */
  /**
   * Construye el catálogo inicial: recursos del documento + recursos del
   * Excel. Si un recurso del Excel ya está entre los del documento (misma
   * URL canónica, o mismo sitio y nombre parecido), se descarta el del Excel.
   * @returns {Array}
   */
  buildInitialCatalog() {
    const U = window.EduUtils;
    const spec = this._clone(window.SPEC_RESOURCES || []);
    const excel = this._clone(window.EXCEL_RESOURCES || []);
    const result = spec.slice();
    for (const item of excel) {
      const repeated = spec.some(
        (s) =>
          U.normalizeUrl(s.url) === U.normalizeUrl(item.url) ||
          (U.getDomain(s.url) === U.getDomain(item.url) && U.stringSimilarityRatio(s.name, item.name) >= 0.7)
      );
      if (!repeated) result.push(item);
    }
    const now = new Date().toISOString();
    return result.map((r) => ({ createdAt: now, createdBy: "semilla", linkType: "Página web", ...r }));
  },

  /**
   * Texto JSON con las claves ordenadas. Supabase (jsonb) devuelve las
   * claves en otro orden; así se compara bien lo guardado con lo actual.
   */
  _canon(value) {
    if (Array.isArray(value)) return `[${value.map((v) => this._canon(v)).join(",")}]`;
    if (value && typeof value === "object") {
      return `{${Object.keys(value)
        .filter((k) => value[k] !== undefined)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${this._canon(value[k])}`)
        .join(",")}}`;
    }
    return JSON.stringify(value);
  },

  /** Lo último guardado en Supabase: id → { canon, orden }. */
  _synced: { recursos: new Map(), categorias: new Map() },
  _queue: Promise.resolve(),
  _pending: 0,

  /** ¿Quedan cambios por guardar? (para avisar antes de cerrar). */
  hasPendingSaves() {
    return this._pending > 0;
  },

  /**
   * Carga recursos y categorías de Supabase.
   * @param {boolean} canWrite - true si es administración (guarda la semilla).
   * @returns {Promise<{catalog:Array, categories:Array, seeded:boolean}>}
   */
  async loadAll(canWrite) {
    const C = window.EduCloud;
    const [catRows, resRows] = await Promise.all([
      C.selectAll("categorias", "select=id,datos,orden&order=orden.asc,id.asc"),
      C.selectAll("recursos", "select=id,datos,orden&order=orden.asc,id.asc")
    ]);
    const remember = (rows) => new Map(rows.map((r) => [r.id, { canon: this._canon(r.datos), orden: r.orden }]));
    this._synced = { recursos: remember(resRows), categorias: remember(catRows) };

    let categories = catRows.map((r) => r.datos);
    let catalog = resRows.map((r) => r.datos);
    let seeded = false;
    if (!categories.length) {
      categories = this._clone(window.INITIAL_CATEGORIES);
      if (canWrite) {
        await this.saveCategories(categories);
        seeded = true;
      }
    }
    if (!catalog.length) {
      catalog = this.buildInitialCatalog();
      if (canWrite) {
        await this.saveCatalog(catalog);
        seeded = true;
      }
    }
    return { catalog, categories, seeded };
  },

  /**
   * Guarda en Supabase solo lo que ha cambiado desde el último guardado.
   * @param {string} table - «recursos» o «categorias».
   * @param {Array} items - Lista completa actual.
   * @param {Function} ordenFor - (índice, anterior) → posición a guardar.
   * @returns {Promise<{upserted:number, deleted:number}>}
   */
  _sync(table, items, ordenFor) {
    // Se copia ya: la lista puede cambiar mientras espera en la cola
    const snapshot = items.map((item, i) => ({ id: item.id, datos: this._clone(item), canon: this._canon(item), i }));
    this._pending++;
    const run = async () => {
      const synced = this._synced[table];
      const seen = new Set();
      const upserts = [];
      for (const row of snapshot) {
        seen.add(row.id);
        const prev = synced.get(row.id);
        const orden = ordenFor(row.i, prev);
        if (!prev || prev.canon !== row.canon || prev.orden !== orden) upserts.push({ id: row.id, datos: row.datos, orden, canon: row.canon });
      }
      const removed = [...synced.keys()].filter((id) => !seen.has(id));
      const C = window.EduCloud;
      for (let k = 0; k < upserts.length; k += this.BATCH_SIZE) {
        const chunk = upserts.slice(k, k + this.BATCH_SIZE);
        await C.rest(table, {
          method: "POST",
          body: chunk.map(({ id, datos, orden }) => ({ id, datos, orden })),
          prefer: "resolution=merge-duplicates,return=minimal"
        });
        chunk.forEach((r) => synced.set(r.id, { canon: r.canon, orden: r.orden }));
      }
      for (let k = 0; k < removed.length; k += this.BATCH_SIZE) {
        const chunk = removed.slice(k, k + this.BATCH_SIZE);
        const list = chunk.map((id) => `"${String(id).replace(/["\\]/g, "")}"`).join(",");
        await C.rest(`${table}?id=in.(${encodeURIComponent(list)})`, { method: "DELETE", prefer: "return=minimal" });
        chunk.forEach((id) => synced.delete(id));
      }
      return { upserted: upserts.length, deleted: removed.length };
    };
    const result = this._queue.then(run, run);
    this._queue = result.catch(() => {});
    return result.finally(() => this._pending--);
  },

  /**
   * Guarda el catálogo. Los recursos nuevos van delante de los demás
   * (posición negativa con la hora), como en la lista de administración.
   * @returns {Promise}
   */
  saveCatalog(catalog) {
    const first = this._synced.recursos.size === 0;
    const base = first ? 0 : -Date.now() * 1000;
    return this._sync("recursos", catalog, (i, prev) => (prev ? prev.orden : base + i));
  },

  /** Guarda las categorías en su orden. @returns {Promise} */
  saveCategories(categories) {
    return this._sync("categorias", categories, (i) => i);
  },

  /**
   * Vuelve a la semilla original: borra lo añadido y restaura lo cambiado.
   * Las cuentas no se tocan.
   * @returns {Promise<{catalog:Array, categories:Array}>}
   */
  async resetToSeed() {
    const categories = this._clone(window.INITIAL_CATEGORIES);
    const catalog = this.buildInitialCatalog();
    await this.saveCategories(categories);
    await this.saveCatalog(catalog);
    return { catalog, categories };
  },

  /* ------------------------------------------------------------------ */
  /* Preferencias (solo en este navegador)                               */
  /* ------------------------------------------------------------------ */
  loadPrefs() {
    return this._read(this.PREFS_KEY) || { highContrast: false, largeText: false };
  },

  savePrefs(prefs) {
    return this._write(this.PREFS_KEY, prefs);
  },

  /* ------------------------------------------------------------------ */
  /* Exportar e importar                                                  */
  /* ------------------------------------------------------------------ */
  /** Descarga un texto como archivo. */
  downloadText(text, fileName, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  _today() {
    return new Date().toISOString().split("T")[0];
  },

  /**
   * Descarga un JSON legible con el catálogo y las categorías (copia de
   * seguridad completa para administradores).
   */
  exportToJSON(catalog, categories) {
    const payload = { version: 1, exportedAt: new Date().toISOString(), categories, resources: catalog };
    this.downloadText(JSON.stringify(payload, null, 2), `recursos_safa_${this._today()}.json`, "application/json;charset=utf-8");
  },

  /**
   * Descarga una lista CSV (se abre con Excel) de los recursos indicados.
   * La usan los docentes para llevarse la lista filtrada.
   */
  exportToCSV(resources) {
    const cols = ["Nombre", "Enlace", "Descripción", "Categoría", "Subcategoría", "Materia", "Curso", "Coste"];
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = resources.map((r) =>
      [
        r.name,
        r.file ? `(archivo: ${r.file.name})` : r.url,
        r.description,
        r.category,
        r.subcategory,
        (r.areas || []).join("; "),
        (r.grades || []).join("; "),
        r.cost
      ]
        .map(esc)
        .join(";")
    );
    // ﻿ hace que Excel reconozca las tildes (UTF-8)
    this.downloadText("﻿" + [cols.map(esc).join(";"), ...rows].join("\r\n"), `lista_recursos_${this._today()}.csv`, "text/csv;charset=utf-8");
  },

  /**
   * Lee un archivo JSON o CSV.
   * @param {File} file
   * @returns {Promise<{resources:Array, categories:Array|null}>}
   */
  importFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const raw = e.target.result;
          const lower = file.name.toLowerCase();
          if (lower.endsWith(".json")) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) return resolve({ resources: parsed, categories: null });
            if (parsed && Array.isArray(parsed.resources)) {
              return resolve({ resources: parsed.resources, categories: Array.isArray(parsed.categories) ? parsed.categories : null });
            }
            throw new Error("El archivo JSON no tiene una lista de recursos.");
          } else if (lower.endsWith(".csv")) {
            resolve({ resources: this.parseCSV(raw), categories: null });
          } else {
            throw new Error("Este tipo de archivo no vale. Elige un archivo .json o .csv.");
          }
        } catch (err) {
          reject(err);
        }
      };
      reader.onerror = () => reject(new Error("No se pudo leer el archivo."));
      reader.readAsText(file, "UTF-8");
    });
  },

  /**
   * Divide una línea CSV respetando las comillas. Acepta coma o punto y coma.
   */
  _splitCSVLine(line, sep) {
    const out = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === sep) {
        out.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  },

  /**
   * Convierte texto CSV en recursos. Columnas (en este orden, como en el
   * documento): nombre, url, descripción, etapas, áreas, DOK, metodología,
   * accesibilidad, coste. Dentro de una celda, los valores van separados
   * por «;» si el separador de columnas es «,», o por «|» si es «;».
   * @param {string} text
   * @returns {Array}
   */
  parseCSV(text) {
    const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) return [];
    const sep = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ";" : ",";
    const inner = sep === ";" ? "|" : ";";
    const list = (v) => (v ? v.split(inner).map((s) => s.trim()).filter(Boolean) : []);

    const resources = [];
    for (let i = 1; i < lines.length; i++) {
      const c = this._splitCSVLine(lines[i], sep);
      if (c.length < 3) continue;
      resources.push({
        id: window.EduUtils.uid("imp"),
        name: c[0] || "Recurso sin título",
        url: c[1] || "",
        description: c[2] || "",
        stages: list(c[3]),
        areas: list(c[4]),
        dokLevel: parseInt(c[5], 10) || 0,
        methodology: c[6] || "",
        accessibilityFeatures: list(c[7]),
        cost: c[8] || "Por confirmar",
        language: "Español",
        license: "Por clasificar"
      });
    }
    return resources;
  }
};
