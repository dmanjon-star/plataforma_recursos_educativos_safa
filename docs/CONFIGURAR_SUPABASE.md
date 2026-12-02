# Configurar Supabase y Brevo (acceso con enlace en el correo)

Desde esta versión, la plataforma guarda **cuentas, recursos y categorías en Supabase** y se entra **sin contraseña**: cada persona escribe su correo, recibe un enlace (y un código de 6 cifras) y entra. Los correos los envía **Brevo**.

Esto se hace **una sola vez**. Se tarda unos 20 minutos.

> **Antes de empezar:** si has añadido o cambiado recursos con la versión anterior, entra en ella y descarga una copia en ⚙️ **Administrar › 💾 Copias › Descargar copia (JSON)**. Al final de esta guía la cargarás en la nueva.

## 1. Crear el proyecto en Supabase

1. Entra en [supabase.com](https://supabase.com) y crea un proyecto (plan gratuito). Región: **Europa** (por ejemplo, *West EU (Paris)* o *Central EU (Frankfurt)*).
2. Ve a **SQL Editor**, pega el contenido de [`supabase/001_acceso_y_recursos.sql`](../supabase/001_acceso_y_recursos.sql) y pulsa **Run**.
3. Abre [`supabase/002_primera_cuenta_admin.sql`](../supabase/002_primera_cuenta_admin.sql), cambia el correo y el nombre por los tuyos, pégalo en **SQL Editor** y pulsa **Run**. Esa será la primera cuenta de administración.

## 2. Ajustes de acceso

En **Authentication**:

| Dónde | Qué poner |
|---|---|
| **Sign In / Providers › Email** | *Enable Email provider*: activado. *Confirm email*: activado. **Email OTP Expiration: `900`** (15 minutos). **Email OTP Length: `6`**. |
| **Sign In / Providers › User Signups** | *Allow new users to sign up*: **activado** (quien no esté dado de alta lo frena el paso siguiente). |
| **Auth Hooks › Before User Created** | Activar · tipo **Postgres** · esquema `public` · función **`hook_solo_correos_dados_de_alta`**. Sin esto, cualquiera podría crearse una cuenta de acceso (aunque no vería ningún dato). |
| **URL Configuration › Site URL** | `https://dmanjon-star.github.io/plataforma_recursos_educativos_safa/?acceso=1` |
| **URL Configuration › Redirect URLs** | `https://dmanjon-star.github.io/plataforma_recursos_educativos_safa/**` |

Los nombres de los menús pueden cambiar un poco según la versión de Supabase.

## 3. Brevo como servidor de correo

1. En [brevo.com](https://www.brevo.com) (plan gratuito: 300 correos al día), ve a **Senders, Domains & Dedicated IPs** y da de alta el remitente, por ejemplo `acceso@redenredacademy.com`. Lo ideal es **verificar el dominio** (Brevo da los registros DNS): así los correos no acaban en «no deseado».
2. Ve a **SMTP & API › SMTP** y copia el **login SMTP**. Crea una **clave SMTP** nueva y cópiala (solo se ve una vez).
3. En Supabase, **Authentication › Emails › SMTP Settings**, activa *Enable custom SMTP* y rellena:

| Campo | Valor |
|---|---|
| Sender email | el remitente del paso 1 |
| Sender name | `Recursos SAFA` |
| Host | `smtp-relay.brevo.com` |
| Port | `587` |
| Username | el login SMTP de Brevo |
| Password | la clave SMTP de Brevo |

4. En **Authentication › Rate Limits**, sube *Rate limit for sending emails* a **100 por hora** (con el correo propio de Supabase el límite es muy bajo).

## 4. Plantilla del correo

En **Authentication › Emails › Templates**, en **Magic link** y también en **Confirm signup** (es la que recibe una persona la primera vez que entra):

- **Subject:** `Tu enlace para entrar en Recursos SAFA`
- **Body:** pega el contenido de [`supabase/plantilla-correo-acceso.html`](../supabase/plantilla-correo-acceso.html).

El enlace del correo abre la plataforma con un botón **Entrar**. El acceso solo se completa al pulsarlo: así los filtros de correo (por ejemplo, los de Microsoft 365) que abren los enlaces para revisarlos no lo gastan.

## 5. Conectar la plataforma

En Supabase, **Project Settings › API** (o **API Keys**), copia la **Project URL** y la clave **anon / publishable**. Ponlas en [`js/config.js`](../js/config.js):

```js
window.EDU_CLOUD = window.EDU_CLOUD || {
  supabaseUrl: "https://TU-PROYECTO.supabase.co",
  supabaseAnonKey: "TU-CLAVE-ANON",
  siteUrl: "https://dmanjon-star.github.io/plataforma_recursos_educativos_safa/"
};
```

La clave *anon* es pública: está pensada para ir en el navegador. **Nunca** pongas la clave *service_role* ni la clave SMTP en este archivo.

## 6. Primera entrada y datos

1. Abre la plataforma, escribe tu correo y pulsa **Enviarme el enlace**.
2. Abre el correo, pulsa **Entrar en Recursos SAFA** y después **Entrar**.
3. La primera vez que entra administración, el catálogo inicial (375 recursos) se guarda en Supabase.
4. Si descargaste una copia de la versión anterior, cárgala en ⚙️ **Administrar › 💾 Copias › Cargar recursos**.
5. Da de alta al profesorado en ⚙️ **Administrar › 👥 Cuentas**: nombre, correo y tipo. Cada persona recibe un correo para entrar.

## Comprobar que todo funciona

- [ ] Con tu correo, el enlace llega en menos de un minuto y entra.
- [ ] El mismo enlace, usado por segunda vez, dice que ya se ha usado.
- [ ] El código de 6 cifras también sirve para entrar.
- [ ] Un correo que no está dado de alta **no** recibe nada (y la pantalla dice lo mismo que a los demás).
- [ ] Una cuenta de docente ve el catálogo, pero no ve ⚙️ **Administrar**.
- [ ] Un recurso añadido por administración lo ve un docente desde otro ordenador.

## A tener en cuenta

- **Plan gratuito de Supabase:** si nadie usa la plataforma durante una semana (por ejemplo, en vacaciones), Supabase la pone en pausa. Se reactiva desde el panel de Supabase con **Restore project**.
- **Sesión:** se queda abierta en ese dispositivo hasta pulsar 🚪 **Salir**. En ordenadores compartidos, hay que salir siempre.
- **Si alguien cambia de correo:** bórrala en 👥 **Cuentas** y dala de alta con el correo nuevo.
