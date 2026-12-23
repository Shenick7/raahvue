import { speechLang, t } from "../i18n";

const HAZARD: Record<string, string> = {
  on: "Voice co-pilot on.",
  brake: "Possible brake lights.",
  pedLeft: "Possible pedestrian on left.",
  ped: "Possible pedestrian ahead.",
  closing: "Possible vehicle ahead.",
  glare: "Possible glare.",
};

function phrase(key: string): string {
  return HAZARD[key] ?? key;
}

export class VoiceCopilot {
  enabled = false;
  private lastAt = 0;
  private lastPhrase = "";
  private cooldown = 9000;

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.cancel();
  }

  speak(text: string, force = false): void {
    if (!this.enabled || !text) return;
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
  if (opts.alerts.includes("BRAKE LIGHTS AHEAD")) return phrase("brake");
  if (opts.alerts.some((a) => a.startsWith("PEDESTRIAN"))) {
    const left = opts.alerts.some((a) => a.includes("LEFT"));
    return left ? phrase("pedLeft") : phrase("ped");
  }
  if (opts.alerts.includes("VEHICLE CLOSING")) return phrase("closing");
  if (opts.alerts.includes("ONCOMING GLARE")) return phrase("glare");
  return null;
}

export function routeAheadPhrase(km: number): string {
  return t("reducedVis", { km: km < 10 ? km.toFixed(0) : Math.round(km) });
}

export function fogSoonPhrase(): string {
  return t("fogSoon");
}
