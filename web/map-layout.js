/* Geometry is editor state. Routing never changes slide destinations or defaults. */
(() => {
  const W = 190,
    H = 118,
    GAP_X = 84,
    GAP_Y = 94,
    CLEARANCE = 12;
  const key = (edge) => edge.source + "|" + edge.id;
  const round = (value) => Math.round(value * 1000) / 1000;
  const same = (a, b) =>
    Math.abs(a.x - b.x) < 0.001 && Math.abs(a.y - b.y) < 0.001;
  function simplify(points) {
    const result = [];
    for (const point of points) {
      const p = { x: round(point.x), y: round(point.y) };
      if (result.length && same(result.at(-1), p)) continue;
      while (result.length > 1) {
        const a = result.at(-2),
          b = result.at(-1);
        if (
          ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y)) &&
          (b.x - a.x) * (p.x - b.x) + (b.y - a.y) * (p.y - b.y) >= 0
        )
          result.pop();
        else break;
      }
      result.push(p);
    }
    return result;
  }
  function svg(points) {
    let d = `M${points[0].x},${points[0].y}`;
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i],
        a = points[i - 1],
        b = points[i + 1],
        before = Math.hypot(p.x - a.x, p.y - a.y),
        after = Math.hypot(b.x - p.x, b.y - p.y),
        r = Math.min(8, before / 2, after / 2);
      d += ` L${round(p.x + ((a.x - p.x) * r) / before)},${round(p.y + ((a.y - p.y) * r) / before)} Q${p.x},${p.y} ${round(p.x + ((b.x - p.x) * r) / after)},${round(p.y + ((b.y - p.y) * r) / after)}`;
    }
    return d + ` L${points.at(-1).x},${points.at(-1).y}`;
  }
  function intersects(p, q, box, pad = CLEARANCE) {
    const left = box.x - pad,
      right = box.x + box.w + pad,
      top = box.y - pad,
      bottom = box.y + box.h + pad;
    return p.x === q.x
      ? p.x > left &&
          p.x < right &&
          Math.max(p.y, q.y) > top &&
          Math.min(p.y, q.y) < bottom
      : p.y > top &&
          p.y < bottom &&
          Math.max(p.x, q.x) > left &&
          Math.min(p.x, q.x) < right;
  }
  function segmentCost(p, q, reserved, spacing) {
    let cost = 0;
    for (const [a, b] of reserved) {
      if ((p.x === q.x) === (a.x === b.x)) {
        const vertical = p.x === q.x,
          distance = Math.abs(vertical ? p.x - a.x : p.y - a.y);
        const overlap =
          Math.min(
            vertical ? Math.max(p.y, q.y) : Math.max(p.x, q.x),
            vertical ? Math.max(a.y, b.y) : Math.max(a.x, b.x),
          ) -
          Math.max(
            vertical ? Math.min(p.y, q.y) : Math.min(p.x, q.x),
            vertical ? Math.min(a.y, b.y) : Math.min(a.x, b.x),
          );
        if (overlap > 0 && distance < spacing)
          cost += overlap * (distance < 1 ? 50 : 8 * (1 - distance / spacing));
      } else {
        const v = p.x === q.x ? [p, q] : [a, b],
          h = p.x === q.x ? [a, b] : [p, q];
        if (
          v[0].x > Math.min(h[0].x, h[1].x) &&
          v[0].x < Math.max(h[0].x, h[1].x) &&
          h[0].y > Math.min(v[0].y, v[1].y) &&
          h[0].y < Math.max(v[0].y, v[1].y)
        )
          cost += 90;
      }
    }
    return cost;
  }
  function segments(points) {
    return points.slice(1).map((p, i) => [points[i], p]);
  }
  // Only used when simple channels cannot avoid manually positioned cards.
  function search(s, t, boxes, reserved, spacing) {
    const xs = [
      ...new Set([
        s.x,
        t.x,
        ...boxes.flatMap((b) => [b.x - CLEARANCE, b.x + b.w + CLEARANCE]),
      ]),
    ].sort((a, b) => a - b);
    const ys = [
      ...new Set([
        s.y,
        t.y,
        ...boxes.flatMap((b) => [b.y - CLEARANCE, b.y + b.h + CLEARANCE]),
      ]),
    ].sort((a, b) => a - b);
    const nx = xs.length,
      start = ys.indexOf(s.y) * nx + xs.indexOf(s.x),
      goal = ys.indexOf(t.y) * nx + xs.indexOf(t.x),
      heap = [],
      distance = new Map(),
      previous = new Map();
    const point = (id) => ({
      x: xs[Math.floor(id / 2) % nx],
      y: ys[Math.floor(Math.floor(id / 2) / nx)],
    });
    function push(value) {
      heap.push(value);
      let i = heap.length - 1;
      while (i) {
        const parent = (i - 1) >> 1;
        if (heap[parent].priority <= value.priority) break;
        heap[i] = heap[parent];
        i = parent;
      }
      heap[i] = value;
    }
    function pop() {
      const first = heap[0],
        last = heap.pop();
      if (heap.length) {
        let i = 0;
        while (i * 2 + 1 < heap.length) {
          let child = i * 2 + 1;
          if (
            child + 1 < heap.length &&
            heap[child + 1].priority < heap[child].priority
          )
            child++;
          if (heap[child].priority >= last.priority) break;
          heap[i] = heap[child];
          i = child;
        }
        heap[i] = last;
      }
      return first;
    }
    for (const direction of [0, 1]) {
      const id = start * 2 + direction;
      distance.set(id, 0);
      push({ id, cost: 0, priority: 0 });
    }
    while (heap.length) {
      const item = pop();
      if (item.cost !== distance.get(item.id)) continue;
      const cell = Math.floor(item.id / 2),
        x = cell % nx,
        y = Math.floor(cell / nx),
        p = point(item.id);
      if (cell === goal) {
        const route = [];
        let id = item.id;
        while (id !== undefined) {
          route.push(point(id));
          id = previous.get(id);
        }
        return route.reverse();
      }
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const xx = x + dx,
          yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= xs.length || yy >= ys.length) continue;
        const direction = dy ? 1 : 0,
          id = (yy * nx + xx) * 2 + direction,
          q = point(id);
        if (boxes.some((box) => intersects(p, q, box))) continue;
        const cost =
          item.cost +
          Math.abs(p.x - q.x) +
          Math.abs(p.y - q.y) +
          (direction === item.id % 2 ? 0 : 18) +
          segmentCost(p, q, reserved, spacing);
        if (cost >= (distance.get(id) ?? Infinity)) continue;
        distance.set(id, cost);
        previous.set(id, item.id);
        push({
          id,
          cost,
          priority: cost + Math.abs(t.x - q.x) + Math.abs(t.y - q.y),
        });
      }
    }
    return null;
  }
  const normals = {
    left: { x: -1, y: 0 },
    right: { x: 1, y: 0 },
    top: { x: 0, y: -1 },
    bottom: { x: 0, y: 1 },
  };
  function portPoint(box, side, offset) {
    return side === "left" || side === "right"
      ? { x: box.x + (side === "right" ? box.w : 0), y: box.y + offset }
      : { x: box.x + offset, y: box.y + (side === "bottom" ? box.h : 0) };
  }
  function sideRoute(a, b, boxes, reserved, options) {
    const outward = normals[options.sourceSide],
      inward = normals[options.targetSide],
      start = options.startPoint,
      end = {
        x: options.endPoint.x + inward.x * (options.inset || 0),
        y: options.endPoint.y + inward.y * (options.inset || 0),
      },
      s = { x: start.x + outward.x * 20, y: start.y + outward.y * 20 },
      t = { x: end.x + inward.x * 20, y: end.y + inward.y * 20 },
      candidates = [],
      spacing = options.spacing || 20;
    if (s.x === t.x || s.y === t.y) candidates.push([start, s, t, end]);
    candidates.push(
      [start, s, { x: s.x, y: t.y }, t, end],
      [start, s, { x: t.x, y: s.y }, t, end],
    );
    for (const x of new Set([
      (s.x + t.x) / 2,
      ...boxes.flatMap((box) => [box.x - spacing, box.x + box.w + spacing]),
    ]))
      candidates.push([start, s, { x, y: s.y }, { x, y: t.y }, t, end]);
    for (const y of new Set(
      [
        (s.y + t.y) / 2,
        options.channel,
        ...boxes.flatMap((box) => [box.y - spacing, box.y + box.h + spacing]),
      ].filter(Number.isFinite),
    ))
      candidates.push([start, s, { x: s.x, y }, { x: t.x, y }, t, end]);
    function score(points) {
      let cost = points.length * 18,
        collisions = 0;
      for (let i = 1; i < points.length; i++) {
        const p = points[i - 1],
          q = points[i];
        for (const box of boxes)
          if (
            !(
              (i === 1 && box === a) ||
              (i === points.length - 1 && box === b)
            ) &&
            intersects(p, q, box)
          )
            collisions++;
        cost +=
          Math.abs(p.x - q.x) +
          Math.abs(p.y - q.y) +
          segmentCost(p, q, reserved, spacing);
      }
      return { cost, collisions };
    }
    let best,
      bestScore = { cost: Infinity, collisions: Infinity };
    for (const candidate of candidates) {
      const points = simplify(candidate),
        value = score(points);
      if (
        value.collisions < bestScore.collisions ||
        (value.collisions === bestScore.collisions &&
          value.cost < bestScore.cost)
      ) {
        best = points;
        bestScore = value;
      }
    }
    if (bestScore.collisions) {
      const detour = search(s, t, boxes, reserved, spacing);
      if (detour) {
        const points = simplify([start, ...detour, end]);
        if (score(points).collisions < bestScore.collisions) best = points;
      }
    }
    return best;
  }
  function route(a, b, boxes, reserved, options = {}) {
    if (
      (options.sourceSide && options.sourceSide !== "right") ||
      (options.targetSide && options.targetSide !== "left")
    )
      return sideRoute(a, b, boxes, reserved, options);
    const spacing = options.spacing || 20,
      end = {
        x: (options.endPoint?.x ?? b.x) - (options.inset || 0),
        y: options.endPoint?.y ?? options.endY ?? b.y + b.h * 0.42,
      };
    const start = options.startPoint || { x: a.x + a.w, y: a.y + a.h * 0.42 };
    if (
      start.y === end.y &&
      end.x > start.x &&
      !boxes.some(
        (box) => box !== a && box !== b && intersects(start, end, box),
      ) &&
      segmentCost(start, end, reserved, spacing) === 0
    )
      return [start, end];
    const right = boxes
      .filter(
        (n) =>
          n !== a &&
          n.x >= start.x &&
          start.y > n.y - CLEARANCE &&
          start.y < n.y + n.h + CLEARANCE,
      )
      .map((n) => n.x - CLEARANCE - start.x);
    const left = boxes
      .filter(
        (n) =>
          n !== b &&
          n.x + n.w <= end.x &&
          end.y > n.y - CLEARANCE &&
          end.y < n.y + n.h + CLEARANCE,
      )
      .map((n) => end.x - n.x - n.w - CLEARANCE);
    const exit = Math.max(2, Math.min(options.exit || 20, ...right)),
      entry = Math.max(2, Math.min(options.entry || 20, ...left));
    const s = { x: start.x + exit, y: start.y },
      t = { x: end.x - entry, y: end.y };
    const ys = [
      options.channel,
      (s.y + t.y) / 2,
      ...boxes.flatMap((n) => [n.y - spacing, n.y + n.h + spacing]),
    ].filter(Number.isFinite);
    // Extra tracks are global: another edge cannot silently reuse the same corridor.
    if (options.channel !== undefined)
      for (let i = 1; i <= Math.min(12, boxes.length + 2); i++)
        ys.push(options.channel - i * spacing, options.channel + i * spacing);
    else
      for (let i = 1; i <= Math.min(12, reserved.length + 2); i++)
        ys.push(
          Math.min(a.y, b.y) - i * spacing,
          Math.max(a.y + a.h, b.y + b.h) + i * spacing,
        );
    const candidates = [];
    if (!options.below && options.above === undefined && t.x >= s.x)
      candidates.push([
        start,
        s,
        { x: (s.x + t.x) / 2, y: s.y },
        { x: (s.x + t.x) / 2, y: t.y },
        t,
        end,
      ]);
    for (const y of new Set(
      ys.filter(
        (y) =>
          (!options.below || y >= options.below) &&
          (options.above === undefined || y <= options.above),
      ),
    ))
      candidates.push([start, s, { x: s.x, y }, { x: t.x, y }, t, end]);
    for (const x of options.below || options.above !== undefined
      ? []
      : new Set([
          (s.x + t.x) / 2,
          ...boxes.flatMap((n) => [n.x - spacing, n.x + n.w + spacing]),
        ]))
      candidates.push([start, s, { x, y: s.y }, { x, y: t.y }, t, end]);
    function score(points) {
      let cost = points.length * 12;
      for (let i = 1; i < points.length; i++) {
        const p = points[i - 1],
          q = points[i];
        for (const box of boxes) {
          if ((i === 1 && box === a) || (i === points.length - 1 && box === b))
            continue;
          if (intersects(p, q, box)) return { cost, collisions: 1 };
        }
        cost +=
          Math.abs(p.x - q.x) +
          Math.abs(p.y - q.y) +
          segmentCost(p, q, reserved, spacing);
      }
      return { cost, collisions: 0 };
    }
    let best = null,
      bestScore = { cost: Infinity, collisions: Infinity };
    for (const candidate of candidates) {
      const points = simplify(candidate),
        value = score(points);
      if (
        value.collisions < bestScore.collisions ||
        (value.collisions === bestScore.collisions &&
          value.cost < bestScore.cost)
      ) {
        best = points;
        bestScore = value;
      }
    }
    if (bestScore.collisions) {
      const detour = search(s, t, boxes, reserved, spacing);
      if (detour) best = simplify([start, ...detour, end]);
    }
    return best;
  }
  function edgesOf(config) {
    return config.slides.flatMap((slide, index) => {
      const links = CLMRoutes.connections(config, index),
        primary = CLMRoutes.target(config, index, "next");
      return links
        .filter((link) => config.slides.some((s) => s.id === link.target))
        .map((link) => ({
          ...link,
          source: slide.id,
          isDefault:
            link.target === primary &&
            (config.navigation?.slides?.[slide.id]?.defaultLink
              ? config.navigation.slides[slide.id].defaultLink === link.id
              : links[0]?.id === link.id),
        }));
    });
  }
  function connectionKinds(config) {
    const edges = edgesOf(config),
      successors = new Map(config.slides.map((s) => [s.id, []])),
      predecessors = new Map(config.slides.map((s) => [s.id, []]));
    for (const edge of edges) {
      successors.get(edge.source).push(edge.target);
      predecessors.get(edge.target).push(edge.source);
    }
    const entry = config.slides[0]?.id,
      reachable = new Set(entry ? [entry] : []),
      order = [...reachable];
    for (let i = 0; i < order.length; i++)
      for (const target of successors.get(order[i]))
        if (!reachable.has(target)) {
          reachable.add(target);
          order.push(target);
        }
    // A return targets a dominator: a slide every entry path to its source
    // passes through. Unlike card coordinates or slide numbers, this remains
    // valid for nested branches, cycles and manually rearranged slides.
    const dominators = new Map(
      order.map((id) => [id, id === entry ? new Set([id]) : new Set(order)]),
    );
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of order.slice(1)) {
        const parents = predecessors.get(id).filter((p) => reachable.has(p)),
          shared = new Set(
            [...dominators.get(parents[0])].filter((ancestor) =>
              parents.every((parent) => dominators.get(parent).has(ancestor)),
            ),
          );
        shared.add(id);
        if (shared.size !== dominators.get(id).size) {
          dominators.set(id, shared);
          changed = true;
        }
      }
    }
    return Object.fromEntries(
      edges.map((edge) => [
        key(edge),
        dominators.get(edge.source)?.has(edge.target)
          ? "return"
          : edge.isDefault
            ? "default"
            : "additional",
      ]),
    );
  }
  function arrange(config) {
    const ids = config.slides.map((s) => s.id),
      valid = new Set(ids),
      edges = new Map(),
      primary = new Map();
    ids.forEach((id, i) => {
      const targets = [
          ...new Set(
            CLMRoutes.connections(config, i)
              .map((l) => l.target)
              .filter((t) => valid.has(t)),
          ),
        ],
        candidate = CLMRoutes.target(config, i, "next"),
        next = valid.has(candidate) ? candidate : targets[0];
      primary.set(id, next);
      edges.set(
        id,
        next ? [next, ...targets.filter((t) => t !== next)] : targets,
      );
    });
    const lanes = [],
      assigned = new Set(),
      columns = new Map(),
      rowOf = new Map();
    function branch(start, column = 0) {
      if (assigned.has(start)) return;
      const lane = [],
        row = lanes.length;
      lanes.push(lane);
      let id = start;
      while (valid.has(id) && !assigned.has(id)) {
        assigned.add(id);
        lane.push(id);
        rowOf.set(id, row);
        columns.set(id, column++);
        id = primary.get(id);
      }
      for (const source of lane)
        for (const to of edges.get(source))
          if (!assigned.has(to)) branch(to, columns.get(source) + 1);
    }
    ids.forEach((id) => branch(id));
    // Reserve columns for the whole fork before placing its shared continuation.
    // Condensing cycles keeps ranking finite for arbitrary authored graphs.
    const kinds = connectionKinds(config),
      forward = edgesOf(config).filter((edge) => kinds[key(edge)] !== "return"),
      adjacency = new Map(ids.map((id) => [id, []]));
    for (const edge of forward) adjacency.get(edge.source).push(edge.target);
    const indices = new Map(),
      low = new Map(),
      stack = [],
      onStack = new Set(),
      components = [],
      componentOf = new Map();
    let serial = 0;
    function visit(id) {
      indices.set(id, serial);
      low.set(id, serial++);
      stack.push(id);
      onStack.add(id);
      for (const target of adjacency.get(id)) {
        if (!indices.has(target)) {
          visit(target);
          low.set(id, Math.min(low.get(id), low.get(target)));
        } else if (onStack.has(target))
          low.set(id, Math.min(low.get(id), indices.get(target)));
      }
      if (low.get(id) === indices.get(id)) {
        const members = [];
        let member;
        do {
          member = stack.pop();
          onStack.delete(member);
          componentOf.set(member, components.length);
          members.push(member);
        } while (member !== id);
        components.push(members);
      }
    }
    ids.forEach((id) => {
      if (!indices.has(id)) visit(id);
    });
    const starts = components.map((members) =>
        Math.min(...members.map((id) => columns.get(id))),
      ),
      widths = components.map(
        (members, i) =>
          Math.max(...members.map((id) => columns.get(id))) - starts[i] + 1,
      ),
      successors = components.map(() => new Set()),
      indegree = components.map(() => 0),
      ranks = components.map(() => 0);
    for (const edge of forward) {
      const source = componentOf.get(edge.source),
        target = componentOf.get(edge.target);
      if (source !== target && !successors[source].has(target)) {
        successors[source].add(target);
        indegree[target]++;
      }
    }
    const queue = components.map((_, i) => i).filter((i) => !indegree[i]);
    for (let i = 0; i < queue.length; i++)
      for (const target of successors[queue[i]]) {
        ranks[target] = Math.max(
          ranks[target],
          ranks[queue[i]] + widths[queue[i]],
        );
        if (!--indegree[target]) queue.push(target);
      }
    for (const id of ids) {
      const component = componentOf.get(id);
      columns.set(id, ranks[component] + columns.get(id) - starts[component]);
    }
    // Reuse a level as soon as its horizontal interval is free. Only overlapping
    // branches compete for levels; the main continuation remains at level zero.
    const spans = lanes.map((lane, index) => ({
      lane,
      index,
      start: Math.min(...lane.map((id) => columns.get(id))),
      end: Math.max(...lane.map((id) => columns.get(id))),
      level: 0,
    }));
    const occupied = new Map(),
      sourceStart = new Map();
    for (const span of spans
      .slice(1)
      .sort((a, b) => a.start - b.start || a.index - b.index)) {
      for (let distance = 1; distance <= lanes.length; distance++) {
        let found = false;
        for (const level of [distance, -distance]) {
          const intervals = occupied.get(level) || [];
          if (
            intervals.every(
              (other) => span.end < other.start || span.start > other.end,
            )
          ) {
            span.level = level;
            intervals.push(span);
            occupied.set(level, intervals);
            found = true;
            break;
          }
        }
        if (found) break;
      }
    }
    for (const span of spans)
      for (const id of span.lane) {
        rowOf.set(id, span.level);
        sourceStart.set(id, span.start);
      }
    const levels = [...new Set(spans.map((span) => span.level))].sort(
        (a, b) => a - b,
      ),
      corridors = new Map(),
      incoming = new Map();
    function reserve(boundary, source, target) {
      if (!corridors.has(boundary)) corridors.set(boundary, []);
      corridors
        .get(boundary)
        .push([
          Math.min(columns.get(source), columns.get(target)),
          Math.max(columns.get(source), columns.get(target)) + 1,
        ]);
    }
    for (const [source, targets] of edges)
      for (const target of targets) {
        incoming.set(target, (incoming.get(target) || 0) + 1);
        const a = rowOf.get(source),
          b = rowOf.get(target);
        const outer =
          columns.get(target) < sourceStart.get(source) &&
          ((a > 0 && b < a) || (a < 0 && b > a));
        if (outer) reserve(a > 0 ? a : a - 1, source, target);
        else
          for (
            let boundary = Math.min(a, b);
            boundary < Math.max(a, b);
            boundary++
          )
            reserve(boundary, source, target);
      }
    function congestion(boundary) {
      const events = (corridors.get(boundary) || [])
        .flatMap(([start, end]) => [
          [start, 1],
          [end, -1],
        ])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let count = 0,
        max = 0;
      for (const [, change] of events) {
        count += change;
        max = Math.max(max, count);
      }
      return Math.min(16, max);
    }
    const xByColumn = [80],
      last = Math.max(0, ...columns.values());
    for (let col = 1; col <= last; col++) {
      const entrances = Math.max(
        0,
        ...ids
          .filter((id) => columns.get(id) === col)
          .map((id) => incoming.get(id) || 0),
      );
      const exits = Math.max(
        0,
        ...ids
          .filter((id) => columns.get(id) === col - 1)
          .map((id) => edges.get(id).length),
      );
      xByColumn[col] =
        xByColumn[col - 1] +
        W +
        Math.max(GAP_X, Math.max(entrances, exits) * 14 + 24);
    }
    const rowY = new Map([[0, 240]]);
    for (const level of levels.filter((level) => level > 0))
      rowY.set(
        level,
        rowY.get(level - 1) + H + GAP_Y + congestion(level - 1) * 20,
      );
    for (const level of levels.filter((level) => level < 0).reverse())
      rowY.set(level, rowY.get(level + 1) - H - GAP_Y - congestion(level) * 20);
    const positions = {};
    spans.forEach((span) =>
      span.lane.forEach(
        (id) =>
          (positions[id] = {
            x: xByColumn[columns.get(id)],
            y: rowY.get(span.level),
          }),
      ),
    );
    return positions;
  }
  function layout(config) {
    const positions = arrange(config),
      stored = config.navigation?.canvas?.positions || {};
    for (const slide of config.slides)
      if (config.navigation?.canvas?.mode !== "auto" && stored[slide.id])
        positions[slide.id] = { ...stored[slide.id] };
    if (config.slides.length)
      positions[config.slides[0].id] = { x: 80, y: 240 };
    return positions;
  }
  function mainPath(config) {
    const path = [],
      seen = new Set(),
      ids = config.slides.map((slide) => slide.id);
    let id = ids[0];
    while (id && !seen.has(id) && ids.includes(id)) {
      seen.add(id);
      path.push(id);
      id = CLMRoutes.target(config, ids.indexOf(id), "next");
    }
    return path;
  }
  function automatic(config) {
    const canvas = config.navigation?.canvas;
    return canvas?.mode
      ? canvas.mode === "auto"
      : !Object.keys(canvas?.positions || {}).length;
  }
  function routes(config, positions, zoom = 1) {
    const kinds = connectionKinds(config);
    const boxes = config.slides
        .filter((s) => positions[s.id])
        .map((s) => ({ id: s.id, ...positions[s.id], w: W, h: H })),
      byId = new Map(boxes.map((b) => [b.id, b])),
      edges = edgesOf(config).filter(
        (e) => byId.has(e.source) && byId.has(e.target),
      );
    const groupLeft = new Map(),
      claimed = new Set();
    function claim(start) {
      const members = [];
      let id = start;
      while (id && byId.has(id) && !claimed.has(id)) {
        claimed.add(id);
        members.push(id);
        id = CLMRoutes.target(
          config,
          config.slides.findIndex((s) => s.id === id),
          "next",
        );
      }
      const left = Math.min(...members.map((id) => byId.get(id).x));
      members.forEach((id) => groupLeft.set(id, left));
      for (const member of members)
        for (const edge of edges.filter((e) => e.source === member))
          if (!claimed.has(edge.target)) claim(edge.target);
    }
    config.slides.forEach((slide) => claim(slide.id));
    const incoming = new Map(),
      outgoing = new Map();
    for (const e of edges) {
      if (!incoming.has(e.target)) incoming.set(e.target, []);
      incoming.get(e.target).push(e);
      if (!outgoing.has(e.source)) outgoing.set(e.source, []);
      outgoing.get(e.source).push(e);
    }
    const sides = new Map(),
      sourcePorts = new Map();
    for (const e of edges) {
      const a = byId.get(e.source),
        b = byId.get(e.target),
        vertical = Math.abs(b.x - a.x) < W * 0.5,
        diagonal = Math.abs(b.y - a.y) > H * 0.75;
      let sourceSide = "right",
        targetSide = "left";
      if (kinds[key(e)] !== "return") {
        if (vertical && diagonal) {
          sourceSide = b.y > a.y ? "bottom" : "top";
          targetSide = b.y > a.y ? "top" : "bottom";
        } else if (diagonal) {
          if (outgoing.get(e.source).length > 2)
            sourceSide = b.y > a.y ? "bottom" : "top";
          if (incoming.get(e.target).length > 2)
            targetSide = a.y < b.y ? "top" : "bottom";
        } else if (b.x + W < a.x) {
          sourceSide = "left";
          targetSide = "right";
        }
      }
      sides.set(key(e), { sourceSide, targetSide });
    }
    for (const [source, links] of outgoing)
      for (const side of ["left", "right", "top", "bottom"]) {
        const group = links.filter(
          (e) => sides.get(key(e)).sourceSide === side,
        );
        group.sort(
          (a, b) =>
            Math.abs(byId.get(a.target).y - byId.get(source).y) -
              Math.abs(byId.get(b.target).y - byId.get(source).y) ||
            key(a).localeCompare(key(b)),
        );
        group.forEach((e, i) =>
          sourcePorts.set(
            key(e),
            portPoint(
              byId.get(source),
              side,
              side === "left" || side === "right"
                ? H * 0.42
                : 30 + ((W - 60) * (group.length - i)) / (group.length + 1),
            ),
          ),
        );
      }
    const ports = new Map();
    for (const [target, incomingLinks] of incoming) {
      for (const side of ["right", "top", "bottom"]) {
        const group = incomingLinks.filter(
            (e) => sides.get(key(e)).targetSide === side,
          ),
          length = side === "right" ? H : W;
        group.sort(
          (a, b) =>
            Math.abs(byId.get(a.source).y - byId.get(target).y) -
              Math.abs(byId.get(b.source).y - byId.get(target).y) ||
            key(a).localeCompare(key(b)),
        );
        group.forEach((e, i) =>
          ports.set(key(e), {
            point: portPoint(
              byId.get(target),
              side,
              20 + ((length - 40) * (i + 1)) / (group.length + 1),
            ),
            entry: 20,
            gap: (length - 40) / (group.length + 1),
          }),
        );
      }
      const links = incomingLinks.filter(
        (e) => sides.get(key(e)).targetSide === "left",
      );
      if (!links.length) continue;
      const b = byId.get(target),
        anchor = b.y + H * 0.42;
      const first =
        links.find(
          (e) =>
            e.isDefault &&
            byId.get(e.source).y === b.y &&
            byId.get(e.source).x < b.x,
        ) ||
        links.find((e) => e.isDefault) ||
        links[0];
      ports.set(key(first), { y: anchor, entry: 20, gap: H });
      const above = [],
        below = [];
      for (const e of links)
        if (e !== first)
          (byId.get(e.source).y < b.y ||
          (byId.get(e.source).y === b.y && byId.get(e.source).x < b.x)
            ? above
            : below
          ).push(e);
      for (const [group, top, bottom] of [
        [above, b.y + 14, anchor - 12],
        [below, anchor + 12, b.y + H - 14],
      ]) {
        group.sort(
          (a, b) =>
            (group === above
              ? byId.get(b.source).x - byId.get(a.source).x
              : byId.get(a.source).x - byId.get(b.source).x) ||
            key(a).localeCompare(key(b)),
        );
        const gap = (bottom - top) / Math.max(1, group.length);
        group.forEach((e, i) =>
          ports.set(key(e), {
            y: top + gap * (i + 0.5),
            entry: 20 + (group === above ? i : group.length - 1 - i) * 14,
            gap,
          }),
        );
      }
      if (links.length > 1)
        for (const edge of links) {
          const port = ports.get(key(edge));
          port.gap = Math.min(
            ...links
              .filter((other) => other !== edge)
              .map((other) => Math.abs(ports.get(key(other)).y - port.y)),
          );
        }
    }
    // Incoming and outgoing wires on one side share a single port order.
    // Separate allocation can interleave them and create an avoidable crossing
    // immediately outside the card, even when each group is ordered correctly.
    for (const box of boxes)
      for (const side of ["left", "right", "top", "bottom"]) {
        const ins = (incoming.get(box.id) || []).filter(
            (e) => sides.get(key(e)).targetSide === side,
          ),
          outs = (outgoing.get(box.id) || []).filter(
            (e) => sides.get(key(e)).sourceSide === side,
          );
        if (!ins.length || !outs.length) continue;
        const horizontal = side === "top" || side === "bottom",
          length = horizontal ? W : H,
          axis = horizontal ? "x" : "y",
          normal = horizontal ? "y" : "x",
          entries = [
            ...ins.map((edge) => ({
              edge,
              input: true,
              peer: byId.get(edge.source),
            })),
            ...outs.map((edge) => ({
              edge,
              input: false,
              peer: byId.get(edge.target),
            })),
          ];
        entries.sort((a, b) => {
          const aBank = Math.sign(a.peer[axis] - box[axis]),
            bBank = Math.sign(b.peer[axis] - box[axis]);
          return (
            aBank - bBank ||
            (Math.abs(a.peer[normal] - box[normal]) -
              Math.abs(b.peer[normal] - box[normal])) *
              (aBank > 0 ? -1 : 1) ||
            key(a.edge).localeCompare(key(b.edge)) ||
            Number(a.input) - Number(b.input)
          );
        });
        const gap = (length - 40) / (entries.length + 1);
        entries.forEach(({ edge, input }, i) => {
          const point = portPoint(box, side, 20 + gap * (i + 1));
          if (input)
            ports.set(key(edge), {
              ...ports.get(key(edge)),
              point,
              y: point.y,
              gap,
            });
          else sourcePorts.set(key(edge), point);
        });
      }
    const order = [...edges].sort((a, b) => {
      const aa = byId.get(a.source),
        ab = byId.get(a.target),
        ba = byId.get(b.source),
        bb = byId.get(b.target);
      const priority = (e, s, t) =>
        e.isDefault && s.y === t.y && t.x > s.x
          ? 0
          : t.x > s.x && t.y >= s.y
            ? 1
            : 2;
      return (
        priority(a, aa, ab) - priority(b, ba, bb) ||
        ba.x - aa.x ||
        aa.y - ba.y ||
        key(a).localeCompare(key(b))
      );
    });
    const reserved = [],
      result = {},
      corridors = new Map(),
      spacing = Math.max(20, 8 / Math.max(0.04, zoom));
    for (const e of order) {
      const a = byId.get(e.source),
        b = byId.get(e.target),
        port = ports.get(key(e)),
        side = sides.get(key(e)),
        startPoint = sourcePorts.get(key(e)),
        endPoint = port.point || { x: b.x, y: port.y },
        feedback = b.x <= a.x,
        band = [Math.min(a.y, b.y), Math.max(a.y, b.y)].join(":");
      const outer = b.x < groupLeft.get(e.source) && a.y !== b.y;
      const outerSide = a.y > b.y ? "below" : "above",
        corridor = outer ? outerSide + ":" + a.y : band;
      const intervals = corridors.get(corridor) || [],
        left = Math.min(a.x, b.x) - Math.max(20, port.entry),
        right = Math.max(a.x + W, b.x);
      let track = 0;
      if (!(e.isDefault && a.y === b.y && b.x > a.x)) {
        while (
          intervals[track]?.some(
            ([start, end]) => left < end + 20 && right > start - 20,
          )
        )
          track++;
        (intervals[track] ??= []).push([left, right]);
        corridors.set(corridor, intervals);
      }
      const channel = outer
        ? outerSide === "below"
          ? a.y + H + 20 + track * spacing
          : a.y - 20 - track * spacing
        : a.y !== b.y
          ? Math.min(a.y, b.y) + H + 20 + track * spacing
          : Math.min(a.y, b.y) - 20 - track * spacing;
      const peers = outgoing.get(e.source),
        rank = peers.indexOf(e);
      const points = route(a, b, boxes, reserved, {
        ...side,
        startPoint,
        endPoint,
        endY: port.y,
        entry: port.entry,
        exit: 20 + rank * 14,
        inset: 4 / Math.max(0.04, zoom),
        spacing,
        channel,
        below: outer && outerSide === "below" ? a.y + H + 20 : undefined,
        above: outer && outerSide === "above" ? a.y - 20 : undefined,
      });
      const lineSegments = segments(points);
      reserved.push(...lineSegments.slice(1, -1));
      const horizontal = lineSegments
        .filter(([p, q]) => p.y === q.y)
        .sort(
          (a, b) => Math.abs(b[0].x - b[1].x) - Math.abs(a[0].x - a[1].x),
        )[0];
      result[key(e)] = {
        d: svg(points),
        points,
        feedback,
        kind: kinds[key(e)],
        arrow: Math.min(7 / Math.max(0.04, zoom), Math.max(2, port.gap * 0.7)),
        start: startPoint,
        end: endPoint,
        ...side,
        label: horizontal
          ? { x: (horizontal[0].x + horizontal[1].x) / 2, y: horizontal[0].y }
          : points[0],
      };
    }
    return result;
  }
  window.CLMMap = {
    arrange,
    mainPath,
    automatic,
    layout,
    routes,
    connectionKinds,
    metrics: { width: W, height: H, gapX: GAP_X, gapY: GAP_Y },
    path: (a, b, boxes, direction = "next", inset = 0) =>
      svg(route(a, b, [...new Set([a, b, ...boxes])], [], { inset })),
  };
})();
