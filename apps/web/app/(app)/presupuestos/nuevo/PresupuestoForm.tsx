"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  BadgePercent,
  GripVertical,
  Loader2,
  PackageOpen,
  Save,
  Trash2,
  UserRound,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { toHumanError } from "@labo/lib/error-messages";
import { formatBs, formatUsd, roundHalfUp } from "@labo/lib/bs-format";
import { calcularTotales } from "@labo/lib/calcular-totales";
import {
  claveBloque,
  moverEnPresupuesto,
  partesDelPaquete,
  reconstruirLineaGuardada,
  distribuirPrecioBase,
  unidadesPresupuesto,
} from "@labo/lib/presupuesto-lineas";
import type { EstadoPresupuesto } from "@labo/lib/schemas/presupuesto";
import { ExamenAutocomplete } from "@labo/ui/examenes/ExamenAutocomplete";
import {
  PacienteAutocomplete,
  type PacienteAutocompleteItem,
} from "@labo/ui/pacientes/PacienteAutocomplete";
import { StaleTasaBadge } from "@labo/ui/tasa/StaleTasaBadge";

import { apiFetch } from "@/lib/api-client";
import { aItemAutocomplete, valoresInicialesDesdeBusqueda } from "@/lib/paciente-quick-create";
import { PacienteFormDialog, type PacienteFormValues } from "@/app/(app)/pacientes/PacienteFormDialog";
import { notifyError, notifySuccess } from "@labo/ui/feedback/toast";
type PresupuestoMode = "create" | "edit";
type ModoCargaPaquete = "cerrado" | "desglosado";

interface ExamenCatalogoItem {
  id: string;
  titulo_id: string;
  nombre: string;
  precio_usd: number;
  unidad: string | null;
  activo: boolean;
}

interface PaqueteResumenItem {
  id: string;
  nombre: string;
  precio_base: number;
  examenes_count: number;
}

interface PaqueteExamenItem {
  id: string;
  nombre: string;
  precio_usd: number;
  grupo: string | null;
}

interface PresupuestoLineaForm {
  examen_id: string;
  nombre_snap: string;
  precio_snap: number;
  paquete_id: string | null;
  precio_base_snap: number;
  gananciaPctInput: string;
  cerrado: boolean;
  /** Nombre del grupo: el bloque se muestra y se cotiza como una sola fila. */
  grupo_snap: string | null;
  /** 0028 — veces que se cotiza (presupuestos para empresas). */
  cantidad: number;
}

interface PresupuestoFormInitialData {
  id: string;
  paciente_id: string | null;
  paciente_nombre_libre: string | null;
  paciente_nombre: string | null;
  paciente_apellido: string | null;
  descuento_pct: number;
  ganancia_pct: number;
  tasa_bs: number;
  toma_muestra_usd: number;
  domicilio_usd: number;
  estado: EstadoPresupuesto;
  lineas: Array<{
    examen_id: string;
    nombre_snap: string;
    precio_snap: number;
    paquete_id?: string | null;
    precio_base_snap?: number;
    ganancia_pct?: number;
    cerrado?: boolean;
    grupo_snap?: string | null;
    cantidad?: number;
  }>;
}

interface PresupuestoFormProps {
  mode: PresupuestoMode;
  initialData?: PresupuestoFormInitialData;
  initialTasa?: { tasa: number; fuente: string; scraped_at: string; stale: boolean } | null;
  /**
   * F7.2.T6 — tasa vigente al editar, para avisar si difiere de la guardada
   * (`initialData.tasa_bs`, la que de verdad se usa). No aplica al crear:
   * ahí no hay "guardada" todavía, `initialTasa` YA es la vigente.
   */
  vigenteTasa?: { tasa: number; fuente: string; scraped_at: string } | null;
  /** Valor por defecto de "Toma de muestra" (Config). Sólo aplica al crear. */
  tomaMuestraDefault?: number;
  /**
   * F7.2.T6 — ganancia con la que arranca cada línea abierta nueva (Config).
   * Aplica siempre que se agrega una línea, tanto al crear como al editar.
   */
  gananciaDefault?: number;
  onSaved?: (presupuestoId: string) => void;
  onCancelEdit?: () => void;
}

function toNumber(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function hasValue(value: string): boolean {
  return value.trim().length > 0;
}

/** Asa para arrastrar: lleva `attributes` y `listeners` juntos para que también funcione con el teclado. */
function Asa({ nombre, ...props }: { nombre: string } & Record<string, unknown>) {
  return (
    <button
      type="button"
      aria-label={`Mover ${nombre}`}
      className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:bg-muted"
      {...props}
    >
      <GripVertical className="h-4 w-4" />
    </button>
  );
}

/**
 * Un paquete, grupo o examen del presupuesto: su propio `<tbody>`, así al arrastrar un paquete
 * se mueven con él las filas de sus exámenes.
 */
function UnidadArrastrable({
  id,
  nombre,
  children,
}: {
  id: string;
  nombre: string;
  children: (asa: ReactNode) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    data: { nivel: "raiz" },
  });
  return (
    <tbody
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`divide-y divide-border ${isDragging ? "relative z-10 bg-card shadow-lg" : ""}`}
    >
      {children(<Asa nombre={nombre} {...attributes} {...listeners} />)}
    </tbody>
  );
}

/** Un grupo o examen dentro de un paquete: se reordena solo dentro de su paquete (`nivel`). */
function ParteArrastrable({
  id,
  nivel,
  nombre,
  children,
}: {
  id: string;
  nivel: string;
  nombre: string;
  children: (asa: ReactNode) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    data: { nivel },
  });
  return (
    <tr
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? "relative z-10 bg-card shadow" : ""}
    >
      {children(<Asa nombre={nombre} {...attributes} {...listeners} />)}
    </tr>
  );
}

/** Solo choca con lo del mismo nivel: un paquete entre paquetes, un examen dentro de su paquete. */
const colisionMismoNivel: CollisionDetection = (args) =>
  closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter(
      (c) => c.data.current?.nivel === args.active.data.current?.nivel,
    ),
  });

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(url, {
    ...init,
    headers: {
      accept: "application/json",
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `REQUEST_FAILED_${response.status}`);
  }

  return response.json() as Promise<T>;
}

export function PresupuestoForm({
  mode,
  initialData,
  initialTasa,
  vigenteTasa,
  tomaMuestraDefault = 0,
  gananciaDefault = 0,
  onSaved,
  onCancelEdit,
}: PresupuestoFormProps) {
  const router = useRouter();

  const [modoPaciente, setModoPaciente] = useState<"registrado" | "libre">(
    initialData?.paciente_nombre_libre ? "libre" : "registrado",
  );
  const [selectedPaciente, setSelectedPaciente] = useState<PacienteAutocompleteItem | null>(
    initialData?.paciente_id
      ? {
          id: initialData.paciente_id,
          nombre: initialData.paciente_nombre ?? "",
          apellido: initialData.paciente_apellido ?? "",
          cedula: "",
          fecha_nacimiento: "",
        }
      : null,
  );
  const [editingPaciente, setEditingPaciente] = useState(false);
  const [crearPacienteOpen, setCrearPacienteOpen] = useState(false);
  const [crearPacienteInicial, setCrearPacienteInicial] = useState<Partial<PacienteFormValues>>({});
  const [pacienteLabel, setPacienteLabel] = useState<string | null>(null);

  function abrirCrearPaciente(query: string): void {
    setCrearPacienteInicial(valoresInicialesDesdeBusqueda(query));
    setCrearPacienteOpen(true);
  }
  const [nombreLibre, setNombreLibre] = useState(initialData?.paciente_nombre_libre ?? "");
  // F8.2.T2 — al crear, "libre" deja de guardar un nombre suelto: pide los
  // datos mínimos para armar la ficha provisional (`paciente_provisional`).
  // Al editar, un presupuesto viejo con `paciente_nombre_libre` sigue
  // editándose con ese único campo: `presupuestoUpdateSchema` no acepta
  // `paciente_provisional` (F8.2.T1 sólo lo agregó al crear).
  const [libreNombre, setLibreNombre] = useState("");
  const [libreApellido, setLibreApellido] = useState("");
  const [libreTelefono, setLibreTelefono] = useState("");
  const [libreEmail, setLibreEmail] = useState("");
  const [lineas, setLineas] = useState<PresupuestoLineaForm[]>(
    initialData?.lineas.map((item) => ({
      examen_id: item.examen_id,
      nombre_snap: item.nombre_snap,
      precio_snap: item.precio_snap,
      grupo_snap: item.grupo_snap ?? null,
      cantidad: item.cantidad ?? 1,
      // `cerrado`, el reparto y la ganancia por línea se derivan de lo
      // guardado: fijarlos a mano perdía el precio pactado del paquete.
      ...reconstruirLineaGuardada(item),
    })) ?? [],
  );
  const [descuentoPct, setDescuentoPct] = useState(
    initialData ? String(initialData.descuento_pct) : "",
  );
  // Nombre de cada paquete cerrado, para rotular su % de ganancia. Al editar
  // se completa con /api/paquetes; al cargar uno nuevo, con el elegido.
  const [nombresPaquete, setNombresPaquete] = useState<Record<string, string>>({});
  // F7.2.T6 — la tasa deja de ser editable: "guardada" (edit) sale de
  // initialData.tasa_bs y nunca cambia por acción del usuario en este form;
  // "vigente" (create, o informativa al editar) sale de la última
  // registrada. tasaNum más abajo es el valor que de verdad se usa.
  // El usuario puede cambiarla sólo con "Usar tasa vigente" (edit); se persiste
  // al guardar el form, igual que el resto de los campos.
  const [tasaGuardada, setTasaGuardada] = useState<number | null>(initialData?.tasa_bs ?? null);

  // Servicios: la toma de muestra siempre se cobra y arranca con el valor de
  // Config; el domicilio es opcional y su monto sólo se pide si está marcado.
  const [tomaMuestraUsd, setTomaMuestraUsd] = useState(
    initialData ? String(initialData.toma_muestra_usd) : String(tomaMuestraDefault),
  );
  const [domicilioActivo, setDomicilioActivo] = useState(
    initialData ? initialData.domicilio_usd > 0 : false,
  );
  const [domicilioUsd, setDomicilioUsd] = useState(
    initialData && initialData.domicilio_usd > 0 ? String(initialData.domicilio_usd) : "",
  );

  const [paquetePanelOpen, setPaquetePanelOpen] = useState(false);
  const [paquetes, setPaquetes] = useState<PaqueteResumenItem[]>([]);
  const [paquetesLoading, setPaquetesLoading] = useState(false);
  const [paquetesError, setPaquetesError] = useState<string | null>(null);
  const [paqueteElegido, setPaqueteElegido] = useState<PaqueteResumenItem | null>(null);
  const [cargandoPaqueteId, setCargandoPaqueteId] = useState<string | null>(null);

  const [titulos, setTitulos] = useState<Array<{ id: string; nombre: string }>>([]);
  useEffect(() => {
    void requestJson<Array<{ id: string; nombre: string }>>("/api/examenes/titulos")
      .then(setTitulos)
      .catch(() => {});
  }, []);

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [intentoGuardar, setIntentoGuardar] = useState(false);

  const pacienteSectionRef = useRef<HTMLElement>(null);
  const examenesSectionRef = useRef<HTMLElement>(null);
  const ajustesSectionRef = useRef<HTMLElement>(null);

  const selectedExamIds = useMemo(() => lineas.map((linea) => linea.examen_id), [lineas]);

  const subtotal = useMemo(
    () => lineas.reduce((sum, linea) => sum + linea.precio_base_snap * linea.cantidad, 0),
    [lineas],
  );

  // F7.2.T6 — el modo se DERIVA de las líneas, no de un toggle: hay cerrado
  // si alguna línea es de un paquete cargado en modo cerrado; hay abierta si
  // alguna no lo es (suelta o paquete desglosado). El campo global y la
  // columna por línea se muestran según esto, no según lo que el usuario
  // haya tocado.
  const hayLineaCerrada = lineas.some((linea) => linea.cerrado);
  const hayLineaAbierta = lineas.some((linea) => !linea.cerrado);
  // Cada paquete cerrado tiene su propio % (todas sus líneas comparten el
  // valor); se edita en el cuadro de ajustes, uno por paquete.
  const paquetesCerrados = [
    ...new Map(
      lineas
        .filter((linea) => linea.cerrado && linea.paquete_id)
        .map((linea) => [linea.paquete_id!, linea.gananciaPctInput] as const),
    ),
  ].map(([id, pct]) => ({ id, pct }));
  const mostrarColumnaGanancia = hayLineaAbierta;
  // Recorre los bloques de la tabla de líneas: dónde empieza cada uno.
  let inicioBloque = 0;

  const descuentoNum = toNumber(descuentoPct);
  // F7.2.T6 — tasa de solo lectura: "guardada" al editar (nunca cambia acá),
  // la vigente al crear (no hay guardada todavía).
  const tasaNum = mode === "edit" ? (tasaGuardada ?? 0) : (initialTasa?.tasa ?? 0);
  const tasaValida = tasaNum > 0;
  const descuentoValido =
    !hasValue(descuentoPct) || (descuentoNum >= 0 && descuentoNum <= 100);
  const gananciaPorLineaValida = lineas.every(
    (linea) => !hasValue(linea.gananciaPctInput) || toNumber(linea.gananciaPctInput) >= 0,
  );
  // Cabecera: el % del primer paquete cerrado (sólo informativo, cada línea
  // guarda el suyo).
  const gananciaCabecera = toNumber(paquetesCerrados[0]?.pct ?? "0");

  const tomaMuestraNum = toNumber(tomaMuestraUsd);
  const domicilioNum = domicilioActivo ? toNumber(domicilioUsd) : 0;
  const tomaMuestraValida = !hasValue(tomaMuestraUsd) || tomaMuestraNum >= 0;
  const domicilioValido = !domicilioActivo || (!hasValue(domicilioUsd) || domicilioNum >= 0);
  const serviciosUsd = tomaMuestraNum + domicilioNum;

  const totals = useMemo(() => {
    if (!tasaValida || lineas.length === 0) return null;
    return calcularTotales({
      descuentoPct: descuentoNum,
      gananciaPct: 0,
      tasa: tasaNum,
      serviciosUsd,
      // Toda línea manda su %: la cerrada el de su paquete, la abierta el suyo.
      lineas: lineas.map((linea) => ({
        precioBase: linea.precio_base_snap,
        gananciaPct: toNumber(linea.gananciaPctInput),
        bloque: claveBloque(linea),
        cantidad: linea.cantidad,
      })),
    });
  }, [lineas, descuentoNum, tasaNum, tasaValida, serviciosUsd]);

  // Fila "Ganancia" del resumen, ANTES del descuento (que se muestra aparte):
  // cada línea aporta precio base × su % (el del paquete si es cerrada). Así
  // Subtotal + Ganancia + servicios cierra con el total.
  const gananciaMontoTotal = useMemo(
    () =>
      roundHalfUp(
        lineas.reduce(
          (sum, linea) =>
            sum + (linea.precio_base_snap * toNumber(linea.gananciaPctInput) * linea.cantidad) / 100,
          0,
        ),
        2,
      ),
    [lineas],
  );
  const pctsPaquete = [...new Set(paquetesCerrados.map((p) => toNumber(p.pct)))];
  const etiquetaPaquete =
    pctsPaquete.length === 1 ? `${pctsPaquete[0]}% del paquete` : "% por paquete";
  const gananciaEtiqueta =
    hayLineaCerrada && hayLineaAbierta
      ? `Ganancia (${etiquetaPaquete} + por línea)`
      : hayLineaCerrada
        ? `Ganancia (${etiquetaPaquete})`
        : "Ganancia (por línea)";

  const libreNombreOk =
    mode === "create"
      ? libreNombre.trim().length > 0 && libreApellido.trim().length > 0
      : nombreLibre.trim().length > 0;
  const libreContactoOk = mode !== "create" || hasValue(libreTelefono) || hasValue(libreEmail);
  const pacienteOk =
    (modoPaciente === "registrado" && Boolean(selectedPaciente?.id)) ||
    (modoPaciente === "libre" && libreNombreOk && libreContactoOk);
  const canSubmit =
    pacienteOk &&
    lineas.length > 0 &&
    descuentoValido &&
    gananciaPorLineaValida &&
    tomaMuestraValida &&
    domicilioValido &&
    tasaValida;

  const faltantes = useMemo(() => {
    const items: string[] = [];
    if (modoPaciente === "registrado" && !selectedPaciente?.id) {
      items.push("Falta elegir paciente");
    } else if (modoPaciente === "libre") {
      if (!libreNombreOk) items.push("Falta elegir paciente");
      else if (!libreContactoOk) items.push("Falta teléfono o email");
    }
    if (lineas.length === 0) items.push("Agrega al menos un examen");
    if (!descuentoValido) items.push("El descuento debe estar entre 0 y 100");
    if (!gananciaPorLineaValida) items.push("La ganancia por línea no puede ser negativa");
    if (!tomaMuestraValida) items.push("La toma de muestra no puede ser negativa");
    if (!domicilioValido) items.push("El servicio a domicilio no puede ser negativo");
    if (!tasaValida) items.push("No hay tasa registrada — cargala en Configuración");
    return items;
  }, [
    modoPaciente,
    selectedPaciente,
    libreNombreOk,
    libreContactoOk,
    lineas.length,
    descuentoValido,
    gananciaPorLineaValida,
    tomaMuestraValida,
    domicilioValido,
    tasaValida,
  ]);

  useEffect(() => {
    if (!paquetePanelOpen) {
      setPaqueteElegido(null);
      setPaquetesError(null);
      setPaquetesLoading(false);
      return;
    }

    const controller = new AbortController();
    void (async () => {
      try {
        setPaquetesLoading(true);
        setPaquetesError(null);
        const payload = await requestJson<PaqueteResumenItem[]>("/api/paquetes", {
          signal: controller.signal,
        });
        setPaquetes(payload);
      } catch (error) {
        if (controller.signal.aborted) return;
        setPaquetesError(toHumanError(error));
      } finally {
        if (!controller.signal.aborted) setPaquetesLoading(false);
      }
    })();

    return () => controller.abort();
  }, [paquetePanelOpen]);

  function addExamen(examen: ExamenCatalogoItem): void {
    setLineas((current) => {
      if (current.some((linea) => linea.examen_id === examen.id)) return current;
      return [
        ...current,
        {
          examen_id: examen.id,
          nombre_snap: examen.nombre,
          precio_snap: examen.precio_usd,
          paquete_id: null,
          grupo_snap: null,
          precio_base_snap: examen.precio_usd,
          // F7.2.T6 — modo abierto: arranca con el default de Config,
          // editable por línea de acá en adelante.
          gananciaPctInput: String(gananciaDefault),
          cerrado: false,
          cantidad: 1,
        },
      ];
    });
  }

  /**
   * Agrega un grupo completo (p. ej. Hemograma) como una sola fila: el
   * presupuesto muestra el nombre y el precio, y la orden recibe cada examen
   * para cargar sus resultados. Los exámenes que ya están no se duplican.
   */
  async function addGrupo(tituloId: string): Promise<void> {
    const titulo = titulos.find((t) => t.id === tituloId);
    if (!titulo) return;
    try {
      setMessage(null);
      const examenes = await requestJson<ExamenCatalogoItem[]>(
        `/api/examenes?titulo_id=${encodeURIComponent(titulo.id)}`,
      );
      const presentes = new Set(lineas.map((linea) => linea.examen_id));
      const nuevos = examenes.filter((examen) => !presentes.has(examen.id));
      if (nuevos.length === 0) {
        setMessage(`Los exámenes de "${titulo.nombre}" ya están en el presupuesto.`);
        return;
      }
      setLineas((current) => [
        ...current,
        ...nuevos.map((examen) => ({
          examen_id: examen.id,
          nombre_snap: examen.nombre,
          precio_snap: Number(examen.precio_usd),
          paquete_id: null,
          grupo_snap: titulo.nombre,
          precio_base_snap: Number(examen.precio_usd),
          gananciaPctInput: String(gananciaDefault),
          cerrado: false,
          cantidad: 1,
        })),
      ]);
    } catch (error) {
      setMessage(toHumanError(error));
    }
  }

  function incorporarPaquete(
    paquete: PaqueteResumenItem,
    nuevas: PresupuestoLineaForm[],
  ): void {
    const idsNuevos = new Set(nuevas.map((linea) => linea.examen_id));
    const conflicto = lineas.find(
      (linea) =>
        linea.paquete_id !== null &&
        linea.paquete_id !== paquete.id &&
        idsNuevos.has(linea.examen_id),
    );

    if (conflicto) {
      setMessage(
        `"${conflicto.nombre_snap}" ya forma parte de otro paquete cargado. Quita ese paquete primero si quieres cambiar de modalidad.`,
      );
      return;
    }

    setLineas((current) => {
      const sinCopiasSueltas = current.filter(
        (linea) => !(linea.paquete_id === null && idsNuevos.has(linea.examen_id)),
      );
      return [...sinCopiasSueltas, ...nuevas];
    });
    setMessage(null);
    setPaquetePanelOpen(false);
    setPaqueteElegido(null);
  }

  async function cargarPaqueteElegido(modo: ModoCargaPaquete): Promise<void> {
    const paquete = paqueteElegido;
    if (!paquete || cargandoPaqueteId) return;

    try {
      setCargandoPaqueteId(paquete.id);
      setMessage(null);

      const examenes = await requestJson<PaqueteExamenItem[]>(
        `/api/paquetes/${paquete.id}/examenes`,
      );

      if (examenes.length === 0) {
        setMessage(`El paquete "${paquete.nombre}" no tiene exámenes activos para cargar.`);
        return;
      }

      const precios = examenes.map((examen) => Number(examen.precio_usd));
      const bases =
        modo === "cerrado"
          ? distribuirPrecioBase(Number(paquete.precio_base), precios)
          : precios;

      setNombresPaquete((current) => ({ ...current, [paquete.id]: paquete.nombre }));
      incorporarPaquete(
        paquete,
        examenes.map((examen, index) => ({
          examen_id: examen.id,
          nombre_snap: examen.nombre,
          precio_snap: precios[index],
          paquete_id: paquete.id,
          grupo_snap: examen.grupo,
          precio_base_snap: bases[index],
          // Cerrado: el % es del paquete (se edita en ajustes); desglosado:
          // por línea. Ambos arrancan con el default de Config.
          gananciaPctInput: String(gananciaDefault),
          cerrado: modo === "cerrado",
          cantidad: 1,
        })),
      );
    } catch (error) {
      setMessage(toHumanError(error));
    } finally {
      setCargandoPaqueteId(null);
    }
  }

  // Un bloque de grupo son `size` líneas consecutivas desde `start`.
  function updateBloque(
    start: number,
    size: number,
    patch: (linea: PresupuestoLineaForm, offset: number) => Partial<PresupuestoLineaForm>,
  ): void {
    setLineas((current) =>
      current.map((linea, index) =>
        index >= start && index < start + size
          ? { ...linea, ...patch(linea, index - start) }
          : linea,
      ),
    );
  }

  /** El precio del grupo se reparte entre sus exámenes en proporción al catálogo. */
  function setPrecioGrupo(start: number, size: number, total: number): void {
    if (!(total >= 0)) return;
    const partes = distribuirPrecioBase(
      total,
      lineas.slice(start, start + size).map((linea) => linea.precio_snap),
    );
    updateBloque(start, size, (_, offset) => ({ precio_base_snap: partes[offset]! }));
  }

  function removeBloque(start: number, size: number): void {
    setLineas((current) => current.filter((_, index) => index < start || index >= start + size));
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Los ids son `u:<examen>` (paquete, grupo o examen) y `s:<examen>` (parte de un paquete),
  // con el primer examen de cada uno.
  function onDragEnd({ active, over }: DragEndEvent): void {
    if (!over || active.id === over.id) return;
    const nivel = active.data.current?.nivel === "raiz" ? "unidad" : "parte";
    setLineas((current) =>
      moverEnPresupuesto(current, nivel, String(active.id).slice(2), String(over.id).slice(2)),
    );
  }

  const unidades = unidadesPresupuesto(lineas);

  function sumaBase(start: number, size: number): number {
    return lineas.slice(start, start + size).reduce((sum, l) => sum + l.precio_base_snap, 0);
  }

  function precioFinal(start: number, size: number): string {
    const finales = totals?.lineas?.slice(start, start + size);
    if (!finales || finales.length !== size) return "—";
    return formatUsd(finales.reduce((sum, l) => sum + l.precioFinal, 0));
  }

  function celdaCantidad(start: number, size: number, linea: PresupuestoLineaForm): ReactNode {
    return (
      <td className="px-4 py-3">
        <input
          type="number"
          min={1}
          step={1}
          defaultValue={linea.cantidad}
          onChange={(event) => {
            const cantidad = Math.trunc(Number(event.target.value));
            if (cantidad >= 1 && cantidad <= 10000) {
              updateBloque(start, size, () => ({ cantidad }));
            }
          }}
          onBlur={(event) => {
            event.target.value = String(linea.cantidad);
          }}
          aria-label={`Cantidad de ${linea.grupo_snap ?? linea.nombre_snap}`}
          className="h-9 w-20 rounded-md border border-input bg-background px-2 text-sm"
        />
      </td>
    );
  }

  /** Precio de un paquete cerrado o un grupo: se reparte entre sus exámenes al salir del campo. */
  function inputPrecio(start: number, size: number, label: string): ReactNode {
    const total = sumaBase(start, size);
    return (
      <input
        // Se confirma al salir del campo: repartir en cada tecla pisaría lo que se está escribiendo.
        key={total.toFixed(2)}
        type="number"
        min={0}
        step="0.01"
        defaultValue={total.toFixed(2)}
        onBlur={(event) => setPrecioGrupo(start, size, toNumber(event.target.value))}
        aria-label={label}
        className="h-9 w-28 rounded-md border border-input bg-background px-2 text-sm"
      />
    );
  }

  function inputGanancia(start: number, size: number, nombre: string): ReactNode {
    const valor = lineas[start]?.gananciaPctInput ?? "";
    const invalida = hasValue(valor) && toNumber(valor) < 0;
    return (
      <input
        type="number"
        min={0}
        step="0.01"
        value={valor}
        onChange={(event) =>
          updateBloque(start, size, () => ({ gananciaPctInput: event.target.value }))
        }
        placeholder="0"
        aria-label={`Ganancia % de ${nombre}`}
        className={`h-9 w-24 rounded-md border bg-background px-2 text-sm ${
          invalida ? "border-destructive text-destructive" : "border-input"
        }`}
      />
    );
  }

  function botonQuitar(onClick: () => void, label: string, icono?: "x"): ReactNode {
    const Icono = icono === "x" ? X : Trash2;
    return (
      <Button type="button" variant="ghost" size="sm" onClick={onClick} title={label} aria-label={label}>
        <Icono className="h-4 w-4" />
      </Button>
    );
  }

  function setGananciaPaquete(paqueteId: string, value: string): void {
    setLineas((current) =>
      current.map((linea) =>
        linea.cerrado && linea.paquete_id === paqueteId
          ? { ...linea, gananciaPctInput: value }
          : linea,
      ),
    );
  }

  // Al editar, los nombres de los paquetes guardados (cerrados y desglosados).
  useEffect(() => {
    if (!initialData?.lineas.some((linea) => linea.paquete_id)) return;
    void requestJson<PaqueteResumenItem[]>("/api/paquetes")
      .then((items) =>
        setNombresPaquete((current) => ({
          ...Object.fromEntries(items.map((p) => [p.id, p.nombre])),
          ...current,
        })),
      )
      .catch(() => {});
  }, [initialData]);

  async function submit(): Promise<void> {
    setIntentoGuardar(true);

    if (!canSubmit) {
      const target = !pacienteOk
        ? pacienteSectionRef.current
        : lineas.length === 0
          ? examenesSectionRef.current
          : ajustesSectionRef.current;
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    // Un presupuesto ya enviado se sirve en vivo: el enlace del paciente
    // pasa a mostrar la versión nueva. El PDF viejo queda en el historial.
    if (
      mode === "edit" &&
      initialData?.estado === "Enviado" &&
      !window.confirm(
        "Este presupuesto ya fue enviado. Si lo guardas, el enlace del paciente mostrará la versión nueva (la anterior queda en el historial). ¿Guardar los cambios?",
      )
    ) {
      return;
    }

    try {
      setSaving(true);
      setMessage(null);

      const payload = {
        paciente_id: modoPaciente === "registrado" ? selectedPaciente?.id : undefined,
        paciente_nombre_libre:
          modoPaciente === "libre" && mode === "edit" ? nombreLibre.trim() : undefined,
        paciente_provisional:
          modoPaciente === "libre" && mode === "create"
            ? {
                nombre: libreNombre.trim(),
                apellido: libreApellido.trim(),
                telefono: hasValue(libreTelefono) ? libreTelefono.trim() : undefined,
                email: hasValue(libreEmail) ? libreEmail.trim() : undefined,
              }
            : undefined,
        descuento_pct: descuentoNum,
        ganancia_pct: gananciaCabecera,
        tasa_bs: tasaNum,
        toma_muestra_usd: tomaMuestraNum,
        // Desmarcar el check manda 0: es lo que lo saca del PDF y del total.
        domicilio_usd: domicilioNum,
        examenes: lineas.map((linea) => ({
          examen_id: linea.examen_id,
          ...(linea.paquete_id ? { paquete_id: linea.paquete_id } : {}),
          ...(linea.grupo_snap ? { grupo: linea.grupo_snap } : {}),
          precio_base_snap: linea.precio_base_snap,
          cerrado: linea.cerrado,
          // Cerrada: el % de su paquete; abierta: el suyo.
          ganancia_pct: toNumber(linea.gananciaPctInput),
          cantidad: linea.cantidad,
        })),
      };

      const response = await requestJson<{ id: string }>(
        mode === "create" ? "/api/presupuestos" : `/api/presupuestos/${initialData!.id}`,
        {
          method: mode === "create" ? "POST" : "PATCH",
          body: JSON.stringify(payload),
        },
      );

      notifySuccess(mode === "create" ? "Presupuesto guardado." : "Presupuesto actualizado.");
      if (onSaved) {
        onSaved(response.id);
        return;
      }

      router.push(`/presupuestos/${response.id}`);
      router.refresh();
    } catch (error) {
      setMessage(toHumanError(error));
      notifyError(error);
    } finally {
      setSaving(false);
    }
  }

  const patientSummary = selectedPaciente;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <Link
          href={mode === "create" ? "/presupuestos" : `/presupuestos/${initialData?.id ?? ""}`}
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Volver
        </Link>

        <div className="rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
          Estado: <span className="text-foreground">{initialData?.estado ?? "Borrador"}</span>
        </div>
      </div>

      {message ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {message}
        </p>
      ) : null}

      <section
        ref={pacienteSectionRef}
        className={`grid gap-6 rounded-2xl border bg-card p-6 shadow-sm ${
          intentoGuardar && !pacienteOk ? "border-destructive" : "border-border"
        }`}
      >
        <div>
          <h2 className="text-lg font-semibold">Paciente</h2>
          <p className="text-sm text-muted-foreground">
            Usa una ficha registrada o un nombre libre para una cotización rápida.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
          <button
            type="button"
            onClick={() => setModoPaciente("registrado")}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
              modoPaciente === "registrado"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Paciente registrado
          </button>
          <button
            type="button"
            onClick={() => setModoPaciente("libre")}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
              modoPaciente === "libre"
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Nombre libre
          </button>
        </div>

        {modoPaciente === "registrado" ? (
          <div className="space-y-3">
            {patientSummary && !editingPaciente ? (
              <div className="flex items-center gap-3 rounded-xl border border-border bg-background/70 px-4 py-3">
                <UserRound className="h-4 w-4 text-muted-foreground" />
                <div className="flex-1">
                  <p className="text-sm font-medium text-foreground">
                    {patientSummary.nombre} {patientSummary.apellido}
                  </p>
                  {patientSummary.cedula ? (
                    <p className="text-xs text-muted-foreground">{patientSummary.cedula}</p>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSelectedPaciente(null);
                    setEditingPaciente(true);
                  }}
                >
                  Cambiar
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                <label className="text-sm font-medium">Buscar paciente</label>
                <PacienteAutocomplete
                  onSelect={(paciente) => {
                    setSelectedPaciente(paciente);
                    setEditingPaciente(false);
                  }}
                  onCreate={abrirCrearPaciente}
                  selectedLabel={pacienteLabel}
                  placeholder="Buscar por nombre, apellido o cédula"
                />
                <p className="text-xs text-muted-foreground">
                  ¿Paciente nuevo?{" "}
                  <button
                    type="button"
                    className="font-medium text-primary underline-offset-2 hover:underline"
                    onClick={() => abrirCrearPaciente("")}
                  >
                    Crearlo sin salir de aquí
                  </button>
                </p>
                {selectedPaciente ? (
                  <p className="text-xs text-muted-foreground">
                    Seleccionado: {selectedPaciente.nombre} {selectedPaciente.apellido}
                    {selectedPaciente.cedula ? ` · ${selectedPaciente.cedula}` : ""}
                  </p>
                ) : null}
              </div>
            )}
          </div>
        ) : mode === "create" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-2 text-sm font-medium">
              <span>Nombre</span>
              <input
                value={libreNombre}
                onChange={(event) => setLibreNombre(event.target.value)}
                placeholder="Ej: Juan"
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
              />
            </label>
            <label className="space-y-2 text-sm font-medium">
              <span>Apellido</span>
              <input
                value={libreApellido}
                onChange={(event) => setLibreApellido(event.target.value)}
                placeholder="Ej: Pérez"
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
              />
            </label>
            <label className="space-y-2 text-sm font-medium">
              <span>Teléfono</span>
              <input
                value={libreTelefono}
                onChange={(event) => setLibreTelefono(event.target.value)}
                placeholder="Ej: 04121234567"
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
              />
            </label>
            <label className="space-y-2 text-sm font-medium">
              <span>Email</span>
              <input
                type="email"
                value={libreEmail}
                onChange={(event) => setLibreEmail(event.target.value)}
                placeholder="Ej: juan@correo.com"
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
              />
            </label>
            {intentoGuardar && !libreNombreOk ? (
              <p className="text-xs text-destructive sm:col-span-2">
                Falta el nombre o el apellido del paciente.
              </p>
            ) : null}
            <p
              className={`text-xs sm:col-span-2 ${
                intentoGuardar && !libreContactoOk ? "text-destructive" : "text-muted-foreground"
              }`}
            >
              Indica al menos un teléfono o un email para poder enviarle el presupuesto.
            </p>
          </div>
        ) : (
          <label className="space-y-2 text-sm font-medium">
            <span>Nombre del paciente</span>
            <input
              value={nombreLibre}
              onChange={(event) => setNombreLibre(event.target.value)}
              placeholder="Ej: Juan Pérez"
              className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
            />
          </label>
        )}
      </section>

      <section ref={examenesSectionRef} className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="flex flex-col gap-3 border-b border-border pb-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-lg font-semibold">Exámenes del presupuesto</h2>
            <p className="text-sm text-muted-foreground">
              Agrega exámenes individuales o carga un paquete en modo cerrado o desglosado.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPaquetePanelOpen((open) => !open)}
            >
              <PackageOpen className="h-4 w-4" />
              Cargar paquete
            </Button>
          </div>
        </div>

        {paquetePanelOpen ? (
          <div className="mt-4 rounded-xl border border-border bg-background/60 p-4">
            <p className="text-sm font-medium text-foreground">
              Elige un paquete y después el modo de carga
            </p>

            {paquetesLoading ? (
              <p className="mt-2 text-xs text-muted-foreground">Cargando paquetes…</p>
            ) : null}
            {paquetesError ? (
              <p className="mt-2 text-xs text-destructive">{paquetesError}</p>
            ) : null}
            {!paquetesLoading && !paquetesError && paquetes.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Todavía no hay paquetes creados.
              </p>
            ) : null}

            <ul className="mt-3 space-y-2">
              {paquetes.map((paquete) => {
                const elegido = paqueteElegido?.id === paquete.id;
                const cargando = cargandoPaqueteId === paquete.id;
                const precioBase = Number(paquete.precio_base);

                return (
                  <li
                    key={paquete.id}
                    className={`rounded-lg border px-4 py-3 transition ${
                      elegido ? "border-primary/50 bg-primary/5" : "border-border"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setPaqueteElegido(elegido ? null : paquete)}
                      disabled={Boolean(cargandoPaqueteId)}
                      className="flex w-full items-center justify-between gap-3 text-left"
                    >
                      <span>
                        <span className="text-sm font-medium text-foreground">
                          {paquete.nombre}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {paquete.examenes_count}{" "}
                          {paquete.examenes_count === 1 ? "examen" : "exámenes"} · Base{" "}
                          {formatUsd(precioBase)}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs font-medium text-primary">
                        {elegido ? "Elige el modo" : "Seleccionar"}
                      </span>
                    </button>

                    {elegido ? (
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => void cargarPaqueteElegido("cerrado")}
                          disabled={cargando}
                        >
                          {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                          Modo A · Cerrado ({formatUsd(precioBase)})
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void cargarPaqueteElegido("desglosado")}
                          disabled={cargando}
                        >
                          Modo B · Desglosado ({paquete.examenes_count})
                        </Button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <div className="mt-4 space-y-2">
          <label className="text-sm font-medium">Agregar examen individual</label>
          <ExamenAutocomplete
            onSelect={addExamen}
            selectedIds={selectedExamIds}
            autoFocusOnSelect
            placeholder="Busca por nombre del examen"
          />
          <p className="text-xs text-muted-foreground">
            Busca y agrega con Enter o clic; el campo recupera el foco para seguir cargando.
          </p>
        </div>

        <div className="mt-4 space-y-2">
          <label htmlFor="agregar-grupo" className="text-sm font-medium">
            Agregar grupo completo
          </label>
          <select
            id="agregar-grupo"
            value=""
            onChange={(event) => void addGrupo(event.target.value)}
            className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">Elige un grupo (p. ej. Hemograma)…</option>
            {titulos.map((titulo) => (
              <option key={titulo.id} value={titulo.id}>
                {titulo.nombre}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">
            Se cotiza como una sola fila; al cargar resultados aparecen todos sus exámenes.
          </p>
        </div>

        <DndContext
          sensors={sensors}
          collisionDetection={colisionMismoNivel}
          onDragEnd={onDragEnd}
        >
          <div className="mt-6 overflow-x-auto rounded-xl border border-border">
            <table className="min-w-full divide-y divide-border text-sm">
              <thead className="bg-muted/40 text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Examen</th>
                  <th className="px-4 py-3 font-medium">Origen</th>
                  <th className="px-4 py-3 font-medium">Cant.</th>
                  <th className="px-4 py-3 font-medium">Precio base USD</th>
                  {mostrarColumnaGanancia ? (
                    <th className="px-4 py-3 font-medium">Ganancia %</th>
                  ) : null}
                  <th className="px-4 py-3 text-right font-medium">Precio final USD</th>
                  <th className="px-4 py-3 text-right font-medium">Acción</th>
                </tr>
              </thead>
              {lineas.length === 0 ? (
                <tbody>
                  <tr>
                    <td
                      colSpan={mostrarColumnaGanancia ? 7 : 6}
                      className="px-4 py-8 text-center text-sm text-muted-foreground"
                    >
                      Todavía no agregaste exámenes. Usa el buscador o carga un paquete.
                    </td>
                  </tr>
                </tbody>
              ) : (
                <SortableContext
                  items={unidades.map((u) => `u:${u[0]!.examen_id}`)}
                  strategy={verticalListSortingStrategy}
                >
                  {unidades.map((unidad) => {
                    const index = inicioBloque;
                    inicioBloque += unidad.length;
                    const linea = unidad[0]!;
                    const size = unidad.length;
                    const id = `u:${linea.examen_id}`;

                    // Paquete (cerrado o desglosado): una fila con su nombre y
                    // precio, y debajo cada grupo o examen que lo compone, que se
                    // puede quitar o reordenar dentro del paquete.
                    if (linea.paquete_id) {
                      const nombre = nombresPaquete[linea.paquete_id] ?? "Paquete";
                      const cerrado = linea.cerrado;
                      const partes = partesDelPaquete(unidad);
                      let inicioParte = index;
                      return (
                        <UnidadArrastrable key={id} id={id} nombre={nombre}>
                          {(asa) => (
                            <>
                              <tr className="bg-muted/20">
                                <td className="px-4 py-3 font-medium text-foreground">
                                  <div className="flex items-center gap-2">
                                    {asa}
                                    {nombre}
                                  </div>
                                </td>
                                <td className="px-4 py-3">
                                  <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                                    <PackageOpen className="h-3 w-3" />
                                    {cerrado ? "Paquete cerrado" : "Paquete desglosado"} · {size}{" "}
                                    {size === 1 ? "examen" : "exámenes"}
                                  </span>
                                </td>
                                {celdaCantidad(index, size, linea)}
                                <td className="px-4 py-3 font-mono text-muted-foreground">
                                  {cerrado
                                    ? inputPrecio(index, size, `Precio del paquete ${nombre}`)
                                    : formatUsd(sumaBase(index, size))}
                                </td>
                                {mostrarColumnaGanancia ? (
                                  <td className="px-4 py-3">
                                    {cerrado ? (
                                      <span className="text-xs text-muted-foreground">
                                        {toNumber(linea.gananciaPctInput)}% (paquete)
                                      </span>
                                    ) : null}
                                  </td>
                                ) : null}
                                <td className="px-4 py-3 text-right font-mono text-foreground">
                                  {precioFinal(index, size)}
                                </td>
                                <td className="px-4 py-3 text-right">
                                  {botonQuitar(() => removeBloque(index, size), `Quitar el paquete ${nombre} completo`)}
                                </td>
                              </tr>
                              <SortableContext
                                items={partes.map((p) => `s:${p[0]!.examen_id}`)}
                                strategy={verticalListSortingStrategy}
                              >
                                {partes.map((parte) => {
                                  const pIndex = inicioParte;
                                  inicioParte += parte.length;
                                  const pLinea = parte[0]!;
                                  const pSize = parte.length;
                                  const pNombre = pLinea.grupo_snap ?? pLinea.nombre_snap;
                                  return (
                                    <ParteArrastrable
                                      key={`s:${pLinea.examen_id}`}
                                      id={`s:${pLinea.examen_id}`}
                                      nivel={id}
                                      nombre={pNombre}
                                    >
                                      {(asaParte) => (
                                        <>
                                          <td className="py-2 pl-10 pr-4 text-foreground">
                                            <div className="flex items-center gap-2">
                                              {asaParte}
                                              <span>
                                                {pNombre}
                                                {pLinea.grupo_snap ? (
                                                  <span className="block text-xs text-muted-foreground">
                                                    {parte.map((l) => l.nombre_snap).join(", ")}
                                                  </span>
                                                ) : null}
                                              </span>
                                            </div>
                                          </td>
                                          <td className="px-4 py-2 text-xs text-muted-foreground">
                                            {pLinea.grupo_snap
                                              ? `Grupo · ${pSize} ${pSize === 1 ? "examen" : "exámenes"}`
                                              : null}
                                          </td>
                                          <td className="px-4 py-2" />
                                          <td className="px-4 py-2 font-mono text-muted-foreground">
                                            {!cerrado && pLinea.grupo_snap
                                              ? inputPrecio(pIndex, pSize, `Precio del grupo ${pNombre}`)
                                              : formatUsd(sumaBase(pIndex, pSize))}
                                          </td>
                                          {mostrarColumnaGanancia ? (
                                            <td className="px-4 py-2">
                                              {cerrado ? null : inputGanancia(pIndex, pSize, pNombre)}
                                            </td>
                                          ) : null}
                                          <td className="px-4 py-2 text-right font-mono text-muted-foreground">
                                            {precioFinal(pIndex, pSize)}
                                          </td>
                                          <td className="px-4 py-2 text-right">
                                            {botonQuitar(
                                              () => removeBloque(pIndex, pSize),
                                              `Quitar ${pNombre} del paquete`,
                                              "x",
                                            )}
                                          </td>
                                        </>
                                      )}
                                    </ParteArrastrable>
                                  );
                                })}
                              </SortableContext>
                            </>
                          )}
                        </UnidadArrastrable>
                      );
                    }

                    // Grupo suelto (una fila con su precio editable) o examen individual.
                    const nombre = linea.grupo_snap ?? linea.nombre_snap;
                    return (
                      <UnidadArrastrable key={id} id={id} nombre={nombre}>
                        {(asa) => (
                          <tr>
                            <td className="px-4 py-3 font-medium text-foreground">
                              <div className="flex items-center gap-2">
                                {asa}
                                <span>
                                  {nombre}
                                  {linea.grupo_snap ? (
                                    <span className="block text-xs font-normal text-muted-foreground">
                                      {unidad.map((l) => l.nombre_snap).join(", ")}
                                    </span>
                                  ) : null}
                                </span>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              {linea.grupo_snap ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                                  <PackageOpen className="h-3 w-3" />
                                  Grupo · {size} {size === 1 ? "examen" : "exámenes"}
                                </span>
                              ) : (
                                <span className="text-xs text-muted-foreground">Individual</span>
                              )}
                            </td>
                            {celdaCantidad(index, size, linea)}
                            <td className="px-4 py-3 font-mono text-muted-foreground">
                              {linea.grupo_snap
                                ? inputPrecio(index, size, `Precio del grupo ${nombre}`)
                                : formatUsd(linea.precio_base_snap)}
                            </td>
                            {mostrarColumnaGanancia ? (
                              <td className="px-4 py-3">{inputGanancia(index, size, nombre)}</td>
                            ) : null}
                            <td className="px-4 py-3 text-right font-mono text-foreground">
                              {precioFinal(index, size)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {botonQuitar(() => removeBloque(index, size), `Quitar ${nombre}`)}
                            </td>
                          </tr>
                        )}
                      </UnidadArrastrable>
                    );
                  })}
                </SortableContext>
              )}
            </table>
          </div>
        </DndContext>
        {lineas.length > 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Arrastra con <GripVertical className="inline h-3 w-3" /> para cambiar el orden: así sale
            en el PDF y en los resultados. Si quitas un examen de un paquete cerrado, su parte del
            precio se descuenta del paquete.
          </p>
        ) : null}
      </section>

      <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold text-foreground">Servicios</h2>
          <p className="text-xs text-muted-foreground">
            Se cobran aparte de los exámenes: no les aplica el descuento ni la ganancia.
          </p>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="space-y-2 text-sm font-medium">
            <span>Toma de muestra (USD)</span>
            <input
              type="number"
              min={0}
              step="0.01"
              value={tomaMuestraUsd}
              onChange={(event) => setTomaMuestraUsd(event.target.value)}
              placeholder="0.00"
              className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
            />
            {!tomaMuestraValida ? (
              <span className="text-xs text-destructive">No puede ser negativa.</span>
            ) : null}
          </label>

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={domicilioActivo}
                onChange={(event) => {
                  const activo = event.target.checked;
                  setDomicilioActivo(activo);
                  if (!activo) setDomicilioUsd("");
                }}
                className="h-4 w-4 rounded border-input"
              />
              Servicio a domicilio
            </label>

            {domicilioActivo ? (
              <>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={domicilioUsd}
                  onChange={(event) => setDomicilioUsd(event.target.value)}
                  placeholder="0.00"
                  aria-label="Monto del servicio a domicilio en USD"
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                />
                {!domicilioValido ? (
                  <span className="text-xs text-destructive">No puede ser negativo.</span>
                ) : null}
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                Marcalo si la muestra se toma en el domicilio del paciente.
              </p>
            )}
          </div>
        </div>
      </section>

      <section ref={ajustesSectionRef} className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-2 text-sm font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <BadgePercent className="h-4 w-4 text-muted-foreground" />
                  Descuento %
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={descuentoPct}
                  onChange={(event) => setDescuentoPct(event.target.value)}
                  placeholder="0"
                  className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                />
                {!descuentoValido ? (
                  <span className="text-xs text-destructive">Debe estar entre 0 y 100.</span>
                ) : null}
              </label>

              <div className="space-y-2 text-sm font-medium">
                <span className="inline-flex items-center gap-1.5">
                  Tasa Bs
                  <StaleTasaBadge />
                </span>
                {/* F7.2.T6 — de sólo lectura: se cambia desde Configuración,
                    no acá. "Guardada" es la que de verdad se usa al editar;
                    si la vigente difiere, se avisa sin tocar la guardada. */}
                {tasaValida ? (
                  <div className="flex h-11 w-full items-center justify-between rounded-md border border-input bg-muted/30 px-3 text-sm">
                    <span className="font-mono tabular-nums text-foreground">
                      {tasaNum.toFixed(2)} Bs/USD
                    </span>
                    {mode === "create" && initialTasa ? (
                      <span className="text-xs capitalize text-muted-foreground">
                        {initialTasa.fuente}
                      </span>
                    ) : mode === "edit" ? (
                      <span className="text-xs text-muted-foreground">
                        {tasaNum !== initialData?.tasa_bs ? "vigente (sin guardar)" : "guardada"}
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex h-11 w-full items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 text-xs text-destructive">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      No hay tasa registrada.{" "}
                      <Link href="/config?tab=tasa" className="font-medium underline">
                        Cargala en Configuración
                      </Link>
                      .
                    </span>
                  </div>
                )}
                {mode === "edit" && vigenteTasa && vigenteTasa.tasa !== tasaNum ? (
                  <div className="space-y-1.5 text-xs text-amber-700">
                    <p className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        La tasa vigente es {vigenteTasa.tasa.toFixed(2)} Bs/USD ({vigenteTasa.fuente}
                        ). Este presupuesto mantiene la que tenía guardada.
                      </span>
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => setTasaGuardada(vigenteTasa.tasa)}
                    >
                      Usar tasa vigente
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>

            {paquetesCerrados.map((paquete, i) => {
              const invalida = hasValue(paquete.pct) && toNumber(paquete.pct) < 0;
              const nombre = nombresPaquete[paquete.id] ?? `Paquete ${i + 1}`;
              return (
                <label key={paquete.id} className="block max-w-xs space-y-2 text-sm font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <BadgePercent className="h-4 w-4 text-muted-foreground" />
                    Ganancia % — {nombre}
                  </span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={paquete.pct}
                    onChange={(event) => setGananciaPaquete(paquete.id, event.target.value)}
                    placeholder="0"
                    aria-label={`Ganancia % del paquete ${nombre}`}
                    className={`h-11 w-full rounded-md border bg-background px-3 text-sm ${
                      invalida ? "border-destructive text-destructive" : "border-input"
                    }`}
                  />
                  {invalida ? (
                    <span className="text-xs text-destructive">No puede ser negativa.</span>
                  ) : null}
                </label>
              );
            })}
            {paquetesCerrados.length > 0 ? (
              <p className="max-w-xs text-xs text-muted-foreground">
                Cada paquete cerrado lleva su propio % sobre su precio base. Los exámenes sueltos
                usan su propia columna.
              </p>
            ) : null}
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-border bg-background/60 p-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                Resumen en vivo
              </p>
            </div>
            <div className="mt-4 space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Subtotal USD</span>
                <span className="font-mono font-medium text-foreground">{formatUsd(subtotal)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Descuento</span>
                <span className="font-mono text-foreground">
                  {hasValue(descuentoPct) ? `${descuentoNum}%` : "—"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">{gananciaEtiqueta}</span>
                <span className="font-mono text-foreground">
                  {lineas.length === 0 ? "—" : formatUsd(gananciaMontoTotal)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Toma de muestra</span>
                <span className="font-mono text-foreground">{formatUsd(tomaMuestraNum)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Servicio a domicilio</span>
                <span className="font-mono text-foreground">
                  {domicilioActivo ? formatUsd(domicilioNum) : "—"}
                </span>
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
                <span className="font-medium text-foreground">Total USD</span>
                <span className="font-mono text-lg font-semibold text-foreground">
                  {totals === null ? "—" : formatUsd(totals.totalUsd)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">Total Bs</span>
                <span className="font-mono text-lg font-semibold text-foreground">
                  {totals === null ? "—" : formatBs(totals.totalBs)}
                </span>
              </div>
            </div>
            <p className="mt-4 text-xs text-muted-foreground">
              El PDF del presupuesto muestra el precio final de cada línea con la ganancia ya
              incluida; el porcentaje aplicado no se desglosa en el documento.
            </p>
          </div>
        </div>
      </section>

      <div className="flex flex-col items-end gap-3">
        {intentoGuardar && faltantes.length > 0 ? (
          <ul className="w-full space-y-1 text-right text-sm text-destructive sm:w-auto">
            {faltantes.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          {mode === "edit" && onCancelEdit ? (
            <Button type="button" variant="outline" onClick={onCancelEdit}>
              Cancelar
            </Button>
          ) : null}
          <Button type="button" onClick={() => void submit()} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? "Guardando…" : mode === "create" ? "Guardar presupuesto" : "Guardar cambios"}
          </Button>
        </div>
      </div>
      <PacienteFormDialog
        open={crearPacienteOpen}
        initialValues={crearPacienteInicial}
        onOpenChange={setCrearPacienteOpen}
        onSaved={(paciente) => {
          const item = aItemAutocomplete(paciente);
          setSelectedPaciente(item);
          setEditingPaciente(false);
          setPacienteLabel(`${item.nombre} ${item.apellido}`.trim());
        }}
      />
    </div>
  );
}
