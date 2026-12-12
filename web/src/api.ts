import type { CardKind } from "./types/generated/CardKind";
import type { CardFamily } from "./types/generated/CardFamily";
import type { CostEstimate } from "./types/generated/CostEstimate";
import type { PortType } from "./types/generated/PortType";

export type Catalog = {
  cards: CardKind[];
  portTypes: { id: PortType; label: string; color: string }[];
  families: { id: CardFamily; label: string }[];
};

export type Project = { id: string; name: string; createdAt: string; betaBounded: boolean };

export type SandboxSummary = { byState: Record<string, { count: number; monthlyEur: number }>; inUseHit: number };

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text();
    let msg = text;
    try {
      msg = (JSON.parse(text) as { error?: string }).error ?? text;
    } catch {
      /* texte brut */
    }
    throw new Error(msg || `Erreur ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

const send = <T>(url: string, method: string, body?: unknown) =>
  fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then((r) => json<T>(r));

export const api = {
  catalog: () => fetch("/api/catalog").then((r) => json<Catalog>(r)),
  projects: () => fetch("/api/projects").then((r) => json<Project[]>(r)),
  project: (id: string) => fetch(`/api/projects/${id}`).then((r) => json<Project>(r)),
  createProject: (name: string) =>
    fetch("/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    }).then((r) => json<Project>(r)),
  patchProject: (id: string, patch: { betaBounded?: boolean }) => send<Project>(`/api/projects/${id}`, "PATCH", patch),
  engine: () => fetch("/api/engine").then((r) => json<{ ready: boolean }>(r)),
  startRun: (id: string, trigger: string, payload: unknown) =>
    send<{ runId: string; workflowId: string }>(`/api/projects/${id}/runs`, "POST", { trigger, payload }),
  decide: (id: string, run: string, cardId: string, approved: boolean) =>
    send<void>(`/api/projects/${id}/runs/${run}/decision`, "POST", { cardId, approved }),
  stop: (id: string, zoneId?: string) => send<{ stopped: number }>(`/api/projects/${id}/stop`, "POST", { zoneId }),
  sandbox: (id: string) => fetch(`/api/projects/${id}/sandbox`).then((r) => json<SandboxSummary>(r)),
  resetSandbox: (id: string) => send<SandboxSummary>(`/api/projects/${id}/sandbox/reset`, "POST"),
  decideProposal: (id: string, proposal: string, approved: boolean) =>
    send<{ status: string; runId?: string }>(`/api/projects/${id}/proposals/${proposal}/decision`, "POST", { approved }),
  resetBounds: (id: string, card: string) => send<void>(`/api/projects/${id}/bounds/${card}/reset`, "POST"),
  cost: (id: string, runs: number) => fetch(`/api/projects/${id}/cost?runs=${runs}`).then((r) => json<CostEstimate>(r)),
};

export const wsBase = () => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;

export const euro = (n: number) =>
  n.toLocaleString("fr-FR", { minimumFractionDigits: n < 100 ? 2 : 0, maximumFractionDigits: n < 100 ? 2 : 0 }) + " €";
