import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
  forwardRef,
  useImperativeHandle,
  type CSSProperties,
} from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  getViewportForBounds,
  applyNodeChanges,
  Handle,
  Position,
  SelectionMode,
  useNodesState,
  useReactFlow,
  useViewport,
  useStore,
  useNodesInitialized,
  useUpdateNodeInternals,
  type Node,
  type NodeProps,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type {
  Connection,
  GraphModel,
  GraphOptions,
  Point,
  Slide,
  RoutedPath,
  RouteKind,
  PortSide,
} from "./types";
import "./canvas.css";

type SlidePort = { id: string; side: PortSide; offset: number };
type SlideData = {
  slide: Slide;
  preview: ReturnType<GraphOptions["getPreview"]>;
  active: boolean;
  fixed: boolean;
  next: string | null;
  inlets: SlidePort[];
  outlets: SlidePort[];
  dimmed?: boolean;
};
type SlideNode = Node<SlideData, "slide">;
type RouteData = {
  meta: Connection;
  route: RoutedPath;
  targetNumber: number;
  subdued: boolean;
  emphasized: boolean;
  sourceNumber: number;
  hover: (value: string | null) => void;
  select: (edge: Connection) => void;
};
type RouteEdge = Edge<RouteData, "route">;
const W = 190,
  H = 118;
const routeStyles: Record<RouteKind, { label: string; color: string }> = {
  default: { label: "По умолчанию", color: "#839df5" },
  additional: { label: "Дополнительные", color: "#59cba3" },
  return: { label: "Возвраты", color: "#edb66a" },
};
const allPaths = { default: true, additional: true, return: true };

const Thumbnail = memo(function Thumbnail({
  id,
  data,
  selected,
}: NodeProps<SlideNode>) {
  const updateInternals = useUpdateNodeInternals();
  useEffect(() => {
    updateInternals(id);
  }, [id, data.inlets, data.outlets, updateInternals]);
  return (
    <div
      data-tree-slide={id}
      data-drag-slide={id}
      tabIndex={0}
      title={`Слайд ${data.slide.number}: ${data.slide.title}`}
      className={`mind-node mind-slide free-map-node flow-slide ${selected ? "group-selected" : ""} ${data.active ? "selected" : ""} ${data.fixed ? "fixed-start" : ""} ${data.dimmed ? "route-unrelated" : ""}`}
    >
      <div className="map-slide-preview">
        {data.preview?.html ? (
          <iframe
            title={`Миниатюра слайда ${data.slide.number}`}
            src={data.preview.src}
            loading="lazy"
            tabIndex={-1}
            aria-hidden
          />
        ) : (
          data.preview && (
            <img
              alt=""
              src={data.preview.src}
              loading="lazy"
              draggable={false}
            />
          )
        )}
      </div>
      <strong className="map-slide-number">{data.slide.number}</strong>
      <span className="tree-next" data-next={data.next || ""}>
        {data.next ? `Далее → ${data.next}` : "Нет перехода Далее"}
      </span>
      <Handle
        type="target"
        position={Position.Left}
        id="in"
        className="mind-link-in"
        data-link-target={id}
        aria-label={`Вход перехода: Слайд ${data.slide.number}`}
      />
      {[...data.inlets, ...data.outlets].map((port) => (
        <Handle
          key={port.id}
          type={port.id.startsWith("in-") ? "target" : "source"}
          position={port.side as Position}
          id={port.id}
          className="route-inlet"
          isConnectable={false}
          style={
            port.side === "left" || port.side === "right"
              ? { top: port.offset }
              : {
                  left: port.offset,
                  right: "auto",
                  top: port.side === "top" ? -4 : "auto",
                  bottom: port.side === "bottom" ? -4 : "auto",
                  transform: "translate(-50%, 0)",
                }
          }
          aria-hidden
        />
      ))}
      <Handle
        type="source"
        position={Position.Right}
        id="out"
        className="mind-link-out next"
        data-link-source={id}
        data-link-direction="next"
        aria-label={`Добавить переход: Слайд ${data.slide.number}`}
      />
    </div>
  );
});

function Route(props: EdgeProps<RouteEdge>) {
  const { zoom } = useViewport(),
    data = props.data!;
  const route = data.route;
  const d = route.d,
    color = routeStyles[route.kind].color,
    arrow = "route-arrow-" + props.id.replace(/[^\w-]/g, "-");
  return (
    <>
      <defs>
        <marker
          id={arrow}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerUnits="userSpaceOnUse"
          markerWidth={props.selected ? 7 / zoom : route.arrow}
          markerHeight={props.selected ? 7 / zoom : route.arrow}
          orient="auto"
        >
          <path d="M1 1L9 5L1 9Z" fill={color} />
        </marker>
      </defs>
      <path
        d={d}
        className="mind-wire-halo"
        opacity={data.subdued ? 0 : 1}
        pointerEvents="none"
      />
      <path
        d={d}
        className={`mind-wire ${props.selected ? "edge-selected" : ""}`}
        data-edge-key={props.id}
        data-route-kind={route.kind}
        data-source-side={route.sourceSide}
        data-target-side={route.targetSide}
        data-route-points={JSON.stringify(route.points)}
        opacity={data.subdued ? 0.18 : 1}
        style={{
          stroke: color,
          strokeDasharray: data.meta.isDefault ? undefined : "6 5",
        }}
        markerEnd={`url(#${arrow})`}
      />
      <circle
        cx={route.end.x}
        cy={route.end.y}
        r={2.5}
        fill={color}
        opacity={data.subdued ? 0.18 : 1}
        pointerEvents="none"
      />
      {(data.emphasized || route.kind === "return") && zoom >= 0.4 && (
        <g
          className="route-destination"
          transform={`translate(${route.label.x},${route.label.y}) scale(${1 / zoom})`}
          opacity={data.subdued ? 0.12 : 1}
          pointerEvents="none"
        >
          <rect x={-32} y={-10} width={64} height={20} rx={3} />
          <text textAnchor="middle" dominantBaseline="central">
            {data.emphasized
              ? `${data.sourceNumber} → ${data.targetNumber}`
              : `К ${data.targetNumber}`}
          </text>
        </g>
      )}
      <path
        d={d}
        className="mind-edge-hit"
        role="button"
        tabIndex={0}
        data-edge-source={props.source}
        data-edge-target={props.target}
        data-edge-link={data.meta.linkId}
        data-edge-direction="next"
        aria-label={`${route.kind === "return" ? "Возврат" : "Переход"} на слайд ${data.targetNumber}`}
        onPointerEnter={() => data.hover(props.id)}
        onPointerLeave={() => data.hover(null)}
        onPointerDown={(e) => {
          e.stopPropagation();
          data.select(data.meta);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            data.select(data.meta);
          }
        }}
      />
    </>
  );
}

const nodeTypes = { slide: Thumbnail },
  edgeTypes = { route: Route };

export type GraphHandle = {
  focus: (id: string) => void;
  positions: () => Record<string, Point>;
  fit: () => void;
  cancel: () => void;
};
type Props = GraphOptions & GraphModel;
const Canvas = forwardRef<GraphHandle, Props>(function Canvas(options, ref) {
  const snapshot = options;
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);
  const [isolate, setIsolate] = useState(false);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const currentFocus = snapshot.config.slides.some(
    (slide) => slide.id === (focusedId || snapshot.active),
  )
    ? focusedId || snapshot.active
    : snapshot.config.slides[0]?.id;
  const [visiblePaths, setVisiblePaths] = useState(allPaths);
  const kinds = useMemo(
    () => window.CLMMap.connectionKinds(snapshot.config),
    [snapshot.config],
  );
  const [nodes, setNodes] = useNodesState<SlideNode>([]),
    [pan, setPan] = useState(false),
    [selected, setSelected] = useState<Connection | null>(null),
    [remap, setRemap] = useState(false);
  const api = useReactFlow<SlideNode, RouteEdge>(),
    { zoom } = useViewport(),
    start = useRef({ x: 0, y: 0 }),
    initial = useRef(true);
  const connecting = useRef<{
    edge: Connection;
    done: boolean;
    reconnecting?: boolean;
  } | null>(null);
  const initialized = useNodesInitialized(),
    dimensions = useStore((s) => `${s.width}:${s.height}`);
  async function fitNow() {
    const ns = api.getNodes(),
      element = host.current;
    if (!ns.length || !element?.clientWidth || !element.clientHeight) return;
    const points = Object.fromEntries(ns.map((n) => [n.id, n.position]));
    let next = { x: 0, y: 0, zoom: 1 };
    for (let pass = 0; pass < 2; pass++) {
      const paths = window.CLMMap.routes(snapshot.config, points, next.zoom);
      const focus = isolate ? currentFocus : null;
      const nearby = new Set(focus ? [focus] : []);
      const shownPaths = Object.entries(paths).filter(([id, path]) => {
        if (!visiblePaths[path.kind]) return false;
        const [source] = id.split("|"),
          index = snapshot.config.slides.findIndex(
            (slide) => slide.id === source,
          ),
          target = window.CLMRoutes.connections(snapshot.config, index).find(
            (link) => source + "|" + link.id === id,
          )?.target;
        if (focus && source !== focus && target !== focus) return false;
        nearby.add(source);
        if (target) nearby.add(target);
        return true;
      });
      const all = [
        ...ns
          .filter((n) => !focus || nearby.has(n.id))
          .flatMap((n) => [
            n.position,
            { x: n.position.x + W, y: n.position.y + H },
          ]),
        ...shownPaths.flatMap(([, path]) => path.points),
      ];
      const left = Math.min(...all.map((p) => p.x)) - 16,
        top = Math.min(...all.map((p) => p.y)) - 16;
      const right = Math.max(...all.map((p) => p.x)) + 16,
        bottom = Math.max(...all.map((p) => p.y)) + 16;
      next = getViewportForBounds(
        { x: left, y: top, width: right - left, height: bottom - top },
        element.clientWidth,
        element.clientHeight,
        0.04,
        1,
        0.08,
      );
    }
    await api.setViewport(next, { duration: 0 });
  }
  const fit = () => {
    requestAnimationFrame(() => {
      void fitNow();
    });
  };
  const positions = () =>
    Object.fromEntries(api.getNodes().map((n) => [n.id, n.position]));
  useImperativeHandle(ref, () => ({
    focus: (id) => {
      setSelected(null);
      setRemap(false);
      setIsolate(false);
      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === id })));
      const node = api.getNode(id);
      if (node)
        void api.setCenter(node.position.x + W / 2, node.position.y + H / 2, {
          zoom: 1,
          duration: 0,
        });
    },
    positions,
    fit,
    cancel: () => {
      setSelected(null);
      setRemap(false);
    },
  }));
  useLayoutEffect(() => {
    const points = window.CLMMap.layout(snapshot.config);
    const portPlan = window.CLMMap.routes(snapshot.config, points);
    const inlets = Object.fromEntries(
      snapshot.config.slides.map((slide) => [slide.id, [] as SlidePort[]]),
    );
    const outlets = Object.fromEntries(
      snapshot.config.slides.map((slide) => [slide.id, [] as SlidePort[]]),
    );
    snapshot.config.slides.forEach((source, i) =>
      window.CLMRoutes.connections(snapshot.config, i).forEach((link) => {
        const port = portPlan[source.id + "|" + link.id];
        if (port && inlets[link.target]) {
          inlets[link.target].push({
            id: "in-" + source.id + "|" + link.id,
            side: port.targetSide,
            offset:
              port.targetSide === "left" || port.targetSide === "right"
                ? port.end.y - points[link.target].y
                : port.end.x - points[link.target].x,
          });
          outlets[source.id].push({
            id: "out-" + source.id + "|" + link.id,
            side: port.sourceSide,
            offset:
              port.sourceSide === "left" || port.sourceSide === "right"
                ? port.start.y - points[source.id].y
                : port.start.x - points[source.id].x,
          });
        }
      }),
    );
    setNodes((old) =>
      snapshot.config.slides.map((slide, i) => ({
        ...old.find((n) => n.id === slide.id),
        id: slide.id,
        type: "slide",
        position: points[slide.id],
        width: W,
        height: H,
        draggable: i !== 0,
        selected: old.find((n) => n.id === slide.id)?.selected || false,
        data: {
          slide,
          inlets: inlets[slide.id],
          outlets: outlets[slide.id],
          preview: options.getPreview(slide),
          active: slide.id === snapshot.active,
          fixed: i === 0,
          next: window.CLMRoutes.target(snapshot.config, i, "next"),
        },
      })),
    );

    setSelected((old) => {
      if (!old) return null;
      const index = snapshot.config.slides.findIndex(
          (s) => s.id === old.source,
        ),
        links = window.CLMRoutes.connections(snapshot.config, index),
        link = links.find((l) => l.id === old.linkId);
      return link
        ? {
            ...old,
            target: link.target,
            isDefault: snapshot.config.navigation?.slides?.[old.source]
              ?.defaultLink
              ? snapshot.config.navigation.slides[old.source].defaultLink ===
                link.id
              : links[0]?.id === link.id,
          }
        : null;
    });
  }, [snapshot.config, snapshot.active, options.getPreview]);
  useEffect(() => {
    if (
      initial.current &&
      initialized &&
      nodes.length &&
      dimensions.split(":").every((n) => Number(n) > 0)
    ) {
      initial.current = false;
      requestAnimationFrame(
        () =>
          void fitNow().then(() =>
            requestAnimationFrame(() => {
              setReady(true);
            }),
          ),
      );
    }
  }, [initialized, dimensions, nodes.length]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        !host.current?.getClientRects().length ||
        document.querySelector("dialog[open]")
      )
        return;
      if (e.key === "Escape") {
        setSelected(null);
        setRemap(false);
        setIsolate(false);
        setHoveredNode(null);
        setNodes((ns) => ns.map((n) => ({ ...n, selected: false })));
      }
      if (
        (e.key === "Delete" || e.key === "Backspace") &&
        selected &&
        !(e.target as Element).closest(
          "input,textarea,select,[contenteditable=true]",
        )
      ) {
        e.preventDefault();
        options.onDeleteConnection(selected);
      }
    }
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [selected]);
  const planned = useMemo(
    () =>
      window.CLMMap.routes(
        snapshot.config,
        Object.fromEntries(nodes.map((n) => [n.id, n.position])),
        zoom,
      ),
    [snapshot.config, nodes, zoom],
  );
  useEffect(() => {
    if (hovered && !planned[hovered]) setHovered(null);
  }, [hovered, planned]);
  useEffect(() => {
    if (
      selected &&
      !visiblePaths[kinds[selected.source + "|" + selected.linkId]]
    ) {
      setSelected(null);
      setRemap(false);
    }
    if (hovered && !visiblePaths[kinds[hovered]]) setHovered(null);
  }, [visiblePaths, kinds, selected, hovered]);
  const emphasized =
    hovered || (selected ? selected.source + "|" + selected.linkId : null);
  const focusedNode = isolate ? currentFocus : !emphasized ? hoveredNode : null;
  const neighbors = new Set(focusedNode ? [focusedNode] : []);
  if (focusedNode)
    snapshot.config.slides.forEach((slide, i) =>
      window.CLMRoutes.connections(snapshot.config, i).forEach((link) => {
        if (
          visiblePaths[kinds[slide.id + "|" + link.id]] &&
          (slide.id === focusedNode || link.target === focusedNode)
        ) {
          neighbors.add(slide.id);
          neighbors.add(link.target);
        }
      }),
    );
  const displayNodes = nodes.map((node) => ({
    ...node,
    data: { ...node.data, dimmed: !!focusedNode && !neighbors.has(node.id) },
  }));
  const mainIds = window.CLMMap.mainPath(snapshot.config);
  const mainNodes = mainIds
    .map((id) => nodes.find((node) => node.id === id))
    .filter((node): node is SlideNode => !!node);
  const showRoad =
    window.CLMMap.automatic(snapshot.config) &&
    !nodes.some((node) => node.dragging) &&
    mainNodes.length > 1 &&
    mainNodes.every(
      (node) => Math.abs(node.position.y - mainNodes[0].position.y) < 0.01,
    );
  const roadLeft = Math.min(...mainNodes.map((node) => node.position.x)) - 24;
  const roadRight =
    Math.max(...mainNodes.map((node) => node.position.x)) + W + 24;
  const edges: RouteEdge[] = snapshot.config.slides.flatMap((slide, i) => {
    const links = window.CLMRoutes.connections(snapshot.config, i),
      rule = snapshot.config.navigation?.slides?.[slide.id];
    return links
      .filter((l) => nodes.some((n) => n.id === l.target))
      .map((link, j) => {
        const meta = {
          source: slide.id,
          target: link.target,
          linkId: link.id,
          isDefault: rule?.defaultLink ? rule.defaultLink === link.id : j === 0,
        };
        return {
          id: slide.id + "|" + link.id,
          hidden:
            !visiblePaths[kinds[slide.id + "|" + link.id]] ||
            (isolate &&
              !!focusedNode &&
              slide.id !== focusedNode &&
              link.target !== focusedNode),
          type: "route",
          source: slide.id,
          target: link.target,
          sourceHandle: "out-" + slide.id + "|" + link.id,
          targetHandle: "in-" + slide.id + "|" + link.id,
          reconnectable:
            selected?.source === slide.id && selected.linkId === link.id
              ? "target"
              : false,
          selected:
            selected?.source === slide.id && selected.linkId === link.id,
          data: {
            meta,
            route: planned[slide.id + "|" + link.id],
            targetNumber: snapshot.config.slides.find(
              (s) => s.id === link.target,
            )!.number,
            sourceNumber: slide.number,
            emphasized:
              emphasized === slide.id + "|" + link.id ||
              (!!focusedNode &&
                (slide.id === focusedNode || link.target === focusedNode)),
            subdued:
              (!!emphasized && emphasized !== slide.id + "|" + link.id) ||
              (!!focusedNode &&
                slide.id !== focusedNode &&
                link.target !== focusedNode),
            hover: setHovered,
            select: (edge: Connection) => {
              setSelected(edge);
              setRemap(false);
            },
          },
        };
      });
  });
  function moved() {
    const points = positions(),
      before = window.CLMMap.layout(snapshot.config),
      first = Object.keys(points).find(
        (id) =>
          id !== snapshot.config.slides[0]?.id &&
          (points[id].x !== before[id]?.x || points[id].y !== before[id]?.y),
      );
    if (first) options.onMove(first, points[first], points);
  }
  const count = nodes.filter((n) => n.selected).length;
  function finishConnection(event: MouseEvent | TouchEvent) {
    const state = connecting.current;
    connecting.current = null;
    if (!state || state.done) return;
    const point = "changedTouches" in event ? event.changedTouches[0] : event;
    const element = document.elementFromPoint(point.clientX, point.clientY),
      target =
        element?.closest<HTMLElement>("[data-tree-slide]")?.dataset.treeSlide ||
        element?.closest<HTMLElement>(".react-flow__node")?.dataset.id;
    if (target && target !== state.edge.source)
      options.onConnect(state.edge, target);
  }
  return (
    <>
      <div className="mind-view-tools">
        <div
          className="map-route-legend"
          role="group"
          aria-label="Видимость путей"
        >
          {(Object.keys(routeStyles) as RouteKind[]).map((kind) => (
            <button
              key={kind}
              type="button"
              className="map-route-filter"
              data-route-filter={kind}
              aria-label={routeStyles[kind].label}
              aria-pressed={visiblePaths[kind]}
              style={
                { "--route-color": routeStyles[kind].color } as CSSProperties
              }
              onClick={() =>
                setVisiblePaths((old) => ({ ...old, [kind]: !old[kind] }))
              }
            >
              <svg width="25" height="14" viewBox="0 0 25 14" aria-hidden>
                <path
                  d="M0 7H25"
                  stroke="currentColor"
                  strokeDasharray={kind === "additional" ? "4 3" : undefined}
                />
                <circle
                  cx="12.5"
                  cy="7"
                  r="4"
                  fill="#242d3b"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
              </svg>
              <span>{routeStyles[kind].label}</span>
              <small>
                {Object.values(kinds).filter((value) => value === kind).length}
              </small>
            </button>
          ))}
          <button
            type="button"
            className="map-route-reset"
            aria-label="Показать все пути"
            onClick={() => setVisiblePaths(allPaths)}
          >
            Все
          </button>
          <button
            type="button"
            className="map-route-reset"
            aria-label="Скрыть все пути"
            onClick={() =>
              setVisiblePaths({
                default: false,
                additional: false,
                return: false,
              })
            }
          >
            Скрыть
          </button>
        </div>
        <button
          className="tree-action"
          aria-pressed={isolate}
          disabled={!snapshot.config.slides.length}
          title="Выберите слайд на полотне: останутся только его входящие и исходящие связи. Escape — выйти."
          onClick={() => {
            setIsolate((value) => !value);
            setFocusedId(
              snapshot.active || snapshot.config.slides[0]?.id || null,
            );
            setSelected(null);
            setRemap(false);
          }}
        >
          Связи слайда
        </button>
        <button
          className="tree-action"
          aria-pressed={!pan}
          onClick={() => setPan(false)}
          aria-label="Режим выделения"
        >
          Выделение
        </button>
        <button
          className="tree-action"
          aria-pressed={pan}
          onClick={() => setPan(true)}
          aria-label="Перемещение полотна"
        >
          Рука
        </button>
        <span id="tree-selection-count">
          {count ? `Выбрано: ${count}` : ""}
        </span>
        <button
          className="tree-action"
          aria-label="Авторасстановка по переходам"
          onClick={() => {
            options.onArrange();
            fit();
          }}
        >
          Авторасстановка
        </button>
        <button
          className="tree-action"
          aria-label="Уменьшить дерево"
          onClick={() => void api.zoomOut({ duration: 0 })}
        >
          −
        </button>
        <span id="tree-zoom-value">{Math.round(zoom * 100)}%</span>
        <button
          className="tree-action"
          aria-label="Увеличить дерево"
          onClick={() => void api.zoomIn({ duration: 0 })}
        >
          +
        </button>
        <button
          className="tree-action"
          aria-label="Вписать дерево"
          onClick={fit}
        >
          Вписать
        </button>
      </div>
      <div
        id="path-tree"
        data-ready={ready}
        aria-label="Интерактивное дерево презентации"
        ref={host}
        onPointerLeave={() => setHoveredNode(null)}
      >
        <div
          className="mind-viewport flow-viewport"
          tabIndex={0}
          onPointerDownCapture={(e) => {
            start.current = { x: e.clientX, y: e.clientY };
          }}
        >
          <ReactFlow<SlideNode, RouteEdge>
            nodes={displayNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={(changes) =>
              setNodes((old) =>
                applyNodeChanges(changes, old).map((n) =>
                  n.id === snapshot.config.slides[0]?.id
                    ? { ...n, position: { x: 80, y: 240 } }
                    : n,
                ),
              )
            }
            onNodeDragStop={moved}
            onSelectionDragStop={moved}
            minZoom={0.04}
            maxZoom={1.8}
            selectionOnDrag={!pan}
            selectionMode={SelectionMode.Partial}
            panOnDrag={pan ? [0, 1, 2] : [1, 2]}
            panActivationKeyCode="Alt"
            multiSelectionKeyCode={["Shift", "Control", "Meta"]}
            selectionKeyCode={null}
            deleteKeyCode={null}
            onConnectStart={(_, params) => {
              // React Flow also invokes this callback after onReconnectStart.
              if (connecting.current?.reconnecting) return;
              if (params.nodeId)
                connecting.current = {
                  edge: { source: params.nodeId },
                  done: false,
                };
            }}
            onConnectEnd={finishConnection}
            onConnect={(connection) => {
              if (connecting.current) connecting.current.done = true;
              if (connection.target && connection.source !== connection.target)
                options.onConnect(
                  { source: connection.source! },
                  connection.target,
                );
            }}
            onReconnectStart={(_, edge) => {
              connecting.current = {
                edge: edge.data!.meta,
                done: false,
                reconnecting: true,
              };
            }}
            onReconnectEnd={(event) => finishConnection(event)}
            onReconnect={(edge, connection) => {
              if (connecting.current) connecting.current.done = true;
              if (connection.target && edge.source !== connection.target)
                options.onConnect(edge.data!.meta, connection.target);
            }}
            onNodeClick={(e, node) => {
              if (
                Math.hypot(
                  e.clientX - start.current.x,
                  e.clientY - start.current.y,
                ) > 6
              )
                return;
              if (remap && selected) {
                if (selected.source !== node.id)
                  options.onConnect(selected, node.id);
                setRemap(false);
                return;
              }
              if (isolate) {
                setFocusedId(node.id);
                setSelected(null);
                return;
              }
              if (
                !e.shiftKey &&
                !e.ctrlKey &&
                !e.metaKey &&
                api.getNodes().filter((n) => n.selected).length <= 1
              )
                options.onSelect(node.id);
            }}
            onNodeDoubleClick={(_, node) => options.onOpen(node.id)}
            onNodeMouseEnter={(_, node) => setHoveredNode(node.id)}
            onNodeMouseLeave={() => setHoveredNode(null)}
            onPaneMouseMove={() => setHoveredNode(null)}
            onMoveStart={() => setHoveredNode(null)}
            onPaneClick={() => {
              setSelected(null);
              setRemap(false);
            }}
            onInit={() => fit()}
          >
            <ViewportPortal>
              {showRoad && (
                <div
                  className="main-path-road"
                  aria-hidden
                  data-main-path={mainIds.join("|")}
                  style={{
                    left: roadLeft,
                    top: mainNodes[0].position.y + H / 2 - 36,
                    width: roadRight - roadLeft,
                    height: 72,
                  }}
                />
              )}
            </ViewportPortal>
          </ReactFlow>
          {selected && (
            <div className="mind-edge-tools" id="tree-edge-tools">
              <strong>
                Слайд{" "}
                {
                  snapshot.config.slides.find((s) => s.id === selected.source)
                    ?.number
                }{" "}
                → Слайд{" "}
                {
                  snapshot.config.slides.find((s) => s.id === selected.target)
                    ?.number
                }
              </strong>
              <small id="tree-edge-hint">
                {remap
                  ? "Нажмите новый целевой слайд."
                  : "Переход между слайдами. Линию можно переназначить или удалить."}
              </small>
              <div>
                <button
                  aria-label="Переназначить связь"
                  onClick={() => setRemap(true)}
                >
                  Переназначить
                </button>
                <button
                  aria-label="Удалить связь"
                  onClick={() => options.onDeleteConnection(selected)}
                >
                  Удалить связь
                </button>
                {!selected.isDefault && (
                  <button
                    aria-label="Сделать переходом по умолчанию"
                    onClick={() => options.onSetDefault(selected)}
                  >
                    По умолчанию
                  </button>
                )}
                <button
                  aria-label="Закрыть настройку связи"
                  onClick={() => setSelected(null)}
                >
                  ×
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
});
export const GraphCanvas = forwardRef<GraphHandle, Props>(
  function GraphCanvas(props, ref) {
    return (
      <ReactFlowProvider>
        <Canvas {...props} ref={ref} />
      </ReactFlowProvider>
    );
  },
);
