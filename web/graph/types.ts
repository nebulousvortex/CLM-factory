export type Point = { x: number; y: number };
export type RouteKind = "default" | "additional" | "return";
export type PortSide = "left" | "right" | "top" | "bottom";
export type RoutedPath = {
  d: string;
  points: Point[];
  feedback: boolean;
  kind: RouteKind;
  arrow: number;
  end: Point;
  start: Point;
  sourceSide: PortSide;
  targetSide: PortSide;
  label: Point;
};
export type Slide = {
  id: string;
  number: number;
  title: string;
  sceneVersion?: number;
  mediaPreview?: string;
  mediaFit?: "contain" | "cover";
  animationCount?: number;
  warnings?: string[];
  issues?: { code: string; detail: string; severity: string }[];
};
export type Link = { id: string; target: string; label?: string };
export type Rule = {
  links?: Link[];
  defaultLink?: string | null;
  next?: string | null;
  back?: string | null;
  hotspots?: Hotspot[];
};
export type Hotspot = Point & {
  id: string;
  linkId: string;
  target: string;
  label: string;
  visible: boolean;
  w: number;
  h: number;
};
export type Navigation = NonNullable<Presentation["navigation"]>;
export type Presentation = {
  slides: Slide[];
  navigation?: {
    enabled: boolean;
    schemaVersion?: number;
    mode?: string;
    main?: string[];
    branches?: unknown[];
    slides?: Record<string, Rule>;
    canvas?: { positions: Record<string, Point>; mode?: "auto" | "manual" };
  };
};
export type Connection = {
  source: string;
  target?: string | null;
  linkId?: string;
  isDefault?: boolean;
};
export type GraphOptions = {
  getPreview: (slide: Slide) => { src: string; html: boolean } | null;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onMove: (id: string, point: Point, positions: Record<string, Point>) => void;
  onConnect: (edge: Connection, target: string) => void;
  onDeleteConnection: (edge: Connection) => void;
  onSetDefault: (edge: Connection) => void;
  onArrange: () => void;
};
export type GraphModel = { config: Presentation; active?: string | null };

declare global {
  interface Window {
    CLMRoutes: {
      upgrade: (config: Presentation) => Navigation;
      connections: (config: Presentation, index: number) => Link[];
      target: (
        config: Presentation,
        index: number,
        direction: string,
      ) => string | null;
    };
    CLMMap: {
      connectionKinds: (config: Presentation) => Record<string, RouteKind>;
      mainPath: (config: Presentation) => string[];
      automatic: (config: Presentation) => boolean;
      routes: (
        config: Presentation,
        positions: Record<string, Point>,
        zoom?: number,
      ) => Record<string, RoutedPath>;
      metrics: { width: number; height: number; gapX: number; gapY: number };
      arrange: (config: Presentation) => Record<string, Point>;
      layout: (config: Presentation) => Record<string, Point>;
      path: (
        a: Point & { w: number; h: number },
        b: Point & { w: number; h: number },
        boxes: (Point & { w: number; h: number })[],
        direction: string,
        inset: number,
      ) => string;
    };
  }
}
