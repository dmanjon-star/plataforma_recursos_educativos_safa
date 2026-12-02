-- ============================================================================
--  001_acceso_y_recursos.sql — Base de datos de Recursos SAFA en Supabase
-- ============================================================================
--  Ejecutar una vez en Supabase › SQL Editor (se puede volver a ejecutar).
--  Crea:
--    perfiles    → cuentas: correo, nombre, rol (admin/docente), activa
--    categorias  → categorías y secciones (cada fila, una categoría en JSON)
--    recursos    → recursos del catálogo (cada fila, un recurso en JSON)
--  y las reglas de seguridad (RLS):
--    - Solo quien tiene un perfil activo puede leer recursos y categorías.
--    - Solo administración puede cambiar recursos, categorías y cuentas.
--    - Solo se puede crear una cuenta de acceso con un correo dado de alta
--      en «perfiles» (gancho «Before User Created»; hay que activarlo en
--      Authentication › Auth Hooks, ver docs/CONFIGURAR_SUPABASE.md).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tablas
-- ---------------------------------------------------------------------------
create table if not exists public.perfiles (
  email      text primary key check (email = lower(email) and email like '%_@_%'),
  nombre     text not null check (length(trim(nombre)) > 0),
  rol        text not null default 'docente' check (rol in ('admin', 'docente')),
  activo     boolean not null default true,
  creado_en  timestamptz not null default now(),
  creado_por text default lower(auth.jwt() ->> 'email')
);

create table if not exists public.categorias (
  id              text primary key,
  datos           jsonb not null,
  orden           bigint not null default 0,
  actualizado_en  timestamptz not null default now(),
  actualizado_por text
);

create table if not exists public.recursos (
  id              text primary key,
  datos           jsonb not null,
  orden           bigint not null default 0,
  actualizado_en  timestamptz not null default now(),
  actualizado_por text
);
create index if not exists recursos_orden_idx on public.recursos (orden);

-- ---------------------------------------------------------------------------
-- 2. Quién y cuándo cambió cada recurso o categoría
-- ---------------------------------------------------------------------------
create or replace function public.marcar_cambio()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.actualizado_en := now();
  new.actualizado_por := lower(auth.jwt() ->> 'email');
  return new;
end $$;

drop trigger if exists marcar_cambio on public.recursos;
create trigger marcar_cambio before insert or update on public.recursos
  for each row execute function public.marcar_cambio();
drop trigger if exists marcar_cambio on public.categorias;
create trigger marcar_cambio before insert or update on public.categorias
  for each row execute function public.marcar_cambio();

-- ---------------------------------------------------------------------------
-- 3. Funciones de ayuda para las reglas
-- ---------------------------------------------------------------------------
create or replace function public.mi_correo()
returns text language sql stable set search_path = '' as $$
  select lower(auth.jwt() ->> 'email')
$$;

create or replace function public.tengo_acceso()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.perfiles p
    where p.email = lower(auth.jwt() ->> 'email') and p.activo
  )
$$;

create or replace function public.soy_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.perfiles p
    where p.email = lower(auth.jwt() ->> 'email') and p.activo and p.rol = 'admin'
  )
$$;

revoke execute on function public.tengo_acceso(), public.soy_admin(), public.mi_correo() from public, anon;
grant execute on function public.tengo_acceso(), public.soy_admin(), public.mi_correo() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Reglas de seguridad por fila (RLS)
-- ---------------------------------------------------------------------------
alter table public.perfiles   enable row level security;
alter table public.categorias enable row level security;
alter table public.recursos   enable row level security;

revoke all on public.perfiles, public.categorias, public.recursos from anon;
grant select, insert, update, delete on public.perfiles, public.categorias, public.recursos to authenticated;

-- perfiles: cada persona ve el suyo; administración ve y cambia todos
drop policy if exists perfiles_ver on public.perfiles;
create policy perfiles_ver on public.perfiles for select to authenticated
  using (email = public.mi_correo() or public.soy_admin());
drop policy if exists perfiles_alta on public.perfiles;
create policy perfiles_alta on public.perfiles for insert to authenticated
  with check (public.soy_admin());
drop policy if exists perfiles_cambio on public.perfiles;
create policy perfiles_cambio on public.perfiles for update to authenticated
  using (public.soy_admin()) with check (public.soy_admin());
drop policy if exists perfiles_baja on public.perfiles;
create policy perfiles_baja on public.perfiles for delete to authenticated
  using (public.soy_admin());

-- categorias y recursos: leer con perfil activo; cambiar solo administración
drop policy if exists categorias_ver on public.categorias;
create policy categorias_ver on public.categorias for select to authenticated
  using (public.tengo_acceso());
drop policy if exists categorias_alta on public.categorias;
create policy categorias_alta on public.categorias for insert to authenticated
  with check (public.soy_admin());
drop policy if exists categorias_cambio on public.categorias;
create policy categorias_cambio on public.categorias for update to authenticated
  using (public.soy_admin()) with check (public.soy_admin());
drop policy if exists categorias_baja on public.categorias;
create policy categorias_baja on public.categorias for delete to authenticated
  using (public.soy_admin());

drop policy if exists recursos_ver on public.recursos;
create policy recursos_ver on public.recursos for select to authenticated
  using (public.tengo_acceso());
drop policy if exists recursos_alta on public.recursos;
create policy recursos_alta on public.recursos for insert to authenticated
  with check (public.soy_admin());
drop policy if exists recursos_cambio on public.recursos;
create policy recursos_cambio on public.recursos for update to authenticated
  using (public.soy_admin()) with check (public.soy_admin());
drop policy if exists recursos_baja on public.recursos;
create policy recursos_baja on public.recursos for delete to authenticated
  using (public.soy_admin());

-- ---------------------------------------------------------------------------
-- 5. Siempre debe quedar al menos una cuenta de administración activa
-- ---------------------------------------------------------------------------
create or replace function public.proteger_ultimo_admin()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.rol = 'admin' and old.activo
     and (tg_op = 'DELETE' or new.rol <> 'admin' or not new.activo)
     and not exists (
       select 1 from public.perfiles p
       where p.rol = 'admin' and p.activo and p.email <> old.email
     ) then
    raise exception 'Debe quedar al menos una cuenta de administración.';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end $$;

drop trigger if exists proteger_ultimo_admin on public.perfiles;
create trigger proteger_ultimo_admin before update or delete on public.perfiles
  for each row execute function public.proteger_ultimo_admin();

-- Las funciones de los disparadores no se llaman desde la API.
-- (soy_admin y tengo_acceso sí quedan para «authenticated»: las usan las
--  reglas RLS y solo responden sobre la propia persona.)
revoke execute on function public.proteger_ultimo_admin() from public, anon, authenticated;
revoke execute on function public.marcar_cambio() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Gancho «Before User Created»: solo correos dados de alta
--    Supabase lo llama antes de crear una cuenta de acceso. Si el correo no
--    está en «perfiles», no se crea la cuenta y NO se envía ningún correo.
--    Actívalo en Authentication › Auth Hooks › Before User Created ›
--    Postgres function › public.hook_solo_correos_dados_de_alta
-- ---------------------------------------------------------------------------
create or replace function public.hook_solo_correos_dados_de_alta(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.perfiles p
    where p.email = lower(event -> 'user' ->> 'email') and p.activo
  ) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object(
    'error', jsonb_build_object(
      'http_code', 403,
      'message', 'Este correo no está dado de alta en Recursos SAFA.'
    )
  );
end $$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.hook_solo_correos_dados_de_alta(jsonb) to supabase_auth_admin;
revoke execute on function public.hook_solo_correos_dados_de_alta(jsonb) from public, anon, authenticated;
