import type { CardKind } from "./types/generated/CardKind";
import type { CardFamily } from "./types/generated/CardFamily";
import type { CostEstimate } from "./types/generated/CostEstimate";
import type { PortType } from "./types/generated/PortType";

export type Catalog = {
  cards: CardKind[];
  portTypes: { id: PortType; label: string; color: string }[];
  families: { id: CardFamily; label: string }[];
};

export type Project = { id: string; name: string; createdAt: string };

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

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
  cost: (id: string, runs: number) => fetch(`/api/projects/${id}/cost?runs=${runs}`).then((r) => json<CostEstimate>(r)),
};

export const wsBase = () => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;

export const euro = (n: number) =>
  n.toLocaleString("fr-FR", { minimumFractionDigits: n < 100 ? 2 : 0, maximumFractionDigits: n < 100 ? 2 : 0 }) + " €";
