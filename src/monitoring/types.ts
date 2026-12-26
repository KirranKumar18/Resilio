export interface Point { time: string; value: number | null }
export interface Metric { id: string; label: string; unit: string; value: number | null; points: Point[]; periodSeconds: number }
export interface Alarm { name: string; state: string; reason: string; updatedAt: string }
export interface MonitorData {
  demo?: { enabled: boolean; active: { mode: string; node: string | null; startedAt: string; expiresAt: string } | null } | null;
  cluster?: { name: string; observedAt?: string; unavailable?: boolean; stale?: boolean;
    nodes?: { name: string; role: string; ready: boolean; pressures: string[]; cpu: string; memory: string; version: string }[];
    pods?: { name: string; node: string; phase: string; ready: boolean; restarts: number; component: string }[] } | null;
  source: 'aws' | 'docker'; collectedAt: string; intervalSeconds: number; windowMinutes: number;
  health: { website: string; api: string; database: string }; latencyMs: number;
  metrics: Metric[]; alarms: Alarm[]; events: { time: string; title: string; state: string; detail: string }[]; note: string;
}
