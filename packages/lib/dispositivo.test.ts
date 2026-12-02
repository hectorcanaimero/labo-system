import { describe, expect, it } from "vitest";

import { detectarDispositivo, urlWhatsApp } from "./dispositivo";

describe("detectarDispositivo (User-Agent)", () => {
  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1", "movil"],
    ["Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36", "movil"],
    ["Mozilla/5.0 (Linux; Android 13; SM-T870) AppleWebKit/537.36 Chrome/120.0 Safari/537.36", "movil"],
    ["Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148", "movil"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36", "escritorio"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15", "escritorio"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0", "escritorio"],
  ])("%s → %s", (ua, esperado) => {
    expect(detectarDispositivo(ua)).toBe(esperado);
  });

  it("Android sin «Mobile» (tableta) cuenta como celular: wa.me abre la app", () => {
    expect(detectarDispositivo("Mozilla/5.0 (Linux; Android 13; SM-T870) Chrome/120.0 Safari/537.36")).toBe("movil");
  });

  it.each([[undefined], [null], [""], ["   "], ["curl/8.4.0"], ["PostmanRuntime/7.36"]])("sin dato o desconocido (%j) → undefined", (ua) => {
    expect(detectarDispositivo(ua as string | null | undefined)).toBeUndefined();
  });
});

describe("urlWhatsApp", () => {
  it("elige el host según el dispositivo y codifica el texto en los dos", () => {
    expect(urlWhatsApp("584141234567", "hola 👋", "movil")).toBe("https://wa.me/584141234567?text=hola%20%F0%9F%91%8B");
    expect(urlWhatsApp("584141234567", "hola 👋", "escritorio")).toBe(
      "https://web.whatsapp.com/send?phone=584141234567&text=hola%20%F0%9F%91%8B",
    );
    expect(urlWhatsApp("584141234567", "hola")).toBe("https://wa.me/584141234567?text=hola");
  });
});
