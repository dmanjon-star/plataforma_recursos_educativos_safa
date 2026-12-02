-- ============================================================================
--  002_primera_cuenta_admin.sql — Primera cuenta de administración
-- ============================================================================
--  Ejecutar UNA vez, después de 001_acceso_y_recursos.sql, cambiando el
--  correo y el nombre por los de la persona responsable de la plataforma.
--  Después, el resto de cuentas se crean desde «Administrar › Cuentas».
-- ============================================================================
insert into public.perfiles (email, nombre, rol)
values (lower('CAMBIA_ESTE_CORREO@fundacionsafa.es'), 'Nombre y apellidos', 'admin')
on conflict (email) do update set rol = 'admin', activo = true;
