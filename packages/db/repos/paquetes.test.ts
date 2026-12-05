import { describe, expect, it } from "vitest";

import type { Db } from "../sdk";
import { getExamenes, setExamenes, setPaquetes } from "./paquetes";

/** Db falsa: responde por tabla y por la columna del `.in(...)`, si hay. */
function fakeDb(
  responder: (table: string, inCol: string | null, eqs: Record<string, unknown>) => unknown[],
) {
  function builder(table: string) {
    let inCol: string | null = null;
    const eqs: Record<string, unknown> = {};
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "limit", "order", "upsert", "delete"]) chain[m] = () => chain;
    chain.eq = (col: string, value: unknown) => {
      eqs[col] = value;
      return chain;
    };
    chain.in = (col: string) => {
      inCol = col;
      return chain;
    };
    chain.then = (resolve: (v: unknown) => void) =>
      resolve({ data: responder(table, inCol, eqs), error: null });
    return chain;
  }
  return { from: builder } as unknown as Db;
}

const ex = (id: string, titulo_id: string, nombre: string) => ({
  id,
  titulo_id,
  nombre,
  precio_usd: "2",
  unidad: null,
  valores_referencia: null,
  activo: true,
});

describe("getExamenes", () => {
  it("expande los grupos en su orden, marca el grupo y deja los sueltos al final", async () => {
    const db = fakeDb((table, inCol) => {
      if (table === "paquetes") return [{ id: "p1" }];
      if (table === "paquetes_titulos") return [{ titulo_id: "t2", orden: 1 }, { titulo_id: "t1", orden: 2 }];
      if (table === "examenes_titulos") return [{ id: "t1", nombre: "T1" }, { id: "t2", nombre: "T2" }];
      if (table === "paquetes_examenes") return [{ examen_id: "s1", orden: 1 }, { examen_id: "a", orden: 2 }];
      if (table === "examenes" && inCol === "id") return [ex("s1", "t9", "Suelto"), ex("a", "t1", "A")];
      // `examenes` por titulo_id: ya viene en el orden del grupo (orden, nombre).
      if (table === "examenes") return [ex("b", "t1", "B"), ex("a", "t1", "A"), ex("c", "t2", "C")];
      return [];
    });

    const out = await getExamenes(db, "p1");
    expect(out.map((e) => [e.id, e.grupo, e.orden])).toEqual([
      ["c", "T2", 1],
      ["b", "T1", 2],
      ["a", "T1", 3],
      ["s1", null, 4],
    ]);
    expect(out[0]!.precio_usd).toBe(2);
  });
});

describe("setExamenes", () => {
  // Perfil 20: tenía "Uroanálisis" suelto y después se desactivó; el editor lo reenvía al guardar.
  const db = fakeDb((table, inCol) => {
    if (table === "paquetes") return [{ id: "p1" }];
    if (table === "paquetes_examenes") return [{ examen_id: "viejo", orden: 1 }];
    if (table === "examenes" && inCol === "id") return [{ id: "bun" }]; // solo los activos
    return [];
  });

  it("guarda aunque un examen ya vinculado esté desactivado", async () => {
    await expect(setExamenes(db, "p1", ["viejo", "bun"])).resolves.toBeDefined();
  });

  it("rechaza agregar un examen inactivo que no estaba en el paquete", async () => {
    await expect(setExamenes(db, "p1", ["bun", "otro"])).rejects.toThrow("EXAMEN_NO_ENCONTRADO");
  });
});

describe("paquetes dentro de paquetes (0029)", () => {
  it("expande el paquete incluido como una parte con su nombre, sin repetir exámenes", async () => {
    // P20 = grupo T1 (a, b) + paquete Lipídico (b, l1, l2) + suelto s1. "b" sale una vez, en el grupo.
    const db = fakeDb((table, inCol, eqs) => {
      const deP20 = eqs.paquete_id === "p20";
      if (table === "paquetes" && inCol === "id") return [{ id: "lip", nombre: "Lipídico", precio_base: "5" }];
      if (table === "paquetes") return [{ id: eqs.id }];
      if (table === "paquetes_titulos") return deP20 ? [{ titulo_id: "t1", orden: 1 }] : [];
      if (table === "paquetes_paquetes") return deP20 ? [{ incluido_id: "lip", orden: 1 }] : [];
      if (table === "examenes_titulos") return [{ id: "t1", nombre: "T1" }];
      if (table === "paquetes_examenes") {
        return deP20
          ? [{ examen_id: "s1", orden: 1 }]
          : [{ examen_id: "b", orden: 1 }, { examen_id: "l1", orden: 2 }, { examen_id: "l2", orden: 3 }];
      }
      // Por id: devuelve todos; el repo se queda con los vinculados a cada paquete.
      if (table === "examenes" && inCol === "id") {
        return [ex("s1", "t9", "S1"), ex("b", "t1", "B"), ex("l1", "t2", "L1"), ex("l2", "t2", "L2")];
      }
      if (table === "examenes") return [ex("a", "t1", "A"), ex("b", "t1", "B")];
      return [];
    });

    const out = await getExamenes(db, "p20");
    expect(out.map((e) => [e.id, e.grupo])).toEqual([
      ["a", "T1"],
      ["b", "T1"],
      ["l1", "Lipídico"],
      ["l2", "Lipídico"],
      ["s1", null],
    ]);
  });

  const reglas = (opts: { incluidoTienePaquetes?: boolean; yoEstoyDentro?: boolean }) =>
    fakeDb((table, inCol, eqs) => {
      if (table === "paquetes" && inCol === "id") return [{ id: "lip" }];
      if (table === "paquetes") return [{ id: "p20" }];
      if (table === "paquetes_paquetes" && inCol === "paquete_id") {
        return opts.incluidoTienePaquetes ? [{ paquete_id: "lip" }] : [];
      }
      if (table === "paquetes_paquetes" && eqs.incluido_id) return opts.yoEstoyDentro ? [{ paquete_id: "otro" }] : [];
      return [];
    });

  it("incluye un paquete simple", async () => {
    await expect(setPaquetes(reglas({}), "p20", ["lip"])).resolves.toBeDefined();
  });

  it("rechaza incluirse a sí mismo, un paquete con paquetes, o anidar si ya está dentro de otro", async () => {
    await expect(setPaquetes(reglas({}), "p20", ["p20"])).rejects.toThrow("PAQUETE_ANIDADO_INVALIDO");
    await expect(setPaquetes(reglas({ incluidoTienePaquetes: true }), "p20", ["lip"])).rejects.toThrow(
      "PAQUETE_ANIDADO_INVALIDO",
    );
    await expect(setPaquetes(reglas({ yoEstoyDentro: true }), "p20", ["lip"])).rejects.toThrow(
      "PAQUETE_ANIDADO_INVALIDO",
    );
  });
});
