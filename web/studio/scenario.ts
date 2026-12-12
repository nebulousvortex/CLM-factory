import type { Presentation } from "../graph/types";

export type ScenarioIssue = { code: string; slideId: string; detail: string };

export function checkScenario(config: Presentation): ScenarioIssue[] {
  const issues: ScenarioIssue[] = [],
    ids = new Set(config.slides.map((s) => s.id));
  const links = new Map(
    config.slides.map((s, i) => [
      s.id,
      window.CLMRoutes.connections(config, i),
    ]),
  );
  const reachable = new Set<string>(),
    queue = config.slides[0] ? [config.slides[0].id] : [];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const link of links.get(id) || [])
      if (ids.has(link.target) && !reachable.has(link.target))
        queue.push(link.target);
  }
  config.slides.forEach((slide, i) => {
    const outgoing = links.get(slide.id) || [],
      rule = config.navigation?.slides?.[slide.id];
    if (!reachable.has(slide.id))
      issues.push({
        code: "unreachable",
        slideId: slide.id,
        detail: "До слайда нельзя дойти от начала презентации.",
      });
    if (
      reachable.has(slide.id) &&
      !outgoing.length &&
      i !== config.slides.length - 1
    )
      issues.push({
        code: "dead-end",
        slideId: slide.id,
        detail:
          "Здесь показ заканчивается. Проверьте, должно ли быть продолжение.",
      });
    if (
      config.navigation?.enabled &&
      outgoing.length &&
      !window.CLMRoutes.target(config, i, "next")
    )
      issues.push({
        code: "default",
        slideId: slide.id,
        detail: "Не задан переход по умолчанию для кнопки «Далее».",
      });
    for (const link of outgoing) {
      if (!ids.has(link.target))
        issues.push({
          code: "target",
          slideId: slide.id,
          detail: "Переход ведёт на слайд, исключённый из показа.",
        });
      if (
        config.navigation?.enabled &&
        rule?.defaultLink !== link.id &&
        !rule?.hotspots?.some((area) => area.linkId === link.id)
      ) {
        const target = config.slides.find((s) => s.id === link.target);
        issues.push({
          code: "area",
          slideId: slide.id,
          detail: `Для перехода на слайд ${target?.number || link.target} не задана область.`,
        });
      }
    }
  });
  const kinds = window.CLMMap.connectionKinds(config),
    state = new Map<string, number>();
  function visit(id: string) {
    state.set(id, 1);
    for (const link of links.get(id) || []) {
      if (!reachable.has(link.target) || kinds[id + "|" + link.id] === "return")
        continue;
      if (state.get(link.target) === 1)
        issues.push({
          code: "cycle",
          slideId: id,
          detail:
            "Обнаружен цикл между ветками. Проверьте, предусмотрен ли выход из него.",
        });
      else if (!state.has(link.target)) visit(link.target);
    }
    state.set(id, 2);
  }
  for (const id of queue) if (!state.has(id)) visit(id);
  return issues;
}
