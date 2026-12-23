import { speechLang, t } from "../i18n";

const HAZARD: Record<string, string> = {
  on: "Voice co-pilot on.",
  brake: "Possible brake lights.",
  pedLeft: "Possible pedestrian on left.",
  ped: "Possible pedestrian ahead.",
  closing: "Possible vehicle ahead.",
  glare: "Possible glare.",
  lightPattern: "Possible light pattern ahead.",
  brightPattern: "Possible bright light pattern ahead.",
  figure: "Possible figure ahead.",
  figureLeft: "Possible figure on left.",
  animal: "Possible animal ahead.",
};

function phrase(key: string): string {
  return HAZARD[key] ?? key;
}

export class VoiceCopilot {
  enabled = false;
  /** True in demo/simulation: voice alerts are hard-off, whatever toggles say. */
  suppressed = false;
  private lastAt = 0;
  private lastPhrase = "";
  private cooldown = 9000;

  setEnabled(on: boolean): void {
    if (on && this.suppressed) return; // simulation: voice stays off
    this.enabled = on;
    if (!on) this.cancel();
  }

  setSuppressed(on: boolean): void {
    this.suppressed = on;
    if (on) {
      this.enabled = false;
      this.cancel();
    }
  }

  speak(text: string, force = false): void {
    if (this.suppressed || !this.enabled || !text) return;
    if (!("speechSynthesis" in window)) return;
    const now = performance.now();
    if (!force && text === this.lastPhrase && now - this.lastAt < this.cooldown) return;
    if (!force && now - this.lastAt < 4500) return;
    this.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = speechLang();
    utterance.rate = 0.96;
    utterance.pitch = 0.92;
    utterance.volume = 1;
    window.speechSynthesis.speak(utterance);
    this.lastAt = now;
    this.lastPhrase = text;
  }

  cancel(): void {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      /* ignore */
    }
  }
}

export function voiceOnPhrase(): string {
  return phrase("on");
}

export function phraseFor(opts: {
  condition: string;
  prevCondition: string;
  alerts: string[];
}): string | null {
  const has = (frag: string) => opts.alerts.some((a) => a.includes(frag));
  // Alerts arrive qualified ("POSSIBLE ..."); CV patterns stay patterns.
  if (has("FIGURE PATTERN")) return has("FIGURE PATTERN LEFT") ? phrase("figureLeft") : phrase("figure");
  if (has("PEDESTRIAN")) return has("PEDESTRIAN LEFT") ? phrase("pedLeft") : phrase("ped");
  if (has("BRIGHT LIGHT PATTERN")) return phrase("brightPattern");
  if (has("ONCOMING GLARE")) return phrase("glare");
  if (has("BRAKE LIGHTS")) return phrase("brake");
  if (has("LIGHT PATTERN")) return phrase("lightPattern");
  if (has("VEHICLE CLOSING")) return phrase("closing");
  if (has("ANIMAL")) return phrase("animal");
  return null;
}

export function routeAheadPhrase(km: number): string {
  return t("reducedVis", { km: km < 10 ? km.toFixed(0) : Math.round(km) });
}

export function fogSoonPhrase(): string {
  return t("fogSoon");
}
