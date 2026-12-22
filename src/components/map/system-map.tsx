"use client";
/**
 * The project canvas graph (05). This file wires the pieces together: the
 * graph itself is built in graph-model.ts and laid out in layout.ts, the cards
 * and connectors are nodes.tsx / edges.tsx, focus and Escape live in
 * keyboard.ts and the node menu is node-menu.tsx. The floating tools are in
 * `components/canvas/`.
 *
 * Selection is URL state (PLAN §4.4): clicking a node opens
 * `?panel=service&service=<id>`, an edge `?panel=connection&binding=<id>`, and
 * whatever the URL selects is drawn selected — the canvas and the panels can
 * never disagree about what is open.
 */
import "./react-flow.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
  type Node,
} from "@xyflow/react";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { LockKeyhole, FlaskConical } from "lucide-react";
import { scaleOverlay } from "./simulation-comparison";
import { money } from "@/lib/view/cost";
import { Dialog } from "@/components/ui/dialog";
import { useProjectData } from "@/components/shell/project-context";
import { TopBarActions, ToolbarRight } from "@/components/shell/slots";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import {
  routeForBinding,
  routeForNode,
  selectionFromRoute,
  translateLegacySelect,
  type NodeRole,
} from "@/components/canvas/selection";
import { StagedEditConfirm } from "@/components/canvas/staged-edit-confirm";
import { ConnectServicesButton, FindService, type FindableNode } from "@/components/canvas/find-service";
import { CanvasControls, CanvasControlsPhone } from "@/components/canvas/canvas-controls";
import { AlertStrip, SimulateButton } from "@/components/canvas/alert-strip";
import { GimbalPill } from "@/components/canvas/gimbal-pill";
import { LiveRevision } from "@/components/canvas/live-revision";
import { ProposedChangeChip } from "@/components/canvas/proposed-change-chip";
import { useLiveTargets } from "@/components/canvas/use-live-targets";
import { PANELS } from "@/components/panels/registry";
import { useEnvironmentHealth } from "@/lib/client/environment-health";
import { useJson } from "@/lib/client/api";
import type { Revision } from "@/lib/domain/types";
import { DRIFT_POLL_MS, type DriftResponse } from "@/lib/drift";
import { cx } from "@/lib/format";
import { type BindingEdge, edgeTypes } from "./edges";
import { buildGraph, contextKey, diffKey, healthKey, manifestKey } from "./graph-model";
import { useMapKeyboard, useNodeFocus } from "./keyboard";
import { edgeHandles, layoutGraph, nodeHandles, nodeSize, variantFor, type Stratum } from "./layout";
import { NodeMenu } from "./node-menu";
import { nodeTypes, type MapNodeData } from "./nodes";
import { STRATA_ORDER, STRATUM_LABEL } from "./strata";
import { emptyViewHistory, recordView, travelView, type CanvasViewport } from "./view-history";
import { doubleClickViewport, MAP_MIN_ZOOM, MAP_MAX_ZOOM } from "./viewport";

/** Below this canvas width the graph stacks top-to-bottom (phone frame 05). */
const NARROW_PX = 640;

export function SystemMap() {
  const { project, selectedEnvId } = useProjectData();
  return (
    <ReactFlowProvider key={project.id + ":" + selectedEnvId}>
      <SystemMapInner />
    </ReactFlowProvider>
  );
}

interface MenuState {
  nodeId: string;
  x: number;
  y: number;
}

/** Width of the element, tracked — the layout direction follows the canvas, not the window. */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number | null] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

function SystemMapInner() {
  const { project, changesets, selectedEnvId, selectedEnv, deployments } = useProjectData();
  const rf = useReactFlow();
  const { zoom } = useViewport();
  const route = usePanelRoute();
  const simulation = route.panel === "simulate";
  const liveComparison = simulation && route.params.graph === "live";
  const phase = route.params.view || route.params.step;
  const simInspector = simulation && phase !== "running" && phase !== "run";
  const selection = selectionFromRoute(route.panel, route.params);
  const selectedNodeId = simulation ? null : selection.nodeId;
  const selectedBindingId = simulation ? null : selection.bindingId;
  const [binding, setBinding] = useState(false);
  const [bindFrom, setBindFrom] = useState<string | null>(null);
  const [bindPair, setBindPair] = useState<{ from: string; to: string } | null>(null);
  /** which node holds the graph's single tab stop */
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const liveTargets = useLiveTargets();
  const [hidden, setHidden] = useState<Stratum[]>([]);
  const [viewHistory, setViewHistory] = useState(emptyViewHistory);
  const restoredViewport = useRef<CanvasViewport | null>(null);
  const gestureStart = useRef<CanvasViewport | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  /** node the menu offered to remove; the plan is shown in a dialog */
  const [removing, setRemoving] = useState<string | null>(null);
  const [frame, width] = useWidth<HTMLDivElement>();
  const narrow = width !== null && width < NARROW_PX;

  const changeset = liveComparison ? undefined : changesets[selectedEnvId];
  const deployed = Boolean(selectedEnv?.deployedRevisionId);
  const { data: deployedRevision, error: revisionError } = useJson<{ revision: Revision }>(
    selectedEnv?.deployedRevisionId ? `/api/revisions/${selectedEnv.deployedRevisionId}` : null
  );
  const deployedManifest =
    deployedRevision && deployedRevision.revision.id === selectedEnv?.deployedRevisionId
      ? deployedRevision.revision.manifest
      : undefined;

  // Live means the deployed revision, never the unshipped working copy. When
  // it is absent/unavailable the comparison renders an explicit empty state.
  const liveGraphReady = !liveComparison || Boolean(deployedManifest);
  const m = liveComparison && deployedManifest ? deployedManifest : project.workingManifest;
  const overlay = simulation && !liveComparison ? scaleOverlay(m.services, route.params.service, route.params.replicas) : undefined;
  const simTargetId = overlay?.id;
  const simFrom = overlay?.from;
  const simTo = overlay?.to;
  const liveCost = changesets[selectedEnvId]?.cost?.currentMonthlyUsd;
  const { data: health } = useEnvironmentHealth(selectedEnvId, selectedEnv?.deployedRevisionId);

  /* Drift, from the same route Observe reads, only once something is deployed
     and on a slow cadence. A provider that cannot observe answers with an
     error; the canvas then simply shows no drift chips. */
  const { data: drift } = useJson<DriftResponse>(
    deployed ? `/api/environments/${selectedEnvId}/drift` : null,
    DRIFT_POLL_MS
  );

  /** Worst drift per node. `extra` rows have no node to sit on and are skipped. */
  const driftByNode = useMemo(() => {
    const byNode = new Map<string, MapNodeData["drift"]>();
    for (const it of drift?.items ?? [])
      if (it.nodeId && !byNode.has(it.nodeId))
        byNode.set(it.nodeId, { kind: it.kind, severity: it.severity, detail: it.detail });
    return byNode;
  }, [drift]);

  /** Inspect only a successful output of the currently recorded revision in this project and environment. */
  const outputs = deployments.find(d => d.projectId === project.id && d.environmentId === selectedEnvId &&
    d.status === "succeeded" && selectedEnv?.deployedRevisionId && d.revisionId === selectedEnv.deployedRevisionId)?.outputs;

  const exitBind = useCallback(() => {
    setBinding(false);
    setBindFrom(null);
  }, []);

  useEffect(() => exitBind(), [selectedEnvId, exitBind]);
  useEffect(() => {
    if (!simulation) return;
    exitBind();
    setMenu(null);
    setBindPair(null);
    setRemoving(null);
  }, [simulation, exitBind]);

  const { centerOn, focusNode } = useNodeFocus(rf);

  /** The node drawn for an id: a route folded into its service resolves to that service. */
  const resolveNode = useCallback(
    (id: string): { role: NodeRole; id: string } | null => {
      if (m.services.some((s) => s.id === id)) return { role: "service", id };
      if (m.resources.some((r) => r.id === id)) return { role: "resource", id };
      const r = m.routes.find((x) => x.id === id);
      if (!r) return null;
      const owners = m.bindings.filter((b) => b.from === id && b.capability === "http" && m.services.some((s) => s.id === b.to));
      return owners.length === 1 ? { role: "service", id: owners[0].to } : { role: "route", id };
    },
    [m]
  );

  // Legacy deep links, translated once into the panel route:
  // `?select=<nodeId>` (Security findings, old bookmarks) and `?review=1`.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const select = params.get("select");
    const review = params.get("review");
    if (!select && !review) return;
    if (review) {
      route.open("review");
      return;
    }
    const next = translateLegacySelect(select, resolveNode);
    if (next) route.open(next.panel, next.params);
    else {
      params.delete("select");
      const qs = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const closeMenu = useCallback(() => setMenu(null), []);

  /* When a panel closes, the caret goes back to the node it was about — but
     only if focus was in the panel (or dropped to the body with it), never
     stolen from somewhere the user moved on to. */
  const lastSelected = useRef<string | null>(null);
  const bindingFrom = selectedBindingId ? m.bindings.find((b) => b.id === selectedBindingId)?.from : undefined;
  const selectedForFocus = selectedNodeId ?? bindingFrom ?? null;
  useEffect(() => {
    if (route.panel) {
      if (selectedForFocus) lastSelected.current = selectedForFocus;
      return;
    }
    const back = lastSelected.current;
    lastSelected.current = null;
    if (!back) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    setFocusedId(back);
    focusNode(back);
  }, [route.panel, selectedForFocus, focusNode]);

  useMapKeyboard({
    menuNodeId: menu?.nodeId ?? null,
    binding,
    focusNode,
    closeMenu,
    exitBind,
  });

  const openRoute = route.open;
  const onNodeActivate = useCallback(
    (nodeId: string) => {
      if (simulation) return;
      setBindFrom((from) => {
        if (!binding) {
          const hit = resolveNode(nodeId);
          if (hit) {
            const next = routeForNode(hit.id, hit.role);
            openRoute(next.panel, next.params);
          }
          return null;
        }
        if (!from) return nodeId;
        if (from === nodeId) return null;
        setBindPair({ from, to: nodeId });
        return null;
      });
    },
    [binding, resolveNode, openRoute, simulation]
  );

  const mKey = manifestKey(m);
  const dKey = diffKey(changeset);
  const hKey = healthKey(health);
  const liveKey = liveTargets.join(",");
  const cKey = contextKey({ environment: selectedEnv, deployed, outputs });

  /* Structure and content of the graph: rebuilt only when the system, the
     changeset, health or the deployment touching it changes — never on
     selection or focus. */
  const { allRaw, allEdges } = useMemo(
    () =>
      buildGraph({
        manifest: m,
        deployedManifest,
        changeset,
        health,
        deployed,
        liveTargets,
        environment: selectedEnv,
        outputs,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mKey, dKey, hKey, liveKey, cKey, deployedManifest]
  );

  /* Hiding a layer is a view, not an edit — the nodes leave the drawing, the
     working system is untouched. */
  const hiddenKey = hidden.join(",");
  const { raw, edgeDefs } = useMemo(() => {
    if (hidden.length === 0) return { raw: allRaw, edgeDefs: allEdges };
    const kept = allRaw.filter((n) => !hidden.includes(n.stratum));
    const ids = new Set(kept.map((n) => n.id));
    return {
      raw: kept,
      edgeDefs: allEdges.filter((e) => ids.has(e.source) && ids.has(e.target)),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allRaw, allEdges, hiddenKey]);

  /* Dagre runs only when the shape of the graph (or the canvas direction)
     changes — not when a node is renamed, selected, focused or reports health. */
  const direction = narrow ? "TB" : "LR";
  const structureKey =
    direction +
    "//" +
    raw.map((n) => `${n.id}:${n.stratum}`).join("|") +
    "//" +
    edgeDefs.map((e) => `${e.source}>${e.target}`).join("|");

  const positions = useMemo(
    () =>
      layoutGraph(
        raw.map((n) => ({ id: n.id, stratum: n.stratum })),
        edgeDefs.map((e) => ({ source: e.source, target: e.target })),
        { direction }
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [structureKey]
  );

  // A new shape (or direction) is framed again; selection and health are not.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const restored = restoredViewport.current;
      restoredViewport.current = null;
      if (restored) void rf.setViewport(restored, { duration: 0 });
      else void rf.fitView({ padding: "9%", maxZoom: 1, duration: 0 });
    });
    return () => cancelAnimationFrame(id);
  }, [structureKey, rf, simInspector, liveComparison, liveGraphReady]);

  const { nodes, edges, nodeCount, order } = useMemo(() => {
    // Keyboard order follows the drawing: column by column, top to bottom.
    const order = [...raw]
      .sort((a, b) =>
        direction === "TB"
          ? (positions[a.id]?.y ?? 0) - (positions[b.id]?.y ?? 0)
          : STRATA_ORDER.indexOf(a.stratum) - STRATA_ORDER.indexOf(b.stratum) ||
            (positions[a.id]?.x ?? 0) - (positions[b.id]?.x ?? 0) ||
            (positions[a.id]?.y ?? 0) - (positions[b.id]?.y ?? 0)
      )
      .map((n) => n.id);
    const rank = new Map(order.map((id, i) => [id, i]));
    const roving = focusedId && rank.has(focusedId) ? focusedId : order[0];
    const firstServiceId = order.find((id) => raw.find((n) => n.id === id)?.stratum === "service") ?? order[0];
    const nav = (id: string, delta: -1 | 1) => {
      const at = rank.get(id) ?? 0;
      const next = order[(at + delta + order.length) % order.length];
      if (next) {
        setFocusedId(next);
        // The pan follows the keyboard.
        centerOn(next);
      }
    };

    // Only offer what system.bind will actually accept: nothing may target a
    // route, a route may only point at a service, and a ghost is not in the
    // working manifest at all, so it cannot be bound to anything.
    const routeIds = new Set(m.routes.map((r) => r.id));
    const serviceIds = new Set(m.services.map((s) => s.id));
    const liveIds = new Set([...m.services.map((s) => s.id), ...m.resources.map((r) => r.id), ...routeIds]);

    const bindState = (id: string): MapNodeData["bindState"] => {
      if (!binding || !liveIds.has(id)) return undefined;
      if (bindFrom === id) return "source";
      if (!bindFrom) return "candidate";
      if (routeIds.has(id)) return undefined;
      if (routeIds.has(bindFrom) && !serviceIds.has(id)) return undefined;
      return "candidate";
    };

    // Sizes and anchor points are known up front, so edges have real geometry
    // on the first paint rather than after a measurement pass.
    const nodes: Node<MapNodeData>[] = raw.map((n) => {
      const size = nodeSize(n.stratum, variantFor(direction));
      return {
        id: n.id,
        type: n.stratum,
        position: positions[n.id] ?? { x: 0, y: 0 },
        data: {
          ...n.data,
          ...(n.id === simTargetId && simTo !== simFrom ? {
            changed: `${simFrom} → ${simTo} replicas`, changedStatus: "Scaling",
          } : {}),
          selected: selectedNodeId === n.id,
          // Presentational, and merged here rather than in the structural memo
          // above on purpose: drift arrives on its own poll.
          drift: driftByNode.get(n.id),
          bindState: bindState(n.id),
          focused: n.id === roving,
          posLabel: `${(rank.get(n.id) ?? 0) + 1} of ${order.length}`,
          tour: n.id === firstServiceId ? "canvas-node" : undefined,
          variant: variantFor(direction),
          direction,
          onActivate: simulation ? undefined : () => onNodeActivate(n.id),
          onFocus: () => setFocusedId(n.id),
          onNav: (delta: -1 | 1) => nav(n.id, delta),
          onMenu: simulation ? undefined : (x: number, y: number) => setMenu({ nodeId: n.id, x, y }),
        },
        width: size.width,
        height: size.height,
        handles: nodeHandles(direction, size).map((h) => ({ ...h, position: h.position as Position })),
        draggable: false,
        selectable: false,
        focusable: false,
        connectable: false,
      };
    });

    const changedIds = new Set(raw.filter((n) => n.data.diff || n.data.changed).map((n) => n.id));
    if (simTargetId && simFrom !== simTo) changedIds.add(simTargetId);
    const edges: BindingEdge[] = edgeDefs.map((e) => ({
      ...e,
      ...edgeHandles(direction, positions[e.source], positions[e.target]),
      selected: e.id === selectedBindingId,
      data: {
        ...e.data!,
        highlighted:
          e.id === selectedBindingId ||
          e.source === selectedNodeId ||
          e.target === selectedNodeId ||
          changedIds.has(e.source) ||
          changedIds.has(e.target),
      },
    }));

    return { nodes, edges, nodeCount: order.length, order };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, edgeDefs, positions, direction, selectedNodeId, selectedBindingId, focusedId, binding, bindFrom, mKey, driftByNode, onNodeActivate, centerOn, simulation, simTargetId, simFrom, simTo]);

  const nameOf = (id: string) =>
    m.services.find((s) => s.id === id)?.name ??
    m.resources.find((r) => r.id === id)?.name ??
    m.routes.find((r) => r.id === id)?.host ??
    // A ghost is not in the working copy, but it is on the map.
    allRaw.find((n) => n.id === id)?.data.name ??
    id;

  /** Which remove action a node needs, or null when it is not editable. */
  const removeSpec = (id: string) => {
    if (m.services.some((s) => s.id === id))
      return { actionId: "system.removeService", input: { serviceId: id }, verb: "Remove" };
    if (m.resources.some((r) => r.id === id))
      return { actionId: "system.removeResource", input: { resourceId: id }, verb: "Remove" };
    if (m.routes.some((r) => r.id === id))
      return { actionId: "system.removeRoute", input: { routeId: id }, verb: "Unpublish" };
    return null;
  };

  const pick = (nodeId: string) => {
    onNodeActivate(nodeId);
    setFocusedId(nodeId);
    centerOn(nodeId);
  };

  const findable: FindableNode[] = order.map((id) => {
    const n = raw.find((x) => x.id === id)!;
    return { id, name: n.data.name, detail: n.data.roleLabel };
  });

  const bindingCount = m.bindings.length;
  const menuSpec = menu ? removeSpec(menu.nodeId) : null;
  const panelOpen = route.panel !== null;
  const widePanel = route.panel ? PANELS[route.panel].presentation === "wide" : false;
  const selectedService = selectedNodeId ? m.services.find((s) => s.id === selectedNodeId) : undefined;
  const toggleBind = () => (binding ? exitBind() : setBinding(true));
  const snapshot = () => ({ viewport: rf.getViewport(), hidden });
  const remember = () => {
    const before = snapshot();
    setViewHistory((history) => recordView(history, before));
  };
  const travel = (direction: "undo" | "redo") => {
    const next = travelView(viewHistory, snapshot(), direction);
    if (!next) return;
    setViewHistory(next.history);
    if (hidden.join(",") !== next.view.hidden.join(",")) {
      restoredViewport.current = next.view.viewport;
      setHidden(next.view.hidden);
    }
    void rf.setViewport(next.view.viewport, { duration: 0 });
  };
  const duration = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 160;
  const layers = (["route", "service", "resource"] as Stratum[])
    .filter((s) => allRaw.some((n) => n.stratum === s))
    .map((s) => ({
      label: STRATUM_LABEL[s],
      hidden: hidden.includes(s),
      onToggle: () => {
        remember();
        setHidden((h) => (h.includes(s) ? h.filter((x) => x !== s) : [...h, s]));
      },
    }));
  const controls = {
    zoom,
    onZoomIn: () => { remember(); void rf.zoomIn({ duration: duration() }); },
    onZoomOut: () => { remember(); void rf.zoomOut({ duration: duration() }); },
    onZoomReset: () => { remember(); void rf.zoomTo(1, { duration: duration() }); },
    onFit: () => { remember(); void rf.fitView({ padding: "9%", maxZoom: 1, duration: duration() }); },
    onAutoLayout: () => {
      remember();
      if (hidden.length) setHidden([]); // Rebuild the full model layout, then fit the restored graph.
      else void rf.fitView({ padding: "9%", maxZoom: 1, duration: duration() });
    },
    onUndo: travelView(viewHistory, snapshot(), "undo") ? () => travel("undo") : undefined,
    onRedo: travelView(viewHistory, snapshot(), "redo") ? () => travel("redo") : undefined,
    layers: layers.length > 1 ? layers : undefined,
  };

  return (
    <div ref={frame} className="relative flex h-full min-h-0 flex-1 flex-col">
      <TopBarActions>
        {simulation ? <Button variant="quiet" onClick={route.close} aria-label="Exit simulation">
          <span className="hidden sm:inline">Exit simulation</span><span className="sm:hidden">Exit</span>
        </Button> : <>
          {!narrow && <ConnectServicesButton active={binding} onToggle={toggleBind} disabled={m.services.length + m.resources.length < 2} />}
          <FindService nodes={findable} onPick={pick} compact={narrow} />
        </>}
      </TopBarActions>
      {simulation && <ToolbarRight>
        <span className="text-sm text-ink-mute" title="Monthly estimate of the deployed configuration, not an invoice">Live estimate {money(liveCost ?? NaN, { perMonth: true })}</span>
        <Button variant="quiet" onClick={() => route.open("review")}>Review</Button>
      </ToolbarRight>}

      {/* One tab stop for the whole graph: the nodes rove the tabIndex
          between themselves and arrow keys walk the drawn order. */}
      <div
        role="application"
        aria-label={simulation ? `Read-only ${liveComparison ? "deployed" : "simulation"} graph for ${project.name}` : `Canvas for ${project.name}: ${nodeCount} node${nodeCount === 1 ? "" : "s"} and ${bindingCount} connection${bindingCount === 1 ? "" : "s"}. Arrow keys move between nodes; Enter opens one; each node names what it is connected to. Press F to find a service, slash to ask Gimbal.`}
        className={cx("min-h-0 min-w-0 flex-1", simInspector && "lg:mr-[492px]")}
        onDoubleClickCapture={(event) => {
          if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
          if (event.ctrlKey || event.button > 1) return;
          const hit = event.target;
          if (!(hit instanceof Element) || !hit.closest(".react-flow__pane") || hit.closest(".nopan")) return;
          // D3's double-click animation has no duration prop. Intercept only
          // reduced-motion gestures and apply the same result immediately.
          event.preventDefault();
          event.stopPropagation();
          const bounds = event.currentTarget.getBoundingClientRect();
          void rf.setViewport(
            doubleClickViewport(rf.getViewport(), { x: event.clientX - bounds.left, y: event.clientY - bounds.top }, event.shiftKey),
            { duration: 0 }
          );
        }}
      >
        {liveComparison && !deployedManifest ? <div className="grid h-full place-items-center p-6">
          <p role="status" className="max-w-xs text-center text-sm text-ink-mute">
            {!deployed ? "No live deployment in this environment yet." : revisionError ? "The deployed revision is unavailable." : "Loading the deployed revision…"}
          </p>
        </div> : simulation && nodeCount === 0 ? <div className="grid h-full place-items-center text-sm text-ink-mute">No nodes in this configuration.</div> : <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          // React Flow's own selection state would fight the controlled
          // arrays; `selected` is derived from the URL instead. An edge stays
          // clickable because onEdgeClick is set.
          elementsSelectable={false}
          edgesFocusable={false}
          // Every node carries explicit width/height before the first paint,
          // so culling is safe; under ~60 nodes fitView shows everything anyway.
          onlyRenderVisibleElements={nodeCount > 60}
          onEdgeClick={simulation ? undefined : (_, edge) => {
            const next = routeForBinding(edge.id);
            route.open(next.panel, next.params);
          }}
          onPaneClick={() => setMenu(null)}
          onMoveStart={(event, viewport) => { if (event) gestureStart.current = viewport; }}
          onMoveEnd={(event, viewport) => {
            const before = gestureStart.current;
            gestureStart.current = null;
            if (event && before && (before.x !== viewport.x || before.y !== viewport.y || before.zoom !== viewport.zoom)) {
              setViewHistory((history) => recordView(history, { viewport: before, hidden }));
            }
          }}
          zoomOnScroll
          panOnDrag
          panOnScroll={false}
          minZoom={MAP_MIN_ZOOM}
          maxZoom={MAP_MAX_ZOOM}
          fitView
          // v13 reads bare numbers as pixels; 9% per side matches v12's legacy 0.22.
          fitViewOptions={{ padding: "9%", maxZoom: 1 }}
          proOptions={{ hideAttribution: true }}
          className="zenith-canvas"
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} />
        </ReactFlow>}
      </div>

      {/* top-left: what is wrong right now, or (behind a panel) what is live */}
      <div className={cx("pointer-events-none absolute top-4 left-4 z-10 flex max-w-[calc(100%-2rem)] flex-wrap items-start gap-3 [&>*]:pointer-events-auto", simulation && "top-1 lg:left-7 lg:top-3")}>
        {simulation ? (
          <div className="flex max-w-full flex-wrap items-center gap-3 lg:gap-5">
            <SegmentedControl<"live"|"simulation"> label="Canvas comparison" appearance="tinted" value={liveComparison ? "live" : "simulation"}
              options={[{ value: "live", label: "Live" }, { value: "simulation", label: <span className="inline-flex items-center gap-1.5"><FlaskConical size={15} aria-hidden/> Simulation</span> }]}
              onChange={(choice) => route.set({ graph: choice === "live" ? "live" : undefined })} />
            <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-mute"><LockKeyhole size={14} aria-hidden/> Production unchanged</span>
          </div>
        ) : panelOpen ? (
          !widePanel && <LiveRevision variant="badge" className="hidden lg:flex" />
        ) : (
          <>
            <AlertStrip />
            {!narrow && <SimulateButton serviceId={selectedService?.id} serviceName={selectedService?.name} />}
          </>
        )}
        {revisionError && !simulation && (
          <p role="status" className="rounded-ctl border border-warn/30 bg-warn-dim px-3 py-1.5 text-[12px] text-warn">
            Deployed configuration unavailable. Removed connections will appear when it reconnects.
          </p>
        )}
        {binding && (
          <p role="status" className="rounded-ctl border border-signal bg-signal-dim px-3 py-1.5 text-[13px] text-ink">
            {bindFrom ? `Connecting ${nameOf(bindFrom)} — pick what it should reach.` : "Pick the service to connect from."}{" "}
            <span className="text-ink-mute">Esc to stop.</span>
          </p>
        )}
      </div>

      {!panelOpen && !narrow && <CanvasControls {...controls} className="absolute bottom-4 left-4 z-10" />}
      {!panelOpen && !narrow && <LiveRevision variant="corner" className="absolute right-6 bottom-6 z-10" />}

      {/* bottom-centre: the proposed change above the Gimbal pill (no panel), or alone beside a side panel */}
      <div
        className={cx(
          "pointer-events-none absolute bottom-[max(12px,env(safe-area-inset-bottom))] z-10 flex flex-col items-center gap-2 lg:bottom-4 lg:gap-3 [&>*]:pointer-events-auto",
          panelOpen ? "left-4 right-4 lg:right-[500px]" : "inset-x-3 lg:inset-x-4",
          widePanel && "hidden"
        )}
      >
        {!simulation && <ProposedChangeChip className={cx(panelOpen && "max-lg:hidden")} />}
        {!panelOpen &&
          (narrow ? (
            <>
              <SimulateButton serviceId={selectedService?.id} serviceName={selectedService?.name} />
              <div aria-label="Canvas actions" role="group" className="flex w-full items-center justify-between gap-1">
                <CanvasControlsPhone {...controls} className="px-2 sm:px-3.5" />
                <GimbalPill className="px-3" />
                <ConnectServicesButton
                  active={binding} onToggle={toggleBind} disabled={m.services.length + m.resources.length < 2}
                  shortLabel className="px-2 sm:px-4"
                />
              </div>
            </>
          ) : (
            <GimbalPill />
          ))}
      </div>

      {menu && (
        <NodeMenu
          x={menu.x}
          y={menu.y}
          name={nameOf(menu.nodeId)}
          canRemove={Boolean(menuSpec)}
          onInspect={() => {
            setMenu(null);
            pick(menu.nodeId);
          }}
          onConnect={() => {
            setMenu(null);
            setBinding(true);
            setBindFrom(menu.nodeId);
          }}
          onRemove={() => {
            setMenu(null);
            setRemoving(menu.nodeId);
          }}
          onClose={() => {
            const id = menu.nodeId;
            setMenu(null);
            focusNode(id);
          }}
        />
      )}

      <Dialog
        open={Boolean(bindPair)}
        onClose={() => setBindPair(null)}
        width={520}
        title="Connect these two"
        description={bindPair ? `${nameOf(bindPair.from)} → ${nameOf(bindPair.to)}` : undefined}
      >
        {bindPair && (
          <StagedEditConfirm
            actionId="system.bind"
            input={{ from: bindPair.from, to: bindPair.to }}
            label="Preview the connection"
            onDone={() => {
              setBindPair(null);
              exitBind();
            }}
            onCancel={() => setBindPair(null)}
          />
        )}
      </Dialog>

      <Dialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        width={520}
        title={removing ? `Remove ${nameOf(removing)}?` : undefined}
        description="Removing takes it out of the working system. Nothing changes in a running environment until you deploy."
      >
        {removing && removeSpec(removing) && (
          <StagedEditConfirm
            actionId={removeSpec(removing)!.actionId}
            input={removeSpec(removing)!.input}
            label={`${removeSpec(removing)!.verb} ${nameOf(removing)}`}
            variant="danger"
            confirmName={nameOf(removing)}
            confirmWhen="high-risk"
            onDone={() => {
              setRemoving(null);
              route.close();
            }}
            onCancel={() => setRemoving(null)}
          />
        )}
      </Dialog>
    </div>
  );
}
