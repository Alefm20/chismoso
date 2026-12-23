"use client";

import { useEffect, useMemo, useState } from "react";
import { animate, useReducedMotion } from "motion/react";
import { useTheme } from "next-themes";
import GradientWaves from "@/components/ui/backgrounds/gradient-waves";

type Palette = { horizon: string; wave: string; crest: string };

// Respaldo (servidor o sin canvas): el naranja de la marca y sus tonos.
const FALLBACK: Palette = { horizon: "rgb(232, 110, 46)", wave: "rgb(242, 164, 92)", crest: "rgb(250, 214, 172)" };

/**
 * Un token de la app (p. ej. `--primary`, en oklch) en `rgb(...)`: se pinta un
 * píxel y se lee. GradientWaves solo entiende hex y rgb, y el navegador
 * conserva oklch al serializar el color.
 */
function tokenRgb(token: string, probe: CanvasRenderingContext2D): string | null {
  const value = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  if (!value) return null;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#000";
  probe.fillStyle = value;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return a === 0 ? null : `rgb(${r}, ${g}, ${b})`;
}

function readPalette(dark: boolean): Palette {
  if (typeof document === "undefined") return FALLBACK;
  let probe: CanvasRenderingContext2D | null = null;
  try {
    probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  } catch {
    probe = null;
  }
  if (!probe) return FALLBACK;
  const primary = tokenRgb("--primary", probe) ?? FALLBACK.horizon;
  const amber = tokenRgb("--chart-3", probe) ?? FALLBACK.wave;
  const peach = tokenRgb("--chart-5", probe) ?? FALLBACK.crest;
  // Oscuro: horizonte naranja, olas ámbar, crestas melocotón. Claro: más suave.
  return dark ? { horizon: primary, wave: amber, crest: peach } : { horizon: peach, wave: primary, crest: "rgb(255, 247, 237)" };
}

// Olas en reposo y cuánto cambian al salir.
const BASE = { amplitude: 2.5, height: 5.5, fogDepth: 15 };
const EXIT_MS = 900;
const REDUCED_EXIT_MS = 300;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Avance de 0 a 1 de una fase que ocupa [from, to] del total. */
const phase = (t: number, from: number, to: number) => clamp01((t - from) / (to - from));
const easeOut = (v: number) => 1 - (1 - v) * (1 - v);

/**
 * Ajustes de las olas en el instante `t` (0 = en reposo, 1 = fuera) de la salida:
 * se calman (0–300 ms), el mar se hunde y la bruma avanza (200–700 ms) y se
 * funden con un leve desenfoque (400–900 ms). Con movimiento reducido, solo fundido.
 */
export function exitFrame(t: number, reduced: boolean) {
  if (reduced) return { ...BASE, opacity: 1 - clamp01(t), blur: 0 };
  const calm = easeOut(phase(t, 0, 300 / EXIT_MS));
  const sink = easeOut(phase(t, 200 / EXIT_MS, 700 / EXIT_MS));
  const fade = phase(t, 400 / EXIT_MS, 1);
  return {
    amplitude: BASE.amplitude * (1 - calm),
    height: BASE.height - 7 * sink,
    fogDepth: BASE.fogDepth - 12 * sink,
    opacity: 1 - fade,
    blur: 6 * fade,
  };
}

/**
 * Fondo de la página del chat: olas (React Bits · GradientWaves) con los colores
 * de la app. Solo con el chat vacío: al enviar el primer mensaje se calman, se
 * hunden y se funden, y después se desmontan (la GPU queda libre). Con una
 * conversación nueva vuelven con su entrada.
 */
export function AmbientBackground({ visible, quality = "medium", dpr = 1.5 }: {
  visible: boolean;
  /** Widget y panel: "low" y 1, para no cargar la página de debajo. */
  quality?: "low" | "medium" | "high";
  dpr?: number;
}) {
  const reduced = Boolean(useReducedMotion());
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  // Se vuelve a leer al cambiar de tema (los tokens cambian con `.dark`).
  const palette = useMemo(() => readPalette(dark), [dark]);

  const [mounted, setMounted] = useState(visible);
  const [t, setT] = useState(0);
  // Vuelve a estar visible (conversación nueva): se monta en reposo.
  const [seen, setSeen] = useState(visible);
  if (seen !== visible) {
    setSeen(visible);
    if (visible) {
      setMounted(true);
      setT(0);
    }
  }

  useEffect(() => {
    if (visible || !mounted) return;
    const controls = animate(0, 1, {
      duration: (reduced ? REDUCED_EXIT_MS : EXIT_MS) / 1000,
      ease: "linear",
      onUpdate: setT,
      onComplete: () => setMounted(false),
    });
    return () => controls.stop();
  }, [visible, mounted, reduced]);

  if (!mounted) return <div aria-hidden className="pointer-events-none absolute inset-0 -z-10" />;
  const f = exitFrame(t, reduced);
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <div
        data-testid="ambient-waves"
        className="absolute inset-x-0 bottom-0 h-[70%] animate-in fade-in duration-700"
        style={{ opacity: f.opacity, filter: f.blur ? `blur(${f.blur}px)` : undefined }}
      >
        <GradientWaves
          horizonColor={palette.horizon}
          waveColor={palette.wave}
          crestColor={palette.crest}
          lightMode={!dark}
          amplitude={f.amplitude}
          height={f.height}
          fogDepth={f.fogDepth}
          swellOnClick={false}
          mouseStrength={0.3}
          parallaxStrength={0.3}
          quality={quality}
          dpr={dpr}
          speed={0.3}
          grain={0.12}
        />
        {/* Velo: el saludo y las sugerencias mantienen contraste AA sobre las olas. */}
        <div className="absolute inset-0 bg-gradient-to-b from-background via-background/55 to-background/10" />
      </div>
    </div>
  );
}
