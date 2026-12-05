-- =============================================================================
-- 0029 — paquetes dentro de paquetes
--
-- Contexto:
--   El cliente arma paquetes grandes (p. ej. Perfil 20) con exámenes sueltos
--   que ya existen como paquetes propios. Ahora un paquete puede incluir
--   otros paquetes por REFERENCIA, igual que los grupos (0011): si cambia el
--   paquete de adentro, el de afuera lo refleja al cargarse en presupuestos y
--   resultados.
--
--   Reglas (las valida `paquetes.setPaquetes`):
--     - Un solo nivel: el paquete incluido no puede tener paquetes adentro, y
--       un paquete que ya está dentro de otro no puede incluir paquetes.
--     - El precio del paquete de afuera es el que manda; los de adentro son
--       referencia para la suma sugerida.
--     - Un examen repetido (suelto, en un grupo o en otro paquete) se carga una
--       sola vez.
--
--   FKs con CASCADE en las dos puntas: borrar un paquete limpia sus vínculos.
--   El borrado de la app es lógico (`activo = false`); los incluidos inactivos
--   se saltean al expandir.
--
-- Sin BEGIN/COMMIT: el endpoint de migraciones de InsForge envuelve el SQL en
-- su propia transacción (docs/deploy/insforge-vps.md).
-- =============================================================================

CREATE TABLE IF NOT EXISTS paquetes_paquetes (
  paquete_id  uuid    NOT NULL REFERENCES paquetes (id) ON DELETE CASCADE,
  incluido_id uuid    NOT NULL REFERENCES paquetes (id) ON DELETE CASCADE,
  orden       integer NOT NULL DEFAULT 0,
  PRIMARY KEY (paquete_id, incluido_id),
  CONSTRAINT paquetes_paquetes_no_si_mismo CHECK (paquete_id <> incluido_id)
);

CREATE INDEX IF NOT EXISTS paquetes_paquetes_by_paquete
  ON paquetes_paquetes (paquete_id, orden);

ALTER TABLE paquetes_paquetes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS paquetes_paquetes_select ON paquetes_paquetes;
CREATE POLICY paquetes_paquetes_select ON paquetes_paquetes FOR SELECT USING (public.is_authenticated());
DROP POLICY IF EXISTS paquetes_paquetes_write ON paquetes_paquetes;
CREATE POLICY paquetes_paquetes_write ON paquetes_paquetes FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
