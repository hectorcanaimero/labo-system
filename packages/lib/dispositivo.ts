/**
 * Dispositivo de quien opera el sistema, para elegir el enlace de WhatsApp (el celular abre la app con
 * `wa.me`; el escritorio usa WhatsApp Web porque la app de escritorio rompe los emojis).
 *
 * Se lee del `User-Agent` de la petición, en el punto donde se genera el botón; `undefined` = no se sabe.
 */
export type Dispositivo = "movil" | "escritorio";

const MOVIL = /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile|BlackBerry|webOS/i;

export function detectarDispositivo(userAgent: string | null | undefined): Dispositivo | undefined {
  const ua = userAgent?.trim();
  if (!ua) return undefined;
  // iPadOS 13+ se presenta como Mac: el enlace de app no la distingue, y un iPad con wa.me abre la app.
  if (MOVIL.test(ua)) return "movil";
  if (/Windows NT|Macintosh|X11|Linux|CrOS/i.test(ua)) return "escritorio";
  return undefined;
}

/** Enlace de WhatsApp según el dispositivo; sin dato, `wa.me` (funciona en todos). */
export function urlWhatsApp(telefonoNormalizado: string, mensaje: string, dispositivo?: Dispositivo): string {
  const texto = encodeURIComponent(mensaje);
  return dispositivo === "escritorio"
    ? `https://web.whatsapp.com/send?phone=${telefonoNormalizado}&text=${texto}`
    : `https://wa.me/${telefonoNormalizado}?text=${texto}`;
}
