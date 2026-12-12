// Document Yjs partagé d'un projet : trois maps (cartes, fils, zones) synchronisées
// avec le serveur Rust via le protocole y-websocket.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { wsBase } from "./api";
import type { CardInstance } from "./types/generated/CardInstance";
import type { Wire } from "./types/generated/Wire";
import type { Zone } from "./types/generated/Zone";

export type Peer = { clientId: number; name: string; color: string; cursor?: { x: number; y: number } };

const COLORS = ["#D9480F", "#0E7C86", "#6A3FC4", "#2457C5", "#0B7A5C", "#9A6406"];
const NAMES = ["Léa", "Karim", "Inès", "Hugo", "Nora", "Théo"];

function localUser() {
  const saved = localStorage.getItem("plateau.user");
  if (saved) return JSON.parse(saved) as { name: string; color: string };
  const i = Math.floor(Math.random() * NAMES.length);
  const u = { name: NAMES[i], color: COLORS[i] };
  localStorage.setItem("plateau.user", JSON.stringify(u));
  return u;
}

export class CanvasDoc {
  doc = new Y.Doc();
  cards = this.doc.getMap<CardInstance>("cards");
  wires = this.doc.getMap<Wire>("wires");
  zones = this.doc.getMap<Zone>("zones");
  provider: WebsocketProvider;
  user = localUser();

  constructor(projectId: string) {
    this.provider = new WebsocketProvider(wsBase(), projectId, this.doc);
    this.provider.awareness.setLocalStateField("user", this.user);
  }

  destroy() {
    this.provider.destroy();
    this.doc.destroy();
  }

  transact(fn: () => void) {
    this.doc.transact(fn);
  }

  setCursor(cursor: { x: number; y: number } | null) {
    this.provider.awareness.setLocalStateField("cursor", cursor);
  }

  patchCard(id: string, patch: Partial<CardInstance>) {
    const c = this.cards.get(id);
    if (c) this.cards.set(id, { ...c, ...patch });
  }

  patchZone(id: string, patch: Partial<Zone>) {
    const z = this.zones.get(id);
    if (z) this.zones.set(id, { ...z, ...patch });
  }

  removeCard(id: string) {
    this.transact(() => {
      this.cards.delete(id);
      for (const [wid, w] of this.wires) if (w.source === id || w.target === id) this.wires.delete(wid);
    });
  }

  removeZone(id: string) {
    this.transact(() => {
      this.zones.delete(id);
      for (const c of this.cards.values()) if (c.zoneId === id) this.cards.set(c.id, { ...c, zoneId: undefined });
    });
  }
}

/** Valeurs d'une Y.Map sous forme de tableau React, mis à jour à chaque changement. */
export function useYMap<T>(map: Y.Map<T>): T[] {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const h = () => setTick((t) => t + 1);
    map.observe(h);
    // La map a pu changer entre le premier rendu et l'abonnement (synchro rapide) : on relit.
    h();
    return () => map.unobserve(h);
  }, [map]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => Array.from(map.values()), [map, tick]);
}

export function usePeers(cd: CanvasDoc): Peer[] {
  const aw = cd.provider.awareness;
  const subscribe = useMemo(
    () => (cb: () => void) => {
      aw.on("change", cb);
      return () => aw.off("change", cb);
    },
    [aw],
  );
  const snapshot = useMemo(() => {
    let cache: { key: string; peers: Peer[] } = { key: "", peers: [] };
    return () => {
      const peers: Peer[] = [];
      aw.getStates().forEach((s, clientId) => {
        if (clientId === aw.clientID || !s.user) return;
        peers.push({ clientId, name: s.user.name, color: s.user.color, cursor: s.cursor ?? undefined });
      });
      const key = JSON.stringify(peers);
      if (key !== cache.key) cache = { key, peers };
      return cache.peers;
    };
  }, [aw]);
  return useSyncExternalStore(subscribe, snapshot);
}

export function useConnected(cd: CanvasDoc): boolean {
  const [ok, setOk] = useState(cd.provider.wsconnected);
  useEffect(() => {
    const h = ({ status }: { status: string }) => setOk(status === "connected");
    cd.provider.on("status", h);
    return () => cd.provider.off("status", h);
  }, [cd]);
  return ok;
}

export const newId = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
