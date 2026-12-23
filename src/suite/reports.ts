export type ReportSeverity = "haze" | "fog" | "zero" | "rain";

export interface FogReport {
  id: string;
  place: string;
  lat: number | null;
  lon: number | null;
  severity: ReportSeverity;
  note: string;
  createdAt: number;
  expiresAt: number;
  confirms: number;
  sample: boolean;
}

const KEY = "clearlane.reports.v1";

export function loadReports(now = Date.now()): FogReport[] {
  const stored = read();
  const live = stored.filter((r) => r.expiresAt > now);
  if (!live.length && !stored.length) {
    const seeded = seed(now);
    write(seeded);
    return seeded;
  }
  if (live.length !== stored.length) write(live);
  return live.sort((a, b) => b.createdAt - a.createdAt);
}

export function addReport(input: {
  place: string;
  severity: ReportSeverity;
  note: string;
  ttlMin: number;
  lat?: number | null;
  lon?: number | null;
}): FogReport[] {
  const now = Date.now();
  const report: FogReport = {
    id: `r-${now}-${Math.random().toString(36).slice(2, 7)}`,
    place: input.place.trim() || "Unnamed highway",
    lat: input.lat ?? null,
    lon: input.lon ?? null,
    severity: input.severity,
    note: input.note.trim().slice(0, 140),
    createdAt: now,
    expiresAt: now + input.ttlMin * 60 * 1000,
    confirms: 0,
    sample: false,
  };
  const next = [report, ...loadReports(now)];
  write(next);
  return next;
}

export function confirmReport(id: string): FogReport[] {
  const now = Date.now();
  const next = loadReports(now).map((r) => (r.id === id ? { ...r, confirms: r.confirms + 1 } : r));
  write(next);
  return next;
}

export function minutesLeft(report: FogReport, now = Date.now()): number {
  return Math.max(0, Math.ceil((report.expiresAt - now) / 60000));
}

export function expiryClock(report: FogReport, now = Date.now()): string {
  const total = Math.max(0, Math.ceil((report.expiresAt - now) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function seed(now: number): FogReport[] {
  return [
    sample("NH 48 Ambur–Krishnagiri", 12.68, 78.45, "fog", "Valley fog after Krishnagiri toll.", 90, now),
    sample("NH 44 near Shoolagiri", 12.67, 77.95, "haze", "Light haze on the Bengaluru approach.", 60, now),
    sample("Yamuna Expressway km 42", 28.12, 77.55, "rain", "Wet surface and spray after Jewar.", 45, now),
  ];
}

function sample(
  place: string,
  lat: number,
  lon: number,
  severity: ReportSeverity,
  note: string,
  ttlMin: number,
  now: number,
): FogReport {
  return {
    id: `sample-${place}`,
    place,
    lat,
    lon,
    severity,
    note,
    createdAt: now - 8 * 60 * 1000,
    expiresAt: now + ttlMin * 60 * 1000,
    confirms: 2,
    sample: true,
  };
}

function read(): FogReport[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as FogReport[]) : [];
  } catch {
    return [];
  }
}

function write(reports: FogReport[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(reports));
  } catch {
    /* ignore */
  }
}
