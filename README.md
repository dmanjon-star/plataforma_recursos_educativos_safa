# plataforma_recursos_educativos_safa

Plataforma interactiva con recursos interactivos para educación infantil, primaria y enseñanzas medias, que permite a cualquier docente usar recursos educativos interactivos para generar procesos de aprendizaje motivantes, gamificados, personalizados e inclusivos.

## Recursos SAFA: qué es

Una web sencilla para que los docentes **busquen, filtren y usen** recursos educativos ya revisados y clasificados, y para que la administración **añada recursos** que el sistema **revisa y coloca solo** en su sección.

- **375 recursos** al empezar: los 12 del documento de especificaciones y 363 del Excel «Clasificación de páginas web» (interés alto y medio, sin duplicados ni enlaces personales).
- **3 categorías y 19 secciones** (subcategorías) del Excel, cada una con sus criterios.
- **Docentes**: buscar, filtrar por categoría, sección, materia y curso, abrir y descargar.
- **Administración**: añadir, editar y borrar recursos, categorías y cuentas; copias de seguridad.
- **Entrar sin contraseña**: cada persona escribe su correo y recibe un enlace (y un código de 6 cifras) para entrar. El enlace sirve una vez y dura 15 minutos.
- **Datos compartidos**: cuentas, recursos y categorías se guardan en **Supabase**, así todo el profesorado ve lo mismo desde cualquier dispositivo.
- **Revisión automática** al añadir: comprueba la utilidad educativa (si no la tiene, no se publica y se explica por qué), detecta duplicados, elige la sección o **propone una sección nueva** con nombre y criterios.
- **Accesible** (WCAG 2.1 AA, 0 fallos en axe-core): teclado, lector de pantalla, alto contraste, letra grande, botones grandes con icono y texto. Funciona en ordenador y tableta.

## Cómo abrirla

La plataforma está publicada en GitHub Pages: <https://dmanjon-star.github.io/plataforma_recursos_educativos_safa/>.

Para que funcione hace falta, una sola vez, crear el proyecto de Supabase, conectar Brevo para enviar los correos y poner los datos del proyecto en `js/config.js`. Los pasos están en **[Configurar Supabase y Brevo](docs/CONFIGURAR_SUPABASE.md)**.

Ya no hay cuentas de prueba: la primera cuenta de administración se crea con `supabase/002_primera_cuenta_admin.sql` y el resto desde ⚙️ **Administrar › 👥 Cuentas**.

Se puede publicar en cualquier alojamiento estático (GitHub Pages, Nginx, Apache…). El enlace del correo necesita que la web se abra desde su dirección pública (no con `file://`).

## Documentación

| Documento | Para quién |
|---|---|
| [Guía para docentes](docs/GUIA_DOCENTES.md) | Docentes |
| [Guía para administración](docs/GUIA_ADMINISTRADORES.md) | Equipo de administración |
| [Configurar Supabase y Brevo](docs/CONFIGURAR_SUPABASE.md) | Puesta en marcha (una vez) |
| [Arquitectura y modelo de datos](docs/ARQUITECTURA.md) | Equipo técnico: estructura, datos, permisos, algoritmos y decisiones |
| [Mensajes de alerta y textos de ayuda](docs/MENSAJES.md) | Revisión de textos |

## Estructura

```
index.html            Pantallas: entrar, catálogo, administrar, ayuda
css/styles.css        Diseño accesible y adaptable
js/data-catalogo.js   Recursos generados desde el Excel
js/data.js            Categorías, criterios, reglas de validación, recursos del documento
js/utils.js           Texto, similitud (Levenshtein, Dice), duplicados, SHA-256
js/config.js          Dirección y clave pública del proyecto de Supabase
js/cloud.js           Cliente mínimo de Supabase (acceso y base de datos), sin librerías
js/storage.js         Guardado en Supabase (solo lo que cambia), importar y exportar
js/auth.js            Acceso con enlace en el correo, cuentas y permisos
js/classifier.js      Validación educativa, clasificación y propuesta de secciones
js/app.js             Interfaz
herramientas/         Generador del catálogo desde el Excel
pruebas/              Pruebas automáticas (con un Supabase de mentira)
supabase/             Tablas, reglas de seguridad y plantilla del correo
```

## Pruebas

```bash
node --test pruebas/*.test.js
```

```bash
node pruebas/e2e.js
```

La segunda necesita Playwright con Chromium. Las dos usan un Supabase de mentira (`pruebas/supabase-falso.js`): no tocan el proyecto real.

## Seguridad

Quién puede leer y cambiar cada dato lo decide **Supabase** con reglas de seguridad por fila (RLS), no el navegador. Solo pueden entrar los correos que administración ha dado de alta. Ver [Arquitectura](docs/ARQUITECTURA.md#7-seguridad).
