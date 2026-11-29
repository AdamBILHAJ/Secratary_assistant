export const API_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"
).replace(/\/$/, "");

export const AUTH_TOKEN_KEY = "it-workspace-session-token";
export const AUTH_USER_KEY = "it-workspace-session-user";
export const AUTH_EXPIRED_EVENT = "it-workspace:auth-expired";

export type AuthRole = "admin" | "user";
export type AuthStatus = "active" | "pending" | "rejected";

export type AuthUser = {
  id: string;
  username: string;
  email: string | null;
  full_name: string;
  role: AuthRole;
  status: AuthStatus;
  created_at?: string | null;
};

export type AuthSession = {
  token: string;
  token_type: string;
  expires_in: number;
  user: AuthUser;
};

export type SignupResponse = {
  user: AuthUser;
  email: {
    sent: boolean;
    id?: string | null;
    error?: string | null;
    to?: string[];
  };
  approval_expires_at: string;
};

export type LoginInput = {
  identifier: string;
  password: string;
};

export type SignupInput = {
  full_name: string;
  username: string;
  email: string;
  password: string;
};

export type AdminOverview = {
  service: {
    name: string;
    version: string;
    status: "ok" | "degraded";
  };
  mongodb: {
    status: "connected" | "disconnected";
    database: string;
    latency_ms: number;
    error?: string;
  };
  snapshot: SnapshotCacheStatus;
  gemini: {
    configured: boolean;
    model: string | null;
  };
  pending_signups: number | null;
  refreshed_at: string;
  refresh_note: string | null;
};

export type MongoHealth = {
  status: "connected" | "disconnected";
  database: string;
  latency_ms: number;
  error?: string;
};

export type HealthResponse = {
  status: "ok" | "degraded";
  service: string;
  version: string;
  timestamp: string;
  uptime_seconds: number;
  dependencies: {
    mongodb: MongoHealth;
  };
};

export type TimetableSyncCounts = {
  classes: number;
  rooms: number;
  sessions: number;
};

export type SnapshotCacheStatus = {
  status: "ready" | "missing" | "invalid";
  path: string;
  exists: boolean;
  synced_at: string | null;
  sync_version: number | null;
  generated_at: string | null;
  source_file: string | null;
  counts: TimetableSyncCounts;
};

export type TimetableSyncStatus = {
  status: "ready" | "empty";
  week_start: string;
  active_week: "Q1" | "Q2";
  last_synced_at: string | null;
  source_file: string | null;
  counts: TimetableSyncCounts;
  ready: boolean;
  snapshot: SnapshotCacheStatus;
  warnings: string[];
};

export type TimetableSyncResult = {
  status: "success";
  message: string;
  source_file: string;
  week_start: string;
  active_week: "Q1" | "Q2";
  sync_mode: "merge" | "replace";
  replace_existing: boolean;
  class_count: number;
  room_count: number;
  entry_count: number;
  synced_at: string | null;
  snapshot: SnapshotCacheStatus;
  warnings: string[];
  storage: {
    collection: string;
    source_file: string;
    entry_count: number;
    matched: number;
    modified: number;
    upserted: number;
    deleted: number;
    synced_at: string;
    snapshot_path: string;
    snapshot_synced_at: string;
  };
};

export type BlueprintTableSummary = {
  index: number;
  header: string[];
  row_count: number;
  column_count: number;
  kind: string;
};

export type BlueprintStructure = {
  headings: string[];
  tables: BlueprintTableSummary[];
  paragraph_count: number;
  table_count: number;
};

export type BlueprintSummary = {
  id: string;
  name: string;
  filename: string;
  title: string;
  description: string;
  source: string;
  location: string;
  size_bytes: number;
  modified_at: string;
  structure: BlueprintStructure;
};

export type BlueprintListResponse = {
  count: number;
  allowlisted: boolean;
  blueprints: BlueprintSummary[];
  upload_directory: string;
};

export type GenerateWordInput = {
  prompt: string;
  target_class?: string;
  blueprint_id?: string;
  output_name?: string;
};

export type GeneratedWordDocument = {
  blob: Blob;
  filename: string;
  summary: string;
  explanation: string;
};

async function errorMessage(response: Response): Promise<string> {
  const fallback = `Request failed with HTTP ${response.status}`;
  try {
    const text = (await response.text()).trim();
    if (!text) return fallback;
    try {
      const body = JSON.parse(text) as { detail?: unknown };
      if (typeof body.detail === "string" && body.detail.trim()) {
        return body.detail;
      }
    } catch {
      // Plain-text error body.
    }
    return text;
  } catch {
    return fallback;
  }
}

function hasBrowserStorage(): boolean {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

export function getAuthToken(): string | null {
  if (!hasBrowserStorage()) return null;
  return window.localStorage.getItem(AUTH_TOKEN_KEY);
}

export function saveAuthSession(session: AuthSession): void {
  if (!hasBrowserStorage()) return;
  window.localStorage.setItem(AUTH_TOKEN_KEY, session.token);
  window.localStorage.setItem(AUTH_USER_KEY, JSON.stringify(session.user));
}

export function clearAuthSession(): void {
  if (!hasBrowserStorage()) return;
  window.localStorage.removeItem(AUTH_TOKEN_KEY);
  window.localStorage.removeItem(AUTH_USER_KEY);
}

async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getAuthToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
    cache: init.cache ?? "no-store",
  });

  if (response.status === 401 && hasBrowserStorage()) {
    clearAuthSession();
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
  }
  return response;
}

function decodeHeader(value: string | null): string {
  if (!value) return "";
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function filenameFromDisposition(
  disposition: string | null,
  fallback: string,
): string {
  if (!disposition) return fallback;

  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (encoded?.[1]) return decodeHeader(encoded[1]);

  const quoted = disposition.match(/filename="([^"]+)"/i);
  if (quoted?.[1]) return quoted[1];

  return fallback;
}

export async function fetchBlueprints(
  signal?: AbortSignal,
): Promise<BlueprintListResponse> {
  const response = await apiFetch("/api/documents/blueprints", { signal });
  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }
  return (await response.json()) as BlueprintListResponse;
}

export async function fetchTimetableSyncStatus(
  signal?: AbortSignal,
): Promise<TimetableSyncStatus> {
  const response = await apiFetch("/api/schedules/sync/status", { signal });
  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }
  return (await response.json()) as TimetableSyncStatus;
}

export type TimetableSyncOptions = {
  weekStart?: string;
  replaceExisting?: boolean;
  signal?: AbortSignal;
};

export async function triggerTimetableSync(
  file: File,
  options: TimetableSyncOptions = {},
): Promise<TimetableSyncResult> {
  const body = new FormData();
  body.append("file", file);
  body.append("week_start", options.weekStart ?? "2026-09-07");
  body.append("replace_existing", String(Boolean(options.replaceExisting)));
  body.append("sync_mode", options.replaceExisting ? "replace" : "merge");

  const response = await apiFetch("/api/schedules/sync", {
    method: "POST",
    body,
    signal: options.signal,
  });
  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }
  return (await response.json()) as TimetableSyncResult;
}

export type ScheduleAction =
  | "check_room_availability"
  | "find_available_rooms"
  | "query_schedule";

export type ScheduleFilters = {
  room?: string | null;
  day?: string | null;
  date?: string | null;
  time_slot?: string | null;
  week_badge?: string | null;
  group?: string | null;
  class_name?: string | null;
  teacher?: string | null;
  subject?: string | null;
  confidence?: number;
  slots?: string[];
  active_week?: string | null;
  week_start?: string | null;
  effective_day?: string | null;
};

export type ScheduleSession = {
  entry_key?: string;
  class_name?: string;
  day?: string;
  time_slot?: string;
  start_time?: string;
  end_time?: string;
  slots?: string[];
  subject?: string;
  teacher?: string | null;
  room?: string | null;
  week?: string | null;
  group?: string | null;
  [key: string]: unknown;
};

export type ScheduleAskResponse = {
  action: ScheduleAction;
  prompt: string;
  filters: ScheduleFilters;
  answer: string;
  available: boolean | null;
  conflicts: ScheduleSession[];
  available_rooms: string[];
  matching_sessions: ScheduleSession[];
  source: string;
  model: string;
  routing_error?: string | null;
  routing_note?: string | null;
};

export async function askSchedule(
  prompt: string,
  signal?: AbortSignal,
): Promise<ScheduleAskResponse> {
  const response = await apiFetch("/api/schedules/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt }),
    signal,
  });
  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }
  return (await response.json()) as ScheduleAskResponse;
}

export async function generateWordDocument(
  input: GenerateWordInput,
  signal?: AbortSignal,
): Promise<GeneratedWordDocument> {
  const response = await apiFetch("/api/documents/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      doc_type: "word",
      prompt: input.prompt,
      target_class: input.target_class || null,
      blueprint_id: input.blueprint_id || null,
      output_name: input.output_name || null,
    }),
    signal,
  });

  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }

  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition");
  return {
    blob,
    filename: filenameFromDisposition(disposition, "document.docx"),
    summary: decodeHeader(response.headers.get("X-Doc-Summary")),
    explanation: decodeHeader(response.headers.get("X-Doc-Explanation")),
  };
}

export async function signUp(input: SignupInput): Promise<SignupResponse> {
  const response = await fetch(`${API_URL}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }
  return (await response.json()) as SignupResponse;
}

export async function signIn(input: LoginInput): Promise<AuthSession> {
  const identity = input.identifier.trim();
  const body = identity.includes("@")
    ? { email: identity, password: input.password }
    : { username: identity, password: input.password };

  const response = await fetch(`${API_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }

  const session = (await response.json()) as AuthSession;
  saveAuthSession(session);
  return session;
}

export async function fetchCurrentUser(signal?: AbortSignal): Promise<AuthUser> {
  const response = await apiFetch("/api/auth/me", { signal });
  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }
  return (await response.json()) as AuthUser;
}

export function signOut(): void {
  clearAuthSession();
}

export async function fetchAdminOverview(signal?: AbortSignal): Promise<AdminOverview> {
  const response = await apiFetch("/api/admin/overview", { signal });
  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }
  return (await response.json()) as AdminOverview;
}

export async function refreshAdminSnapshot(): Promise<AdminOverview> {
  const response = await apiFetch("/api/admin/refresh", { method: "POST" });
  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }
  return (await response.json()) as AdminOverview;
}
