/**
 * ============================================================================
 *  config.js — Conexión con Supabase (base de datos y acceso por enlace)
 * ============================================================================
 *  Rellena estos tres datos con los de tu proyecto de Supabase
 *  (Supabase › Project Settings › API). Ver docs/CONFIGURAR_SUPABASE.md.
 *
 *  La «anon key» (o «publishable key») es pública por diseño: va en el
 *  navegador de todos. Lo que protege los datos son las reglas de seguridad
 *  por fila (RLS) de supabase/001_acceso_y_recursos.sql. NUNCA pongas aquí la
 *  «service_role key» ni ninguna clave secreta.
 *
 *  Las pruebas automáticas definen window.EDU_CLOUD antes de cargar este
 *  archivo; por eso solo se rellena si no existe.
 * ============================================================================
 */
window.EDU_CLOUD = window.EDU_CLOUD || {
  /** Dirección del proyecto, por ejemplo https://abcdefgh.supabase.co */
  supabaseUrl: "",
  /** Clave pública (anon / publishable). */
  supabaseAnonKey: "",
  /** Dirección pública de la plataforma: el enlace del correo vuelve aquí. */
  siteUrl: "https://dmanjon-star.github.io/plataforma_recursos_educativos_safa/"
};
