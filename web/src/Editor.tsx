import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  useReactFlow,
  useViewport,
  type Connection,
  type EdgeChangeset,
  type Node,
  type NodeChangeset,
} from "@xyflow/react";
import { api, euro, type Catalog, type Project } from "./api";
import { CanvasDoc, newId, useConnected, usePeers, useYMap } from "./collab";
import { seedDemo } from "./demo";
import { TypedEdgeView, type TypedEdge } from "./edges";
import { FAMILY_COLOR, Icon } from "./icons";
import { CardInspector, ZoneInspector } from "./Inspector";
import { CardNodeView, ZoneNodeView, type CardNode, type ZoneNode } from "./nodes";
import type { CardInstance } from "./types/generated/CardInstance";
import type { CostEstimate } from "./types/generated/CostEstimate";
import type { WireCheck } from "./types/generated/WireCheck";
import type { Zone } from "./types/generated/Zone";

/** En dessous de ce zoom, le canevas passe au niveau « Zones ». */
const ZONES_LEVEL_ZOOM = 0.4;

const nodeTypes = { card: CardNodeView, zone: ZoneNodeView };
const edgeTypes = { typed: TypedEdgeView };

type AnyNode = CardNode | ZoneNode;
type Toast = { text: string; action?: { label: string; run: () => void } };

export function Editor({ projectId }: { projectId: string }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cd, setCd] = useState<CanvasDoc | null>(null);

  useEffect(() => {
    Promise.all([api.catalog(), api.project(projectId)])
      .then(([c, p]) => {
        setCatalog(c);
        setProject(p);
      })
      .catch((e) => setError(String(e)));
  }, [projectId]);

  useEffect(() => {
    const doc = new CanvasDoc(projectId);
    if (location.hash.includes("?demo")) {
      doc.provider.once("sync", (synced: boolean) => {
        if (synced && doc.cards.size === 0) seedDemo(doc);
        history.replaceState(null, "", `#/p/${projectId}`);
      });
    }
    setCd(doc);
    return () => doc.destroy();
  }, [projectId]);

  if (error) return <div className="banner error">Impossible d'ouvrir le projet : {error}</div>;
  if (!catalog || !project || !cd) return <div className="loading">Chargement du canevas…</div>;
  return (
    <ReactFlowProvider>
      <Canvas cd={cd} catalog={catalog} project={project} />
    </ReactFlowProvider>
  );
}

function Canvas({ cd, catalog, project }: { cd: CanvasDoc; catalog: Catalog; project: Project }) {
  const cards = useYMap(cd.cards);
  const wires = useYMap(cd.wires);
  const zones = useYMap(cd.zones);
  const peers = usePeers(cd);
  const connected = useConnected(cd);
  const rf = useReactFlow<AnyNode, TypedEdge>();
  const { zoom } = useViewport();
  const level: "zones" | "cards" = zoom < ZONES_LEVEL_ZOOM ? "zones" : "cards";

  const [live, setLive] = useState(false);
  const [runs, setRuns] = useState(10_000);
  const [cost, setCost] = useState<CostEstimate | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  const kindOf = useCallback((id: string) => catalog.cards.find((c) => c.id === id), [catalog]);
  const portType = useCallback(
    (cardId: string, portId: string, dir: "in" | "out") => {
      const card = cd.cards.get(cardId);
      const kind = card && kindOf(card.kind);
      const ports = dir === "in" ? kind?.inputs : kind?.outputs;
      return ports?.find((p) => p.id === portId)?.port_type;
    },
    [cd, kindOf],
  );
  const colorOf = useCallback((t?: string) => catalog.portTypes.find((p) => p.id === t)?.color ?? "#999", [catalog]);

  // ---- Coûts : calculés par le serveur Rust (source de vérité), rafraîchis après chaque modification.
  useEffect(() => {
    const t = setTimeout(() => {
      api.cost(project.id, runs).then(setCost).catch(() => {});
    }, 700);
    return () => clearTimeout(t);
  }, [cards, runs, project.id]);

  const zoneCount = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of cards) if (c.zoneId) m[c.zoneId] = (m[c.zoneId] ?? 0) + 1;
    return m;
  }, [cards]);

  const onZoneResize = useCallback(
    (id: string, r: { x: number; y: number; width: number; height: number }) =>
      cd.patchZone(id, { x: r.x, y: r.y, width: r.width, height: r.height }),
    [cd],
  );

  // ---- Nœuds React Flow dérivés du document Yjs (on garde sélection et mesures locales).
  const [nodes, setNodes] = useState<AnyNode[]>([]);
  useEffect(() => {
    setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      const keep = (n: AnyNode): AnyNode => {
        const o = old.get(n.id);
        return o ? ({ ...n, selected: o.selected, measured: o.measured } as AnyNode) : n;
      };
      const zoneNodes: ZoneNode[] = zones.map((z) => ({
        id: z.id,
        type: "zone",
        position: { x: z.x, y: z.y },
        width: z.width,
        height: z.height,
        zIndex: -1,
        dragHandle: level === "cards" ? ".zone-head" : undefined,
        data: { zone: z, summary: level === "zones", cost: cost?.perZone[z.id], count: zoneCount[z.id] ?? 0, onResize: onZoneResize },
      }));
      const cardNodes: CardNode[] = cards.flatMap((c) => {
        const kind = kindOf(c.kind);
        if (!kind) return [];
        return [
          {
            id: c.id,
            type: "card" as const,
            position: { x: c.x, y: c.y },
            hidden: level === "zones" && !!c.zoneId,
            data: { card: c, kind, cost: cost?.perCard[c.id], portColor: catalog.portTypes },
          },
        ];
      });
      return [...zoneNodes, ...cardNodes].map(keep);
    });
  }, [cards, zones, level, cost, zoneCount, kindOf, catalog, onZoneResize]);

  // ---- Fils : au niveau Zones, les fils entre zones se fondent en un faisceau.
  const [selectedEdges, setSelectedEdges] = useState<Set<string>>(new Set());
  const edges: TypedEdge[] = useMemo(() => {
    if (level === "cards") {
      return wires.map((w) => ({
        id: w.id,
        type: "typed" as const,
        source: w.source,
        sourceHandle: w.sourcePort,
        target: w.target,
        targetHandle: w.targetPort,
        selected: selectedEdges.has(w.id),
        data: { color: colorOf(portType(w.source, w.sourcePort, "out")), live },
      }));
    }
    const zoneOf = new Map(cards.map((c) => [c.id, c.zoneId]));
    const bundles = new Map<string, TypedEdge>();
    for (const w of wires) {
      const zs = zoneOf.get(w.source);
      const zt = zoneOf.get(w.target);
      const s = zs ?? w.source;
      const t = zt ?? w.target;
      if (s === t) continue;
      const key = `bundle:${s}->${t}`;
      const b = bundles.get(key);
      if (b) {
        b.data!.bundle! += 1;
        continue;
      }
      bundles.set(key, {
        id: key,
        type: "typed",
        source: s,
        sourceHandle: zs ? "out" : w.sourcePort,
        target: t,
        targetHandle: zt ? "in" : w.targetPort,
        selectable: false,
        data: { color: colorOf(portType(w.source, w.sourcePort, "out")), live, bundle: 1 },
      });
    }
    return [...bundles.values()];
  }, [level, wires, cards, selectedEdges, live, colorOf, portType]);

  // ---- Changements venant de React Flow -> document Yjs.
  const onNodesChange = useCallback(
    (changes: NodeChangeset<AnyNode>) => {
      setNodes((nds) => changes.applyTo(nds));
      cd.transact(() => {
        for (const ch of changes) {
          if (ch.type === "position" && ch.position) {
            const zone = cd.zones.get(ch.id);
            if (zone) {
              const dx = ch.position.x - zone.x;
              const dy = ch.position.y - zone.y;
              cd.patchZone(ch.id, { x: ch.position.x, y: ch.position.y });
              // Déplacer une zone déplace ses cartes (pas quand on la redimensionne).
              if (ch.dragging)
                for (const c of cd.cards.values()) if (c.zoneId === ch.id) cd.patchCard(c.id, { x: c.x + dx, y: c.y + dy });
            } else {
              cd.patchCard(ch.id, { x: ch.position.x, y: ch.position.y });
            }
          } else if (ch.type === "remove") {
            if (cd.zones.has(ch.id)) cd.removeZone(ch.id);
            else cd.removeCard(ch.id);
          }
        }
      });
    },
    [cd],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<TypedEdge>) => {
      for (const ch of changes) {
        if (ch.type === "select")
          setSelectedEdges((s) => {
            const n = new Set(s);
            if (ch.selected) n.add(ch.id);
            else n.delete(ch.id);
            return n;
          });
        else if (ch.type === "remove") cd.wires.delete(ch.id);
      }
    },
    [cd],
  );

  // Une carte lâchée dans une zone en devient membre.
  const onNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      if (node.type !== "card") return;
      const w = node.measured?.width ?? 200;
      const h = node.measured?.height ?? 70;
      const cx = node.position.x + w / 2;
      const cy = node.position.y + h / 2;
      const zone = Array.from(cd.zones.values()).find((z) => cx >= z.x && cx <= z.x + z.width && cy >= z.y && cy <= z.y + z.height);
      const card = cd.cards.get(node.id);
      if (card && card.zoneId !== zone?.id) cd.patchCard(node.id, { zoneId: zone?.id });
    },
    [cd],
  );

  // ---- Fils typés : le serveur dit si c'est compatible et propose une carte pont.
  const addWire = useCallback(
    (source: string, sourcePort: string, target: string, targetPort: string) => {
      const id = `w_${source}_${sourcePort}_${target}_${targetPort}`;
      cd.wires.set(id, { id, source, sourcePort, target, targetPort });
    },
    [cd],
  );

  const insertBridge = useCallback(
    (conn: Connection, bridgeKind: string) => {
      const kind = kindOf(bridgeKind);
      const s = cd.cards.get(conn.source);
      const t = cd.cards.get(conn.target);
      const from = portType(conn.source, conn.sourceHandle!, "out");
      const to = portType(conn.target, conn.targetHandle!, "in");
      if (!kind || !s || !t) return;
      const inPort = kind.inputs.find((p) => p.port_type === from);
      const outPort = kind.outputs.find((p) => p.port_type === to);
      if (!inPort || !outPort) return;
      const id = newId("c");
      cd.transact(() => {
        cd.cards.set(id, {
          id,
          kind: kind.id,
          label: kind.label,
          x: (s.x + t.x) / 2,
          y: (s.y + t.y) / 2 + 90,
          zoneId: t.zoneId,
          config: {},
        });
        addWire(conn.source, conn.sourceHandle!, id, inPort.id);
        addWire(id, outPort.id, conn.target, conn.targetHandle!);
      });
      setToast(null);
    },
    [cd, kindOf, portType, addWire],
  );

  const onConnect = useCallback(
    async (conn: Connection) => {
      if (!conn.sourceHandle || !conn.targetHandle || conn.source === conn.target) return;
      if (!cd.cards.has(conn.source) || !cd.cards.has(conn.target)) return;
      const from = portType(conn.source, conn.sourceHandle, "out");
      const to = portType(conn.target, conn.targetHandle, "in");
      if (!from || !to) return;
      const check: WireCheck = await fetch(`/api/wires/check?from=${from}&to=${to}`).then((r) => r.json());
      if (check.status === "ok") {
        addWire(conn.source, conn.sourceHandle, conn.target, conn.targetHandle);
        return;
      }
      const bridge = check.bridge ? kindOf(check.bridge) : undefined;
      setToast({
        text: check.reason,
        action: bridge ? { label: `Insérer « ${bridge.label} » entre les deux`, run: () => insertBridge(conn, bridge.id) } : undefined,
      });
    },
    [cd, portType, addWire, kindOf, insertBridge],
  );

  // ---- Ajout de cartes et de zones au centre de la vue.
  const wrapper = useRef<HTMLDivElement>(null);
  const viewCenter = () => {
    const r = wrapper.current!.getBoundingClientRect();
    return rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  };
  const addCard = (kindId: string) => {
    const kind = kindOf(kindId)!;
    const p = viewCenter();
    const jitter = () => Math.round((Math.random() - 0.5) * 80);
    const id = newId("c");
    const card: CardInstance = { id, kind: kindId, label: kind.label, x: p.x - 100 + jitter(), y: p.y - 35 + jitter(), config: {} };
    const zone = Array.from(cd.zones.values()).find((z) => p.x >= z.x && p.x <= z.x + z.width && p.y >= z.y && p.y <= z.y + z.height);
    if (zone) card.zoneId = zone.id;
    cd.cards.set(id, card);
  };
  const addZone = () => {
    const p = viewCenter();
    const id = newId("z");
    const z: Zone = { id, label: "Nouvelle zone", x: p.x - 200, y: p.y - 130, width: 400, height: 260, color: "#F1EFE8" };
    cd.zones.set(id, z);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    cd.setCursor(rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  };

  const selectedNode = nodes.find((n) => n.selected);
  const selectedCard = selectedNode?.type === "card" ? cards.find((c) => c.id === selectedNode.id) : undefined;
  const selectedZone = selectedNode?.type === "zone" ? zones.find((z) => z.id === selectedNode.id) : undefined;

  return (
    <div className="editor">
      <header className="topbar">
        <a href="#/" className="logo small" title="Projets">
          P
        </a>
        <div className="crumbs">
          <span className="muted">Plateau</span> <span className="sep">/</span> <strong>{project.name}</strong>
        </div>
        <div className="levels" role="group" aria-label="Niveau de zoom">
          <button className={level === "zones" ? "on" : ""} onClick={() => rf.fitView({ maxZoom: 0.35, duration: 300 })}>
            Zones
          </button>
          <button className={level === "cards" ? "on" : ""} onClick={() => rf.zoomTo(1, { duration: 300 })}>
            Cartes
          </button>
        </div>
        <div className="spacer" />
        <span className={`status ${connected ? "ok" : "off"}`}>{connected ? "● Synchronisé" : "● Hors ligne"}</span>
        <div className="avatars">
          {[{ clientId: -1, name: cd.user.name + " (vous)", color: cd.user.color }, ...peers].map((p) => (
            <span key={p.clientId} className="avatar" style={{ background: p.color }} title={p.name}>
              {p.name.slice(0, 1)}
            </span>
          ))}
        </div>
        <label className="runs" title="Volume d'exécutions utilisé pour l'estimation">
          <input type="number" min={0} step={1000} value={runs} onChange={(e) => setRuns(Math.max(0, Number(e.target.value)))} />
          exéc./mois
        </label>
        <div className="total">
          <span className="muted small">Coût estimé</span>
          <strong>≈ {cost ? euro(cost.totalMonthlyEur) : "…"}/mois</strong>
        </div>
        <button className={live ? "primary" : ""} onClick={() => setLive((v) => !v)} title="Animation de démonstration : l'exécution réelle arrive avec Temporal">
          {live ? "Arrêter l'aperçu" : "Aperçu du flux"}
        </button>
        <button className="primary" disabled title="Plan de déploiement OpenTofu : semaines 9 à 12">
          Déployer
        </button>
      </header>

      <div className="body">
        <aside className="palette">
          <button className="add-zone" onClick={addZone}>
            + Zone
          </button>
          {catalog.families.map((f) => (
            <div key={f.id} className="family">
              <div className="family-label" style={{ color: FAMILY_COLOR[f.id] }}>
                {f.label}
              </div>
              {catalog.cards
                .filter((c) => c.family === f.id)
                .map((c) => (
                  <button key={c.id} className="palette-item" onClick={() => addCard(c.id)} title={c.description}>
                    <span className="card-icon" style={{ background: FAMILY_COLOR[c.family] }}>
                      <Icon name={c.icon} size={12} color="#fff" />
                    </span>
                    {c.label}
                  </button>
                ))}
            </div>
          ))}
          <div className="legend">
            {catalog.portTypes.map((p) => (
              <div key={p.id}>
                <span className="wire-swatch" style={{ background: p.color }} /> {p.label}
              </div>
            ))}
          </div>
        </aside>

        <div className="flow" ref={wrapper} onPointerMove={onPointerMove} onPointerLeave={() => cd.setCursor(null)}>
          <ReactFlow<AnyNode, TypedEdge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStop={onNodeDragStop}
            onConnect={onConnect}
            fitView
            // À l'ouverture on reste au niveau Cartes, même si tout ne tient pas à l'écran.
            fitViewOptions={{ padding: 0.08, minZoom: 0.45 }}
            minZoom={0.15}
            maxZoom={2}
            deleteKeyCode={["Backspace", "Delete"]}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.6} color="#D6D2C6" />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable nodeColor={(n) => (n.type === "zone" ? (n as ZoneNode).data.zone.color : "#16171B")} />
            <ViewportPortal>
              {peers
                .filter((p) => p.cursor)
                .map((p) => (
                  <div key={p.clientId} className="cursor" style={{ transform: `translate(${p.cursor!.x}px, ${p.cursor!.y}px) scale(${1 / zoom})` }}>
                    <svg width="18" height="18" viewBox="0 0 18 18">
                      <path d="M1 1l6 15 2-6 6-2z" fill={p.color} stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
                    </svg>
                    <span style={{ background: p.color }}>{p.name}</span>
                  </div>
                ))}
            </ViewportPortal>
          </ReactFlow>
          {cards.length === 0 && zones.length === 0 && (
            <div className="empty">Ajoutez une zone ou une carte depuis la palette de gauche.</div>
          )}
          {toast && (
            <div className="toast">
              <span>{toast.text}</span>
              {toast.action && (
                <button className="primary" onClick={toast.action.run}>
                  {toast.action.label}
                </button>
              )}
              <button className="ghost" onClick={() => setToast(null)} aria-label="Fermer">
                ✕
              </button>
            </div>
          )}
        </div>

        {selectedCard && <CardInspector cd={cd} card={selectedCard} catalog={catalog} cost={cost?.perCard[selectedCard.id]} />}
        {selectedZone && (
          <ZoneInspector cd={cd} zone={selectedZone} cost={cost?.perZone[selectedZone.id]} count={zoneCount[selectedZone.id] ?? 0} />
        )}
      </div>
    </div>
  );
}
