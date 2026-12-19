import type { Connection, Navigation, Point, Slide } from "../graph/types";

type MediaLayer = {
  id: string;
  slideId: string;
  assetId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fit: "contain" | "cover";
  label: string;
};
type MediaSlide = {
  id: string;
  assetId: string;
  title: string;
  fit: "contain" | "cover";
};

export type Settings = {
  title: string;
  transition: string;
  analytics: boolean;
  allowPartial: boolean;
  order: string[];
  navigation: Navigation;
  layers?: MediaLayer[];
  mediaSlides?: MediaSlide[];
};
export type Build = { preview: string; download: string; zipBytes?: number };
export type Project = {
  id: string;
  name: string;
  status: string;
  revision: number;
  slides: Slide[];
  settings?: Settings;
  width: number;
  height: number;
  mode?: string;
  warning?: string;
  message?: string;
  progress?: number;
  hasReference?: boolean;
  engineVersion?: number;
  lastBuild?: Build;
};
export type Draft = {
  settings: Settings;
  slides: Slide[];
  dormant: Navigation | null;
};

export function loadDraft(project: Project): Draft {
  const saved = project.settings;
  const order = saved?.order ?? project.slides.map((s) => s.id);
  const slides = [
    ...order
      .map((id) => project.slides.find((s) => s.id === id))
      .filter((s): s is Slide => !!s),
    ...project.slides.filter((s) => !order.includes(s.id)),
  ];
  const old = structuredClone(saved?.navigation ?? { enabled: false });
  return {
    slides,
    dormant: old.enabled ? null : old,
    settings: {
      title: saved?.title || project.name,
      transition: saved?.transition || "slide",
      analytics: saved?.analytics ?? true,
      allowPartial: saved?.allowPartial ?? false,
      order,
      ...(saved?.layers ? { layers: structuredClone(saved.layers) } : {}),
      ...(saved?.mediaSlides ? { mediaSlides: structuredClone(saved.mediaSlides) } : {}),
      navigation: window.CLMRoutes.upgrade({
        slides: slides.filter((s) => order.includes(s.id)),
        navigation: old,
      }),
    },
  };
}
export const included = (draft: Draft) =>
  draft.slides.filter((s) => draft.settings.order.includes(s.id));
export function payload(draft: Draft): Settings {
  const settings = structuredClone(draft.settings);
  settings.order = included(draft).map((s) => s.id);
  if (!settings.navigation.enabled)
    settings.navigation = structuredClone(draft.dormant ?? { enabled: false });
  else {
    const nav = settings.navigation;
    nav.main = settings.order;
    nav.slides = Object.fromEntries(
      Object.entries(nav.slides || {}).filter(([id]) =>
        settings.order.includes(id),
      ),
    );
    if (nav.canvas)
      nav.canvas.positions = Object.fromEntries(
        Object.entries(nav.canvas.positions).filter(([id]) =>
          settings.order.includes(id),
        ),
      );
    if (nav.canvas?.mode === "auto")
      nav.canvas.positions = window.CLMMap.arrange({
        slides: included(draft),
        navigation: nav,
      });
  }
  return settings;
}
export function editNavigation(
  draft: Draft,
  positions: Record<string, Point>,
  action: (nav: Navigation) => void,
): Draft {
  const result = structuredClone(draft),
    slides = included(result);
  let nav = result.settings.navigation;
  if (!nav.enabled)
    nav = window.CLMRoutes.upgrade({
      slides,
      navigation: result.dormant ?? { enabled: false },
    });
  nav.enabled = true;
  nav.slides ??= {};
  nav.canvas = {
    ...nav.canvas,
    mode: window.CLMMap.automatic({ slides, navigation: nav })
      ? "auto"
      : "manual",
    positions: { ...positions, ...nav.canvas?.positions },
  };
  result.settings.navigation = nav;
  action(nav);
  for (const rule of Object.values(nav.slides)) {
    rule.links ??= [];
    if (!rule.links.some((l) => l.id === rule.defaultLink))
      rule.defaultLink = rule.links[0]?.id ?? null;
    rule.next =
      rule.links.find((l) => l.id === rule.defaultLink)?.target ?? null;
    rule.hotspots = (rule.hotspots || []).filter(
      (z) =>
        z.linkId !== rule.defaultLink &&
        rule.links!.some((l) => l.id === z.linkId),
    );
    for (const zone of rule.hotspots)
      zone.target = rule.links.find((l) => l.id === zone.linkId)!.target;
  }
  if (nav.canvas.mode === "auto")
    nav.canvas.positions = window.CLMMap.arrange({ slides, navigation: nav });
  return result;
}
export function connectionAction(
  nav: Navigation,
  edge: Connection,
  action: "assign" | "delete" | "default",
  target?: string,
) {
  nav.slides ??= {};
  const rule = (nav.slides[edge.source] ??= { links: [], hotspots: [] });
  const links = (rule.links ??= []),
    link = links.find((l) => l.id === edge.linkId);
  if (action === "default") {
    if (link) rule.defaultLink = link.id;
  } else if (action === "delete") {
    rule.links = links.filter((l) => l.id !== edge.linkId);
  } else if (target && target !== edge.source) {
    if (link) link.target = target;
    else if (!links.some((l) => l.target === target))
      links.push({ id: "link-" + crypto.randomUUID(), target, label: "" });
  }
}
export function preview(project: Project, slide: Slide) {
  if (slide.mediaPreview)
    return { src: `/files/${project.id}/assets/${slide.mediaPreview}`, html: false };
  return {
    src: `/files/${project.id}/assets/${String(slide.number).padStart(3, "0")}.${slide.sceneVersion === 2 ? "html?static=1" : "svg"}`,
    html: slide.sceneVersion === 2,
  };
}
