import { describe, expect, it } from "vitest";

import {
  agruparBloques,
  claveBloque,
  nombresVisibles,
  distribuirPrecioBase,
  esPaqueteCerrado,
  gananciaPctInicial,
  reconstruirLineaGuardada,
  examenesDelPaquete,
  moverEnPresupuesto,
} from "./presupuesto-lineas";

describe("esPaqueteCerrado", () => {
  it("reconoce una línea de paquete cerrado por el flag persistido", () => {
    expect(
      esPaqueteCerrado({ paquete_id: "paq1", precio_snap: 10, ganancia_pct: 10, cerrado: true }),
    ).toBe(true);
  });

  it("una línea de paquete desglosado no es cerrada aunque tenga paquete_id", () => {
    expect(
      esPaqueteCerrado({ paquete_id: "paq1", precio_snap: 10, ganancia_pct: 10, cerrado: false }),
    ).toBe(false);
  });

  it("una línea suelta con ganancia 0 no es un paquete cerrado", () => {
    expect(
      esPaqueteCerrado({ paquete_id: null, precio_snap: 10, ganancia_pct: 0, cerrado: false }),
    ).toBe(false);
  });

  it("sin el flag guardado no es cerrada (default false de la 0020)", () => {
    expect(esPaqueteCerrado({ paquete_id: "paq1", precio_snap: 10 })).toBe(false);
  });

  it("F7.2.T6: una línea cerrada con la ganancia global ya resuelta (no 0) sigue siendo cerrada", () => {
    // Antes de F7.2.T6 esto se detectaba por ganancia_pct === 0; ahora una
    // línea cerrada guarda la ganancia global REALMENTE aplicada (acá 10,
    // no 0) para que el total cuadre si se recalcula, y el flag es lo único
    // que importa.
    expect(
      esPaqueteCerrado({ paquete_id: "paq1", precio_snap: 10, ganancia_pct: 10, cerrado: true }),
    ).toBe(true);
  });
});

describe("gananciaPctInicial", () => {
  it("una línea de paquete cerrado trae el % de su paquete", () => {
    expect(
      gananciaPctInicial({ paquete_id: "paq1", precio_snap: 9, ganancia_pct: 10, cerrado: true }),
    ).toBe("10");
  });

  it("conserva la ganancia propia de una línea abierta", () => {
    expect(gananciaPctInicial({ precio_snap: 10, ganancia_pct: 25, cerrado: false })).toBe("25");
  });

  it("una línea abierta con ganancia 0 muestra 0, no vacío", () => {
    expect(gananciaPctInicial({ precio_snap: 10, ganancia_pct: 0, cerrado: false })).toBe("0");
  });
});

describe("reconstruirLineaGuardada", () => {
  // El caso que rompía (F7.2.T5): paquete cerrado de precio base 15
  // repartido en 9 + 6, con ganancia global 10. Al reeditar, las líneas
  // volvían como sueltas y con el precio de catálogo, así que al guardar el
  // total cambiaba.
  it("una línea de paquete cerrado vuelve cerrada, con su reparto y el % de su paquete", () => {
    expect(
      reconstruirLineaGuardada({
        paquete_id: "paq1",
        precio_snap: 12,
        precio_base_snap: 9,
        ganancia_pct: 10,
        cerrado: true,
      }),
    ).toEqual({
      paquete_id: "paq1",
      precio_base_snap: 9,
      gananciaPctInput: "10",
      cerrado: true,
    });
  });

  it("no cae al precio de catálogo cuando hay reparto guardado", () => {
    const linea = {
      paquete_id: "paq1",
      precio_snap: 12,
      precio_base_snap: 9,
      ganancia_pct: 10,
      cerrado: true,
    };
    expect(reconstruirLineaGuardada(linea).precio_base_snap).toBe(9);
    expect(reconstruirLineaGuardada(linea).precio_base_snap).not.toBe(linea.precio_snap);
  });

  it("cae a precio_snap sólo si el backend no mandó precio_base_snap", () => {
    expect(reconstruirLineaGuardada({ precio_snap: 12 }).precio_base_snap).toBe(12);
  });

  it("conserva la ganancia por línea de una línea suelta", () => {
    expect(
      reconstruirLineaGuardada({ precio_snap: 10, ganancia_pct: 25, cerrado: false }),
    ).toEqual({
      paquete_id: null,
      precio_base_snap: 10,
      gananciaPctInput: "25",
      cerrado: false,
    });
  });

  it("un paquete desglosado se reconstruye editable, con su propia ganancia", () => {
    expect(
      reconstruirLineaGuardada({
        paquete_id: "paq1",
        precio_snap: 12,
        precio_base_snap: 12,
        ganancia_pct: 10,
        cerrado: false,
      }),
    ).toEqual({
      paquete_id: "paq1",
      precio_base_snap: 12,
      gananciaPctInput: "10",
      cerrado: false,
    });
  });
});

describe("bloques", () => {
  const l = (id: string, grupo_snap: string | null, paquete_id: string | null = null, cerrado = false) => ({
    id,
    nombre_snap: id,
    grupo_snap,
    paquete_id,
    cerrado,
  });

  it("junta líneas consecutivas del mismo grupo y deja las sueltas solas", () => {
    const bloques = agruparBloques(
      [l("a", null), l("b", "HEMA"), l("c", "HEMA"), l("d", null), l("e", null)],
      claveBloque,
    );
    expect(bloques.map((b) => b.map((x) => x.id))).toEqual([["a"], ["b", "c"], ["d"], ["e"]]);
  });

  it("un paquete cerrado es un solo bloque aunque tenga grupos y sueltos", () => {
    const lineas = [l("x", null), l("a", "HEMA", "p1", true), l("b", "HEMA", "p1", true), l("c", null, "p1", true)];
    expect(agruparBloques(lineas, claveBloque).map((b) => b.length)).toEqual([1, 3]);
  });

  it("el paciente ve un nombre por paquete, grupo o examen, con la cantidad", () => {
    const lineas = [
      { ...l("Hemograma: Hb", "Hemograma completo"), cantidad: 25 },
      { ...l("Hemograma: Hto", "Hemograma completo"), cantidad: 25 },
      l("Urea", null),
      l("Glicemia", null, "p9"),
      l("Colesterol", "Perfil lipídico", "p9"),
    ];
    expect(nombresVisibles(lineas, (id) => (id === "p9" ? "Pre-empleo" : null))).toEqual([
      "Hemograma completo (x25)",
      "Urea",
      "Pre-empleo",
    ]);
  });
});

describe("distribuirPrecioBase", () => {
  const cents = (xs: number[]) => xs.reduce((s, x) => s + Math.round(x * 100), 0);

  it("caso real Hemograma Completo: el Frotis ya no queda en -0.02", () => {
    // 20 exámenes a 0.10 + VSG 2.00 + Frotis 0.02, paquete a 2.75. El
    // algoritmo viejo redondeaba 20×0.0684→0.07 y 1.368→1.37 (2.77 > 2.75)
    // y al Frotis le tocaba 2.75 - 2.77 = -0.02.
    const partes = distribuirPrecioBase(2.75, [...Array(20).fill(0.1), 2, 0.02]);
    expect(partes.every((p) => p >= 0)).toBe(true);
    expect(cents(partes)).toBe(275);
    expect(partes.slice(-2)).toEqual([1.36, 0.01]);
  });

  it("la suma cuadra exacta y respeta la proporción", () => {
    const partes = distribuirPrecioBase(10, [3, 3, 3]);
    expect(cents(partes)).toBe(1000);
    expect(partes).toEqual([3.34, 3.33, 3.33]);
  });

  it("reparte parejo si el catálogo suma 0", () => {
    expect(distribuirPrecioBase(1, [0, 0, 0])).toEqual([0.34, 0.33, 0.33]);
  });
});


describe("examenesDelPaquete: lo que un paquete lista bajo su nombre", () => {
  const linea = (nombre: string, extra: Record<string, unknown> = {}) => ({
    nombre_snap: nombre,
    paquete_id: "p1",
    grupo_snap: null,
    ...extra,
  });

  it("lista cada examen del paquete en orden y sin repetir", () => {
    expect(examenesDelPaquete([linea("Glicemia"), linea("Urea"), linea("Glicemia")])).toEqual(["Glicemia", "Urea"]);
  });

  it("de un grupo (p. ej. Hemograma) solo va el título, no sus parámetros", () => {
    const bloque = [
      linea("Hemoglobina", { grupo_snap: "Hemograma" }),
      linea("Hematocrito", { grupo_snap: "Hemograma" }),
      linea("Urea"),
    ];
    expect(examenesDelPaquete(bloque)).toEqual(["Hemograma", "Urea"]);
  });

  it("un examen suelto o un grupo que no es paquete no lista nada (null)", () => {
    expect(examenesDelPaquete([{ nombre_snap: "Urea", paquete_id: null, grupo_snap: null }])).toBeNull();
    expect(examenesDelPaquete([{ nombre_snap: "Hemoglobina", grupo_snap: "Hemograma" }])).toBeNull();
    expect(examenesDelPaquete([])).toBeNull();
  });
});

describe("moverEnPresupuesto: drag and drop del presupuesto", () => {
  const l = (examen_id: string, extra: Record<string, unknown> = {}) => ({
    examen_id,
    paquete_id: null as string | null,
    grupo_snap: null as string | null,
    cerrado: false,
    ...extra,
  });
  const ids = (ls: Array<{ examen_id: string }>) => ls.map((x) => x.examen_id);
  // Suelto "a", paquete cerrado P (grupo Hemograma h1,h2 + sueltos u, c), grupo G (g1,g2), suelto "z".
  const lineas = [
    l("a"),
    l("h1", { paquete_id: "P", cerrado: true, grupo_snap: "Hemograma" }),
    l("h2", { paquete_id: "P", cerrado: true, grupo_snap: "Hemograma" }),
    l("u", { paquete_id: "P", cerrado: true }),
    l("c", { paquete_id: "P", cerrado: true }),
    l("g1", { grupo_snap: "G" }),
    l("g2", { grupo_snap: "G" }),
    l("z"),
  ];

  it("mueve un paquete entero, con todas sus líneas juntas", () => {
    expect(ids(moverEnPresupuesto(lineas, "unidad", "h1", "z"))).toEqual(["a", "g1", "g2", "z", "h1", "h2", "u", "c"]);
  });

  it("mueve un grupo y un suelto entre unidades", () => {
    expect(ids(moverEnPresupuesto(lineas, "unidad", "g1", "a"))).toEqual(["g1", "g2", "a", "h1", "h2", "u", "c", "z"]);
    expect(ids(moverEnPresupuesto(lineas, "unidad", "z", "a"))).toEqual(["z", "a", "h1", "h2", "u", "c", "g1", "g2"]);
  });

  it("reordena dentro del paquete: un examen o un grupo entero, sin salir del paquete", () => {
    expect(ids(moverEnPresupuesto(lineas, "parte", "c", "h1"))).toEqual(["a", "c", "h1", "h2", "u", "g1", "g2", "z"]);
    expect(ids(moverEnPresupuesto(lineas, "parte", "h1", "c"))).toEqual(["a", "u", "c", "h1", "h2", "g1", "g2", "z"]);
  });

  it("no mezcla niveles: una parte no sale de su paquete ni cae en otro", () => {
    expect(ids(moverEnPresupuesto(lineas, "parte", "u", "z"))).toEqual(ids(lineas));
    expect(ids(moverEnPresupuesto(lineas, "unidad", "u", "a"))).toEqual(ids(lineas));
  });
});
