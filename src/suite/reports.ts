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
  const live = stored.filter((r) => !r.sample && r.expiresAt > now);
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
