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
import { CanvasDoc, newId, useConnected, usePeers, useYMap, useYRecord, type BoundsLive, type CardLive, type RunEntry, type WireLive } from "./collab";
import { payloadOf } from "./demo";
import { TypedEdgeView, type TypedEdge } from "./edges";
import { FAMILY_COLOR, Icon } from "./icons";
import { CardInspector, ZoneInspector } from "./Inspector";
import { CardNodeView, ZoneNodeView, type CardNode, type ZoneNode } from "./nodes";
import type { CardInstance } from "./types/generated/CardInstance";
import type { CostEstimate } from "./types/generated/CostEstimate";
import type { WireCheck } from "./types/generated/WireCheck";
import { groupColumns, subscriptions, zoneActivity } from "./zones";
import type { Zone } from "./types/generated/Zone";

/** En dessous de ce zoom, le canevas passe au niveau « Zones ». */
const ZONES_LEVEL_ZOOM = 0.4;
/** Durée pendant laquelle un fil montre ses paquets après le passage de données. */
const PACKET_MS = 2600;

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
    setCd(doc);
    return () => doc.destroy();
  }, [projectId]);

  if (error) return <div className="banner error">Impossible d'ouvrir le projet : {error}</div>;
  if (!catalog || !project || !cd) return <div className="loading">Chargement du canevas…</div>;
  return (
    <ReactFlowProvider>
      <Canvas cd={cd} catalog={catalog} project={project} setProject={setProject} />
    </ReactFlowProvider>
  );
}

function Canvas({
  cd,
  catalog,
  project,
  setProject,
}: {
  cd: CanvasDoc;
  catalog: Catalog;
  project: Project;
  setProject: (p: Project) => void;
}) {
  const readonly = project.role === "reader";
  const cards = useYMap(cd.cards);
  const wires = useYMap(cd.wires);
  const zones = useYMap(cd.zones);
  const live = useYRecord(cd.live);
  const runsLive = useYRecord(cd.runs);
  const proposals = useYMap(cd.proposals);
  const pending = useMemo(() => proposals.filter((p) => p.status === "pending").sort((a, b) => a.at - b.at), [proposals]);
  const peers = usePeers(cd);
  const connected = useConnected(cd);
  const rf = useReactFlow<AnyNode, TypedEdge>();
  const { zoom } = useViewport();
  const level: "zones" | "cards" = zoom < ZONES_LEVEL_ZOOM ? "zones" : "cards";

  const [runs, setRuns] = useState(10_000);
  const [cost, setCost] = useState<CostEstimate | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  // ---- Exécution : horloge locale pour faire vivre les paquets sur les fils.
  const [now, setNow] = useState(() => Date.now());
  const lastPacket = useMemo(() => {
    let m = 0;
    for (const [k, v] of Object.entries(live)) if (k.startsWith("wire:") && v) m = Math.max(m, (v as WireLive).at);
    return m;
  }, [live]);
  useEffect(() => {
    if (Date.now() - lastPacket > PACKET_MS) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [lastPacket, now]);

  const [engineReady, setEngineReady] = useState<boolean | null>(null);
  useEffect(() => {
    api.engine().then((e) => setEngineReady(e.ready)).catch(() => setEngineReady(false));
  }, []);

  const activeRuns = useMemo(
    () => Object.entries(runsLive).filter(([, r]) => r && (r as RunEntry).status === "running") as [string, RunEntry][],
    [runsLive],
  );
  const activity = useMemo(() => new Map(zones.map(z => [z.id, zoneActivity(z, cards, live, runsLive)])), [zones, cards, live, runsLive]);
  const links = useMemo(() => [...wires, ...subscriptions(zones, cards, wires)], [zones, cards, wires]);

  const fail = useCallback((e: unknown) => setToast({ text: e instanceof Error ? e.message : String(e) }), []);

  const run = useCallback(
    async (triggerId: string) => {
      const card = cd.cards.get(triggerId);
      if (!card) return;
      let payload: unknown;
      try {
        payload = payloadOf(card);
      } catch {
        setToast({ text: "Les données d'essai du déclencheur ne sont pas du JSON valide." });
        return;
      }
      try {
        await api.startRun(project.id, triggerId, payload);
        setToast(null);
      } catch (e) {
        fail(e);
      }
    },
    [cd, project.id, fail],
  );

  const decide = useCallback(
    (cardId: string, runId: string, approved: boolean) => api.decide(project.id, runId, cardId, approved).catch(fail),
    [project.id, fail],
  );
  const stop = useCallback((zoneId?: string) => api.stop(project.id, zoneId).catch(fail), [project.id, fail]);

  const toggleBeta = async () => {
    try {
      setProject(await api.patchProject(project.id, { betaBounded: !project.betaBounded }));
    } catch (e) {
      fail(e);
    }
  };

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
        data: {
          zone: z,
          summary: level === "zones",
          cost: cost?.perZone[z.id],
          activity: activity.get(z.id)!,
          onStop: readonly ? undefined : stop,
          onResize: onZoneResize,
        },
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
            data: {
              card: c,
              kind,
              cost: cost?.perCard[c.id],
              portColor: catalog.portTypes,
              live: (live[`card:${c.id}`] ?? undefined) as CardLive | undefined,
              bounds: (live[`bounds:${c.id}`] ?? undefined) as BoundsLive | undefined,
              onDecide: readonly ? undefined : decide,
            },
          },
        ];
      });
      return [...zoneNodes, ...cardNodes].map(keep);
    });
  }, [cards, zones, level, cost, activity, kindOf, catalog, onZoneResize, live, decide, stop, readonly]);

  // ---- Fils : au niveau Zones, les fils entre zones se fondent en un faisceau.
  const [selectedEdges, setSelectedEdges] = useState<Set<string>>(new Set());
  const edges: TypedEdge[] = useMemo(() => {
    const packet = (id: string) => {
      const l = live[`wire:${id}`] as WireLive | undefined;
      return l && now - l.at < PACKET_MS ? l : undefined;
    };
    if (level === "cards") {
      return links.map((w) => ({
        selectable: !w.id.startsWith("listen:"),
        deletable: !w.id.startsWith("listen:"),
        id: w.id,
        type: "typed" as const,
        source: w.source,
        sourceHandle: w.sourcePort,
        target: w.target,
        targetHandle: w.targetPort,
        selected: selectedEdges.has(w.id),
        data: { subscription: w.id.startsWith("listen:"), color: colorOf(portType(w.source, w.sourcePort, "out")), live: !!packet(w.id), items: packet(w.id)?.items },
      }));
    }
    const zoneOf = new Map(cards.map((c) => [c.id, c.zoneId]));
    const bundles = new Map<string, TypedEdge>();
    for (const w of links) {
      const zs = zoneOf.get(w.source);
      const zt = zoneOf.get(w.target);
      const s = zs ?? w.source;
      const t = zt ?? w.target;
      if (s === t) continue;
      const key = `bundle:${s}->${t}`;
      const b = bundles.get(key);
      if (b) {
        b.data!.bundle! += 1;
        if (packet(w.id)) b.data!.live = true;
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
        data: { subscription: w.id.startsWith("listen:"), color: colorOf(portType(w.source, w.sourcePort, "out")), live: !!packet(w.id), bundle: 1 },
      });
    }
    return [...bundles.values()];
  }, [level, links, cards, selectedEdges, live, now, colorOf, portType]);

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
      if (card && card.zoneId !== zone?.id) {
        if (card.zoneId && cd.zones.get(card.zoneId)?.entryCard === card.id) cd.patchZone(card.zoneId,{entryCard:""});
        cd.patchCard(node.id, { zoneId: zone?.id });
      }
    },
    [cd],
  );

  // ---- Fils typés : le serveur dit si c'est compatible et propose une carte pont.
  const addWire = useCallback(
    (source: string, sourcePort: string, target: string, targetPort: string) => {
      const owner = cd.cards.get(target)?.zoneId;
      if (owner && cd.zones.get(owner)?.entryCard === target) {
        setToast({text:"Cette entrée écoute déjà un événement. Retirez l’abonnement dans la zone."});
        return;
      }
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
    const card: CardInstance = { id, kind: kindId, label: kind.label, x: p.x - 100 + jitter(), y: p.y - 35 + jitter(), config: kindId === "agent" ? {mode:"llm"} : {} };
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

  const organize = () => {
    if (cd.zones.size || !cd.cards.size) return;
    const groups = groupColumns(Array.from(cd.cards.values()), id=>kindOf(id)?.family);
    cd.transact(()=>{
      for(const group of groups) {
        const id=newId("z");
        const x=group.cards[0].x-24;
        const y=Math.min(...group.cards.map(c=>c.y))-78;
        const bottom=Math.max(...group.cards.map(c=>c.y+(rf.getNode(c.id)?.measured?.height ?? 110)));
        cd.zones.set(id,{id,label:group.label,color:group.color,x,y,width:group.right+24-x,height:Math.max(260,bottom+36-y)});
        for(const c of group.cards) cd.patchCard(c.id,{zoneId:id});
      }
    });
    requestAnimationFrame(()=>rf.fitView({padding:0.1,duration:300}));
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
        {readonly ? <span className="demo-tag">Lecture seule</span> : <>
        <label className="beta-toggle" title="Cartes de commande, Bornes et Vérification : séquences validées par paliers">
          <input type="checkbox" checked={project.betaBounded} onChange={toggleBeta} />
          Automatisation bornée <span className="beta-tag">bêta</span>
        </label>
        {activeRuns.length > 0 && (
          <button className="stop" onClick={() => stop()} title="Arrêter toutes les exécutions en cours du projet">
            ■ Tout arrêter ({activeRuns.length})
          </button>
        )}
        <button
          className="primary"
          disabled={engineReady === false}
          onClick={() => {
            const triggers = cards.filter((c) => kindOf(c.kind)?.family === "trigger");
            const local = triggers.filter(c=>selectedZone && c.zoneId===selectedZone.id);
            const chosen = selectedCard && kindOf(selectedCard.kind)?.family === "trigger" ? selectedCard :
              local.length === 1 ? local[0] : triggers.length === 1 ? triggers[0] : undefined;
            if (chosen) run(chosen.id);
            else setToast({ text: triggers.length ? "Sélectionnez le déclencheur à exécuter." : "Ajoutez un déclencheur pour exécuter le flux." });
          }}
          title={engineReady === false ? "Le moteur d'exécution (Temporal) n'est pas connecté" : "Exécuter le flux depuis le déclencheur"}
        >
          ▶ Exécuter
        </button>
        <button className="primary" disabled title="Plan de déploiement OpenTofu : semaines 9 à 12">
          Déployer
        </button>
        </>}
      </header>

      <div className="body">
        {!readonly && <aside className="palette">
          <a className="env-jump" href={"#/environments/"+project.id}>Environnements ↗</a>
          <button className="add-zone" onClick={addZone}>
            + Zone
          </button>
          {!zones.length && cards.length>0 && <button className="add-zone" onClick={organize} title="Regrouper les cartes en place, sans modifier les fils">
            Organiser en zones
          </button>}
          {catalog.families
            .filter((f) => project.betaBounded || !catalog.cards.some((c) => c.family === f.id && c.beta))
            .map((f) => (
            <div key={f.id} className="family">
              <div className="family-label" style={{ color: FAMILY_COLOR[f.id] }}>
                {f.label}
              </div>
              {catalog.cards
                .filter((c) => c.family === f.id && (project.betaBounded || !c.beta))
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
        </aside>}

        <div className="flow" ref={wrapper} onPointerMove={onPointerMove} onPointerLeave={() => cd.setCursor(null)}>
          <ReactFlow<AnyNode, TypedEdge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            nodesDraggable={!readonly}
            nodesConnectable={!readonly}
            elementsSelectable={!readonly}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStop={onNodeDragStop}
            onConnect={readonly ? undefined : onConnect}
            fitView
            // À l'ouverture on reste au niveau Cartes, même si tout ne tient pas à l'écran.
            fitViewOptions={{ padding: 0.08, minZoom: 0.45 }}
            minZoom={0.15}
            maxZoom={2}
            deleteKeyCode={readonly ? null : ["Backspace", "Delete"]}
            // Une zone sélectionnée ne doit pas passer au-dessus de ses cartes.
            elevateNodesOnSelect={false}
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
          {!readonly && pending.length > 0 && (
            <div className="proposals">
              {pending.map((p) => (
                <div key={p.id} className="proposal">
                  <div className="proposal-head">
                    <strong>{p.proposedBy}</strong> propose d'exécuter <strong>« {cd.cards.get(p.trigger)?.label ?? p.trigger} »</strong>
                  </div>
                  <div className="proposal-reason">{p.reason}</div>
                  {!!p.payload && Object.keys(p.payload as object).length > 0 && <pre className="sample">{JSON.stringify(p.payload, null, 2)}</pre>}
                  <div className="decide">
                    <button className="primary" onClick={() => api.decideProposal(project.id, p.id, true).catch(fail)}>
                      Approuver et exécuter
                    </button>
                    <button onClick={() => api.decideProposal(project.id, p.id, false).catch(fail)}>Refuser</button>
                  </div>
                </div>
              ))}
            </div>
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

        {!readonly && selectedCard && (
          <CardInspector
            cd={cd}
            card={selectedCard}
            catalog={catalog}
            cost={cost?.perCard[selectedCard.id]}
            projectId={project.id}
            live={live[`card:${selectedCard.id}`] as CardLive | undefined}
            bounds={live[`bounds:${selectedCard.id}`] as BoundsLive | undefined}
            run={live[`card:${selectedCard.id}`] ? runsLive[(live[`card:${selectedCard.id}`] as CardLive).runId] : undefined}
            onRun={run}
            onError={fail}
          />
        )}
        {!readonly && selectedZone && (
          <ZoneInspector cd={cd} zone={selectedZone} cost={cost?.perZone[selectedZone.id]} activity={activity.get(selectedZone.id)!} catalog={catalog} onRun={run} onStop={stop} />
        )}
      </div>
    </div>
  );
}
