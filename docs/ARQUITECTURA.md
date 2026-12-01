# Arquitectura y modelo de datos

Este documento describe cómo está construida la plataforma **Recursos SAFA** y por qué.
Sigue el documento de especificaciones *«Plataforma de Recursos Educativos DUA»* y añade lo que pide la tarea: inicio de sesión, roles, categorías y subcategorías, clasificación automática, propuesta de categorías nuevas y descarte de recursos sin utilidad educativa.

Desde la versión con **acceso por enlace en el correo**, cuentas, recursos y categorías se guardan en **Supabase** (base de datos y acceso). La web sigue siendo estática y sin librerías: habla con Supabase usando solo `fetch`.

## 1. Tecnologías

| Decisión | Valor | Origen |
|---|---|---|
| Lenguajes | HTML5 semántico, CSS3, JavaScript ES6+ (Vanilla) | Especificación |
| Dependencias | Ninguna librería ni compilación. Servicio externo: **Supabase** (plan gratuito) | Especificación + acceso por enlace |
| Arranque | Abrir la dirección publicada (GitHub Pages). El enlace del correo no funciona con `file://` | Acceso por enlace |
| Datos | **Supabase** (tablas `perfiles`, `recursos`, `categorias`) + semilla en `js/data*.js` | Acceso por enlace |
| Acceso | Enlace o código de 6 cifras por correo (Supabase Auth + SMTP de Brevo), sin contraseñas | Acceso por enlace |
| Importar / exportar | JSON y CSV | Especificación |
| Accesibilidad | WCAG 2.1 AA: teclado, `aria-live`, foco visible, alto contraste | Especificación |
| Duplicados | URL canónica → Levenshtein (≥ 0,85) → Levenshtein (≥ 0,70) + Dice (≥ 0,65) | Especificación |

## 2. Estructura de archivos

```
index.html                 Punto de entrada: inicio de sesión, catálogo, administración y ayuda
css/styles.css             Tokens de color, diseño adaptable, alto contraste y letra grande
js/data-catalogo.js        363 recursos generados desde el Excel (no editar a mano)
js/data.js                 Listas fijas, categorías y criterios, reglas de validación, 12 recursos del documento
js/utils.js                Normalización, Levenshtein, Sørensen-Dice, detección de duplicados, SHA-256, escape de HTML
js/config.js               Dirección y clave pública (anon) del proyecto de Supabase
js/cloud.js                Cliente mínimo de Supabase con fetch: enviar y comprobar el enlace, renovar la sesión, leer y guardar
js/storage.js              Guardado en Supabase (solo lo que cambia), preferencias, copia de seguridad JSON, lista CSV, importación
js/auth.js                 Acceso con enlace en el correo, roles y permisos, gestión de cuentas
js/classifier.js           Validación de utilidad educativa, clasificación automática, propuesta de categoría
js/app.js                  Interfaz: vistas, filtros, fichas, formularios, panel de administración
herramientas/generar_catalogo.py   Convierte el Excel en js/data-catalogo.js
pruebas/clasificador.test.js       Pruebas de la lógica (node --test)
pruebas/acceso.test.js             Pruebas del acceso y del guardado (node --test)
pruebas/supabase-falso.js          Supabase de mentira en memoria para las pruebas
pruebas/e2e.js                     Prueba con navegador real (Playwright)
supabase/001_acceso_y_recursos.sql Tablas, reglas RLS, protección del último admin y gancho de altas
supabase/002_primera_cuenta_admin.sql  Primera cuenta de administración
supabase/plantilla-correo-acceso.html  Correo con el enlace y el código
docs/                      Esta documentación y las guías de uso
```

Los archivos `auth.js`, `classifier.js` y `data-catalogo.js` no aparecen en el documento de especificaciones. Se añaden para cubrir los requisitos nuevos de la tarea sin mezclar responsabilidades en `app.js`.

## 3. Capas y flujo

```mermaid
flowchart LR
  subgraph Navegador
    UI[index.html + app.js<br/>vistas y formularios]
    AUTH[auth.js<br/>roles y permisos]
    CLS[classifier.js<br/>validar · clasificar · proponer]
    UT[utils.js<br/>texto · similitud · duplicados]
    ST[storage.js<br/>guardado · JSON · CSV]
    CLOUD[cloud.js<br/>fetch a Supabase]
    DATA[(data.js + data-catalogo.js<br/>semilla y criterios)]
  end
  subgraph Supabase
    SAUTH[Auth<br/>enlace y código]
    DB[(Postgres + RLS<br/>perfiles · recursos · categorias)]
  end
  BREVO[Brevo SMTP]
  UI --> AUTH
  UI --> CLS
  CLS --> UT
  UI --> ST
  ST --> DATA
  CLS --> DATA
  AUTH --> CLOUD
  ST --> CLOUD
  CLOUD --> SAUTH
  CLOUD --> DB
  SAUTH --> BREVO
  SAUTH -. gancho de altas .-> DB
```

Orden de carga de los scripts (en `index.html`): datos → utilidades → configuración → cliente de Supabase → almacenamiento → permisos → clasificador → interfaz.

### 3.1 Acceso con enlace en el correo

```mermaid
sequenceDiagram
  actor D as Docente
  participant W as Web (auth.js)
  participant A as Supabase Auth
  participant H as Gancho de altas
  participant B as Brevo
  D->>W: Escribe su correo
  W->>A: POST /auth/v1/otp (redirect_to = web?acceso=1&next=…)
  A->>H: ¿Está dado de alta? (solo la primera vez)
  H-->>A: Sí / No (403, no se envía nada)
  A->>B: Correo con enlace (token_hash) y código de 6 cifras
  W-->>D: «Si tu correo está dado de alta, te hemos enviado un enlace»
  D->>W: Abre el enlace → pantalla «Entrar»
  D->>W: Pulsa «Entrar» (o escribe el código)
  W->>A: POST /auth/v1/verify (un solo uso, 15 min)
  A-->>W: Sesión (token de acceso + token de renovación)
  W->>W: Lee su perfil (rol) y quita el enlace de la dirección
```

- **Caducidad:** 15 minutos (*Email OTP Expiration* = 900 s). **Un solo uso:** Supabase anula el enlace al usarlo y al pedir otro.
- **Filtros de correo:** abrir el enlace no lo gasta; solo pulsar **Entrar**. Así no lo consumen los antivirus de correo que abren los enlaces.
- **Destino:** el enlace siempre vuelve a `siteUrl` (y Supabase solo acepta las direcciones de *Redirect URLs*). La página de destino solo puede ser `catalogo`, `admin` o `ayuda`.
- **Sesión:** se guarda en `localStorage` y se renueva sola; dura hasta pulsar **Salir**. Si la cuenta se borra o desactiva, la sesión deja de servir en la siguiente carga y Supabase ya no devuelve datos.

## 4. Modelo de datos

### 4.1 Recurso

Se usa el esquema del documento de especificaciones y se le añaden los campos de la tarea (en **negrita**).

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `id` | texto | sí | Identificador único (`rec_…`, `xls_…`, `imp_…`) |
| `name` | texto | sí | Título del recurso |
| `url` | texto | sí, salvo que haya archivo | Enlace http/https |
| **`file`** | objeto | no | Archivo subido: `{ name, type, size, dataUrl }` (máx. 1,5 MB) |
| `description` | texto | sí (≥ 15 caracteres) | Descripción breve en lenguaje sencillo |
| **`category`** | texto | sí (automático) | Nombre de la categoría |
| **`subcategory`** | texto | sí (automático) | Nombre de la subcategoría («sección» en la interfaz) |
| `areas` | lista | no (se propone) | Materias |
| `stages` | lista | calculado | Infantil / Primaria, a partir de `grades` |
| `grades` | lista | no (se propone) | Cursos sugeridos; incluye «Para el docente» |
| `dokLevel` | 1–4 | no (se propone) | Profundidad de conocimiento de Webb |
| `methodology`, `activityType`, `competencies` | texto / lista | no | Datos pedagógicos |
| `sdtElements`, `udlPrinciples` | lista | no | Autodeterminación y principios DUA |
| `accessibilityFeatures`, `supportNeeds` | lista | no | Accesibilidad y atención a la diversidad |
| `language`, `cost`, `license` | texto | no | Idioma, precio y licencia |
| **`interest`** | Alta / Media | calculado | Interés para el proyecto docente (como en el Excel) |
| **`linkType`** | texto | calculado | Página web, Documento PDF, Vídeo, Repositorio, Archivo subido |
| **`createdAt`, `createdBy`, `updatedAt`, `updatedBy`** | texto | automático | Trazabilidad |

### 4.2 Categoría y subcategoría

```json
{
  "id": "cat_edu",
  "name": "Educación y recursos docentes",
  "icon": "🍎",
  "description": "Recursos pensados para el aula y para el trabajo del docente.",
  "subcategories": [
    {
      "id": "sub_mates",
      "name": "Matemáticas",
      "icon": "➗",
      "keywords": ["matematicas", "numeros", "sumas", "fracciones", "geometria"],
      "defaults": { "areas": ["Matemáticas"], "grades": ["1º Primaria", "…"], "dokLevel": 2 }
    }
  ]
}
```

- `keywords` son los **criterios de categorización** de la sección. El administrador puede verlos y editarlos.
- `defaults` son la materia, el curso y el DOK que se proponen cuando el formulario los deja vacíos.
- Los recursos guardan el **nombre** de su categoría y subcategoría (como en el Excel). Al renombrar una sección, se actualizan sus recursos.

Las categorías iniciales son las del Excel con interés alto o medio para el proyecto docente: *Educación y recursos docentes* (11 secciones), *Inteligencia artificial – Herramientas* (6) y *Formación y cursos* (2).

### 4.3 Cuenta (tabla `perfiles`)

| Campo | Descripción |
|---|---|
| `email` | Correo en minúsculas. Es la clave: con él se entra |
| `nombre` | Nombre que se muestra |
| `rol` | `admin` o `docente` |
| `activo` | Si es `false`, no puede entrar ni leer datos |
| `creado_en`, `creado_por` | Fecha de alta y quién la hizo |

No hay contraseñas. Las cuentas de acceso de Supabase (`auth.users`) se crean solas la primera vez que la persona entra, y solo si su correo está en `perfiles`.

### 4.4 Almacenamiento

| Dónde | Contenido |
|---|---|
| Supabase `recursos` (`id`, `datos` jsonb, `orden`) | Un recurso por fila, con el esquema de 4.1. `orden`: los nuevos delante |
| Supabase `categorias` (`id`, `datos` jsonb, `orden`) | Una categoría por fila, con sus secciones y criterios |
| Supabase `perfiles` | Cuentas (4.3) |
| `localStorage.eduinclusiva_cloud_session_v1` | Sesión de Supabase de ese dispositivo |
| `localStorage.eduinclusiva_prefs_v1` | Alto contraste y letra grande |

Si `recursos` y `categorias` están vacías, se usa la semilla y la primera persona de administración que entra la guarda. Al guardar, `storage.js` compara con lo último guardado y solo envía las filas nuevas o cambiadas, y borra las quitadas (en lotes de 100, uno detrás de otro). Si Supabase rechaza un cambio, la interfaz avisa y vuelve a cargar lo guardado.

Los archivos subidos (máx. 1,5 MB) siguen dentro del recurso (`file.dataUrl`). Si se suben muchos, conviene pasarlos a Supabase Storage.

## 5. Permisos

| Acción | Docente | Administración |
|---|:-:|:-:|
| Ver, buscar y filtrar el catálogo | ✅ | ✅ |
| Abrir enlaces y descargar archivos / lista CSV | ✅ | ✅ |
| Entrar con su correo (enlace o código) | ✅ | ✅ |
| Añadir, modificar y borrar recursos | ❌ | ✅ |
| Crear, renombrar y borrar categorías y secciones | ❌ | ✅ |
| Dar de alta y borrar cuentas, enviar el enlace de acceso | ❌ | ✅ |
| Importar, exportar y restaurar | ❌ | ✅ |

Los permisos se comprueban en tres sitios: la interfaz oculta los botones, **cada función que cambia datos llama a `EduAuth.require()`** antes de actuar y, lo que de verdad protege los datos, **las reglas RLS de Supabase** (`supabase/001_acceso_y_recursos.sql`):

| Tabla | Leer | Crear, cambiar, borrar |
|---|---|---|
| `perfiles` | La propia fila; administración, todas | Solo administración. Nunca la última cuenta de administración activa |
| `recursos`, `categorias` | Cuentas activas | Solo administración |

Sin sesión (`anon`) no se puede leer ninguna tabla.

## 6. Proceso al insertar un recurso

```mermaid
flowchart TD
  F[Formulario] --> R{1. ¿Faltan datos?}
  R -- sí --> E[Marcar campos con error]
  R -- no --> V{2. ¿Utilidad educativa?}
  V -- no --> X[⛔ Aviso con motivo y qué hacer<br/>NO se publica]
  V -- sí --> D{3. ¿Duplicado?}
  D -- sí --> DD[⚠️ Descartar · Variante · Guardar igualmente]
  DD -- variante o guardar --> K
  D -- no --> K{4. ¿Encaja en una sección?<br/>puntos ≥ 2}
  K -- sí --> OK[✅ Sección propuesta<br/>el admin puede cambiarla → Publicar]
  K -- no --> N[💡 Propuesta de sección nueva<br/>nombre + criterios editables]
  N -- confirmar --> NC[Crear sección y publicar]
  N -- o elegir otra --> OK
```

### 6.1 Criterios de validación de utilidad educativa (`EDU_RULES` en `data.js`)

Basados en la hoja «Resumen» del Excel, que eliminó los enlaces de riesgo, los que tenían datos personales y los temporales, y en las categorías del Excel sin interés para el proyecto docente.

| Regla | Se rechaza si… | Mensaje (resumen) |
|---|---|---|
| Riesgo | Aparecen palabras de piratería, apuestas, contenido adulto, activadores… | «Este recurso no se puede publicar» |
| Enlace temporal | La URL es de inicio de sesión, pago, carrito, confirmación o búsqueda | «Este enlace es temporal» |
| Datos personales | La URL es de correo, sesión, token, documento en edición, red local… | «Este enlace tiene datos personales» |
| Sin señal educativa | La puntuación educativa es < 1 | «No tiene utilidad educativa» |
| Domina lo no educativo | Hay ≥ 2 palabras de compras, viajes, banca, negocio, ocio, trámites o programación profesional y superan a las educativas | «Parece una página de compras y ofertas…» |

Puntuación educativa: palabra educativa = 1 punto (aula, alumnado, primaria, aprender…); palabra de herramienta de creación = 0,5 (vídeo, imagen, IA…, como el interés «Medio» del Excel); palabra de una sección educativa = 0,5. Se aceptan los plurales sencillos.

### 6.2 Criterios de clasificación

Para cada subcategoría se suman puntos:

| Señal | Puntos |
|---|---|
| Palabra clave de la sección en el **nombre** | 2 |
| Palabra clave en la descripción, la URL, la metodología o el tipo de actividad | 1 |
| El mismo sitio web ya tiene recursos en esa sección | 3 |
| La materia elegida es la propia de la sección | 1 |

Gana la sección con más puntos si llega a **2** (`MIN_CATEGORY_SCORE`). La «seguridad» que se muestra es `puntos de la ganadora / (ganadora + segunda)`.
Con el catálogo inicial, el clasificador coincide con la clasificación manual del Excel en el 87 % de los recursos.

### 6.3 Propuesta de categoría nueva

1. Si el texto coincide con un tema educativo que aún no tiene sección (`PROPOSAL_TOPICS`: música, plástica, educación física, emociones, lengua, inclusión, religión, familias, evaluación, organización del aula, medio ambiente), se propone ese nombre y sus palabras clave.
2. Si no, se toman las palabras más repetidas del nombre (que vale doble) y de la descripción, sin palabras vacías, y se forma un nombre («Ajedrez y estrategia») con esas palabras como criterios.
3. El administrador revisa nombre, categoría madre y criterios, y confirma. Hasta que no confirma, no se crea nada.

## 7. Seguridad

- **Inyección de código:** todo texto de usuarios o archivos se escapa con `escapeHtml()`; todos los enlaces pasan por `safeHref()` (solo `http`, `https` o archivos `data:` subidos).
- **Sin contraseñas:** se entra con un enlace o un código de 6 cifras que llega al correo, de un solo uso y que caduca a los 15 minutos. Supabase limita los envíos (60 s entre enlaces para el mismo correo y un máximo por hora).
- **Solo correos dados de alta:** el gancho *Before User Created* (`hook_solo_correos_dados_de_alta`) impide crear una cuenta de acceso con un correo que no esté en `perfiles`; a esos correos no se les envía nada. La pantalla responde lo mismo en los dos casos. Aviso: quien llame directamente a la API de Supabase sí puede distinguir un correo dado de alta de uno que no (respuesta 200 o 403).
- **Permisos en el servidor:** reglas RLS en Supabase (ver 5). La clave `anon` de `js/config.js` es pública por diseño; la clave `service_role` y la clave SMTP de Brevo nunca van en la web.
- **Enlace fuera de la dirección:** al entrar, el `token_hash` se quita de la barra de direcciones y del historial.
- **Enlaces externos:** `target="_blank"` con `rel="noopener noreferrer"` y aviso para lectores de pantalla.
- **Antes (versión sin servidor):** las cuentas y los permisos se comprobaban solo en el navegador. Con Supabase, ese límite desaparece: quien manipule el navegador solo puede ver lo que su cuenta ya podía ver.

## 8. Decisiones tomadas donde la especificación no era clara

| Tema | Decisión (la opción más sencilla) |
|---|---|
| Algoritmo de categorización | Puntuación por palabras clave, explicable y editable |
| Inicio de sesión | Enlace en el correo con Supabase Auth; correos enviados con Brevo. Sin contraseñas |
| Cliente de Supabase | `fetch` directo a `/auth/v1` y `/rest/v1` en vez de la librería `supabase-js`, para seguir sin dependencias |
| Enlace que gastan los filtros de correo | El enlace lleva a una pantalla con botón «Entrar»; también hay código de 6 cifras |
| Registro de docentes | Lo hace la administración desde «Cuentas» con el correo (no hay autorregistro). La invitación es el mismo correo de acceso |
| Cuentas de la versión anterior | No se pueden pasar solas (estaban en cada navegador y no tenían correo): se dan de alta de nuevo con su correo |
| Recursos y categorías | Un recurso o una categoría por fila en JSON (`jsonb`), para no cambiar el modelo de datos de la interfaz |
| Descripción, materia y nivel de los recursos del Excel | El Excel no los trae: descripción escrita a mano para los de interés alto, descripción tipo por sección para el resto, materia y nivel por sección y por pistas del nombre |
| Enlaces personales del Excel | Se sustituyen por la portada del sitio y se quitan parámetros de seguimiento |
| «Subcategoría» | En la interfaz se llama «sección», palabra más sencilla |
| Archivos | Se guardan dentro del navegador (máx. 1,5 MB); para archivos grandes, enlace a Drive |
| Importación con recursos que necesitan sección nueva | No se publican; el informe pide añadirlos uno a uno para que la administración confirme la sección |
| Borrar una sección con recursos | No se permite: primero hay que moverlos o borrarlos |
