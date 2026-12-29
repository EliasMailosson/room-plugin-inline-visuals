// Runs inside the sandboxed visual. Authors describe data and relations; this file works out the geometry.
(() => {
  const SVG = 'http://www.w3.org/2000/svg';
  const TONES = ['blue', 'orange', 'violet', 'teal', 'amber', 'rose'];
  const lang = document.querySelector('section[lang]')?.lang || 'en';
  const words = lang.startsWith('sv')
    ? { table: 'Visa som tabell', chart: 'Visa som diagram', total: 'Totalt', period: 'Visa', keys: 'Piltangenter läser av värden', none: 'saknas', failed: 'Den här delen kunde inte ritas.', to: 'till' }
    : { table: 'Show as table', chart: 'Show as chart', total: 'Total', period: 'Show', keys: 'Arrow keys read the values', none: 'missing', failed: 'This part could not be drawn.', to: 'to' };

  // Text always goes in through textContent, so labels can never become markup.
  function el(name, props = {}, ...children) {
    const { text, style, ...attributes } = props;
    const node = document.createElement(name);
    for (const [key, value] of Object.entries(attributes)) if (value !== undefined && value !== false) node.setAttribute(key, value === true ? '' : value);
    if (text !== undefined) node.textContent = text;
    if (style) node.style.cssText = style;
    node.append(...children.filter(Boolean));
    return node;
  }
  function shape(name, attributes, parent, text) {
    const node = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    parent?.append(node);
    return node;
  }
  function icon(name) {
    const svg = shape('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' });
    for (const d of window.visualIcons?.[name] ?? []) shape('path', { d }, svg);
    return svg;
  }
  const spec = (host) => JSON.parse(host.querySelector('script[type="application/json"]').textContent);
  const onResize = (host, draw) => {
    let width = 0;
    new ResizeObserver(() => {
      if (host.clientWidth && host.clientWidth !== width) {
        width = host.clientWidth;
        draw(width);
      }
    }).observe(host);
    width = host.clientWidth;
    draw(width);
  };

  // Something that scrolls sideways must be reachable by keyboard.
  const reachable = (box) => (box.scrollWidth > box.clientWidth ? box.setAttribute('tabindex', '0') : box.removeAttribute('tabindex'));

  // ---------------------------------------------------------------- diagrams

  const NARROWEST = 88;

  const STUB = 14;
  const SIDES = [
    { dx: 1, dy: 0 },
    { dx: -1, dy: 0 },
    { dx: 0, dy: 1 },
    { dx: 0, dy: -1 },
  ];
  const portOf = (r, side, shift) => ({
    x: side.dx ? r.x + (side.dx > 0 ? r.w : 0) : r.x + r.w / 2 + shift,
    y: side.dy ? r.y + (side.dy > 0 ? r.h : 0) : r.y + r.h / 2 + shift,
  });
  const hits = (x1, y1, x2, y2, r, pad) =>
    Math.max(x1, x2) > r.x - pad && Math.min(x1, x2) < r.x + r.w + pad && Math.max(y1, y2) > r.y - pad && Math.min(y1, y2) < r.y + r.h + pad;

  class Heap {
    items = [];
    push(item) {
      const a = this.items;
      let i = a.push(item) - 1;
      while (i && a[(i - 1) >> 1].cost > item.cost) {
        a[i] = a[(i - 1) >> 1];
        i = (i - 1) >> 1;
      }
      a[i] = item;
    }
    pop() {
      const a = this.items;
      const top = a[0];
      const last = a.pop();
      if (a.length) {
        let i = 0;
        for (;;) {
          let child = 2 * i + 1;
          if (child + 1 < a.length && a[child + 1].cost < a[child].cost) child++;
          if (child >= a.length || a[child].cost >= last.cost) break;
          a[i] = a[child];
          i = child;
        }
        a[i] = last;
      }
      return top;
    }
  }

  // Shortest right-angled path on a shared grid. Bends, crossings and shared stretches cost extra.
  function routeAll(edges, rects, gutters, soft, across, width, stub, nudged = new Set()) {
    const paired = (e) => edges.some((o) => o.from === e.to && o.to === e.from);
    const shift = (e) => (paired(e) ? (e.from < e.to ? 9 : -9) : nudged.has(e) ? 12 : 0);
    const xs = new Set(gutters.x);
    const ys = new Set(gutters.y);
    for (const e of edges)
      for (const r of [rects[e.from], rects[e.to]])
        for (const side of SIDES) {
          const p = portOf(r, side, shift(e));
          xs.add(p.x + side.dx * stub);
          ys.add(p.y + side.dy * stub);
        }
    const X = [...xs].filter((x) => x >= 1 && x <= width - 1).sort((a, b) => a - b);
    const Y = [...ys].filter((y) => y >= 1).sort((a, b) => a - b);
    const lanes = { x: new Set(gutters.x), y: new Set(gutters.y) };
    const boxes = Object.values(rects);
    const used = new Map();
    const kin = (a, b) => (a.from === b.from || a.to === b.to) && !a.dashed === !b.dashed && a.tone === b.tone;
    const foreign = (key, e) => (used.get(key) ?? []).some((o) => !kin(o, e));
    const mark = (key, e) => used.set(key, [...(used.get(key) ?? []), e]);

    const span = (e) => Math.abs(rects[e.from].x - rects[e.to].x) + Math.abs(rects[e.from].y - rects[e.to].y);
    const routes = new Map();
    for (const e of [...edges].sort((a, b) => span(a) - span(b))) {
      const a = rects[e.from];
      const b = rects[e.to];
      // Leave and arrive along the reading direction whenever the two nodes differ in it.
      const flows = across ? Math.abs(a.x - b.x) > a.w && a.y !== b.y : Math.abs(a.y - b.y) > a.h && a.x !== b.x;
      const detour = across ? 48 : 48 + Math.max(0, a.w - a.h) / 2;
      const bias = (side) => (flows && (across ? side.dy : side.dx) ? detour : 0);
      const busy = (id, s) => (foreign(`${id}:${s}:${shift(e)}`, e) ? 160 : 0);
      const heap = new Heap();
      const best = new Map();
      const goals = new Map();
      SIDES.forEach((side, s) => {
        const from = portOf(a, side, shift(e));
        const to = portOf(b, side, shift(e));
        const start = { i: X.indexOf(from.x + side.dx * stub), j: Y.indexOf(from.y + side.dy * stub), dir: s, cost: bias(side) + busy(e.from, s), port: from, side: s, prev: null };
        if (start.i >= 0 && start.j >= 0) heap.push(start);
        goals.set(`${X.indexOf(to.x + side.dx * stub)},${Y.indexOf(to.y + side.dy * stub)},${s ^ 1}`, { port: to, side: s, cost: bias(side) + busy(e.to, s) });
      });
      let found = null;
      while (heap.items.length) {
        const at = heap.pop();
        if (at.goal) {
          found = at;
          break;
        }
        const key = `${at.i},${at.j},${at.dir}`;
        if (best.has(key)) continue;
        best.set(key, true);
        if (boxes.some((r) => hits(X[at.i], Y[at.j], X[at.i], Y[at.j], r, 6))) continue;
        const goal = goals.get(key);
        if (goal) heap.push({ ...at, cost: at.cost + goal.cost, goal });
        SIDES.forEach((side, dir) => {
          if (dir === (at.dir ^ 1)) return;
          const i = at.i + side.dx;
          const j = at.j + side.dy;
          if (i < 0 || j < 0 || i >= X.length || j >= Y.length) return;
          const line = [X[at.i], Y[at.j], X[i], Y[j]];
          if (boxes.some((r) => hits(...line, r, 6))) return;
          const length = Math.abs(line[0] - line[2]) + Math.abs(line[1] - line[3]);
          const axis = side.dx ? 'h' : 'v';
          let cost = at.cost + length;
          if (dir !== at.dir) cost += (at.dir < 2 ? lanes.x.has(X[at.i]) : lanes.y.has(Y[at.j])) ? 42 : 48;
          if (foreign(`${axis}${Math.min(at.i, i)},${Math.min(at.j, j)}`, e)) cost += 60 + length * 4;
          if (foreign(`${axis === 'h' ? 'v' : 'h'}@${i},${j}`, e)) cost += 30;
          if (soft.some((r) => hits(...line, r, 2))) cost += 90;
          heap.push({ i, j, dir, cost, port: at.port, side: at.side, prev: at });
        });
      }
      if (!found) continue;
      const points = [found.goal.port];
      for (let n = found; n; n = n.prev) {
        points.unshift({ x: X[n.i], y: Y[n.j] });
        if (n.prev) {
          const axis = n.i === n.prev.i ? 'v' : 'h';
          mark(`${axis}${Math.min(n.i, n.prev.i)},${Math.min(n.j, n.prev.j)}`, e);
          mark(`${axis}@${n.i},${n.j}`, e);
          mark(`${axis}@${n.prev.i},${n.prev.j}`, e);
        }
      }
      points.unshift(found.port);
      mark(`${e.from}:${found.side}:${shift(e)}`, e);
      mark(`${e.to}:${found.goal.side}:${shift(e)}`, e);
      routes.set(e, points.filter((p, k) => {
        const [q, r] = [points[k - 1], points[k + 1]];
        return !q || !r || !((q.x === p.x && p.x === r.x) || (q.y === p.y && p.y === r.y));
      }));
    }
    // One line arriving where another leaves reads as a single line with two heads: move the leaving one aside.
    if (!nudged.size) {
      const leaving = edges.filter((b) => routes.has(b) && [...routes.values()].some((points) => {
        const [end, start] = [points.at(-1), routes.get(b)[0]];
        return Math.hypot(end.x - start.x, end.y - start.y) < 6;
      }));
      const again = leaving.length && routeAll(edges, rects, gutters, soft, across, width, stub, new Set(leaving));
      if (again && again.size === routes.size) return again;
    }
    return routes;
  }

  const toward = (from, to, distance) => {
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: from.x + ((to.x - from.x) * distance) / length, y: from.y + ((to.y - from.y) * distance) / length };
  };
  function roundedPath(points) {
    let d = `M${points[0].x} ${points[0].y}`;
    for (let k = 1; k < points.length - 1; k++) {
      const p = points[k];
      const near = (q) => Math.min(8, Math.hypot(q.x - p.x, q.y - p.y) / 2);
      const a = toward(p, points[k - 1], near(points[k - 1]));
      const b = toward(p, points[k + 1], near(points[k + 1]));
      d += `L${a.x} ${a.y}Q${p.x} ${p.y} ${b.x} ${b.y}`;
    }
    const end = points.at(-1);
    return `${d}L${end.x} ${end.y}`;
  }
  function arrowHead(tip, before) {
    const back = toward(tip, before, 6);
    const [nx, ny] = [(back.y - tip.y) * 0.75, (tip.x - back.x) * 0.75];
    return `M${back.x + nx} ${back.y + ny}L${tip.x} ${tip.y}L${back.x - nx} ${back.y - ny}`;
  }

  function diagram(host) {
    const { nodes, edges = [], groups = [] } = spec(host);
    const across = (host.dataset.direction ?? 'right') !== 'down';
    const names = Object.fromEntries(nodes.map((n) => [n.id, n.label]));
    const wires = shape('svg', { class: 'wires', 'aria-hidden': 'true' });
    const frames = groups.map((g) => el('div', { class: 'group', 'data-tone': g.tone }));
    const captions = groups.map((g) => el('span', { class: 'group-name', 'data-tone': g.tone, text: g.label }));
    const panel = nodes.some((n) => n.detail) && el('p', { class: 'detail', 'aria-live': 'polite' });
    const boxes = Object.fromEntries(nodes.map((n) => {
      const text = el('span', {}, el('strong', { text: n.label }), n.note && el('small', { text: n.note }));
      const box = el(n.detail ? 'button' : 'div', { class: 'node', 'data-tone': n.tone, 'data-kind': n.kind, ...(n.detail ? { type: 'button', 'aria-pressed': 'false' } : {}) }, n.icon && icon(n.icon), text);
      return [n.id, box];
    }));
    const labels = new Map(edges.filter((e) => e.label).map((e) => [e, el('span', { class: 'edge-label', 'aria-hidden': 'true', text: e.label })]));
    const list = el('ul', { class: 'sr-only' }, ...edges.map((e) => el('li', { text: `${names[e.from]} ${words.to} ${names[e.to]}${e.label ? `: ${e.label}` : ''}` })));
    const stage = el('div', { class: 'stage' }, ...frames, wires, ...captions, ...Object.values(boxes), ...labels.values());
    const view = el('div', { class: 'scrolls', role: 'group', 'aria-label': host.getAttribute('aria-label') ?? host.closest('figure')?.querySelector('h2')?.textContent ?? '' }, stage);
    host.append(view, list, ...(panel ? [panel] : []));

    // Pointing at a node keeps its own connections and quiets the rest.
    const focusOn = (id) => {
      const linked = new Set([id, ...edges.filter((e) => e.from === id || e.to === id).flatMap((e) => [e.from, e.to])]);
      for (const n of nodes) boxes[n.id].toggleAttribute('data-dim', id !== null && !linked.has(n.id));
      for (const path of wires.children) path.toggleAttribute('data-dim', id !== null && path.dataset.from !== id && path.dataset.to !== id);
      for (const [e, label] of labels) label.toggleAttribute('data-dim', id !== null && e.from !== id && e.to !== id);
    };
    for (const n of nodes) {
      const box = boxes[n.id];
      box.addEventListener('pointerenter', (event) => event.pointerType === 'mouse' && focusOn(n.id));
      box.addEventListener('pointerleave', () => focusOn(null));
      if (n.detail) box.addEventListener('click', () => {
        const open = box.getAttribute('aria-pressed') !== 'true';
        for (const other of nodes) if (other.detail) boxes[other.id].setAttribute('aria-pressed', String(open && other === n));
        panel.replaceChildren(...(open ? [el('strong', { text: n.label }), ` ${n.detail}`] : []));
      });
    }

    const inside = (g) => groups.filter((o) => o !== g && o.nodes.every((id) => g.nodes.includes(id)) && o.nodes.length < g.nodes.length);
    const depth = (g) => 1 + Math.max(0, ...inside(g).map(depth));
    const depths = groups.map(depth);
    const deepest = Math.max(0, ...depths);
    const padOf = (level) => (level ? 12 + (level - 1) * 12 : 0);
    const topOf = (level) => (level ? 6 + level * 28 : 0);

    onResize(host, (available) => {
      if (!available) return;
      let width = available;
      for (const box of Object.values(boxes)) box.style.cssText = 'width:max-content;max-width:200px';
      const wanted = Math.min(200, Math.max(104, ...Object.values(boxes).map((b) => Math.ceil(b.getBoundingClientRect().width))));
      const labelWidth = Math.max(0, ...[...labels.values()].map((l) => l.offsetWidth));
      const size = (axis) => Math.max(...nodes.map((n) => n.at[axis])) + 1;
      const skips = edges.some((e) => {
        const [a, b] = [e.from, e.to].map((id) => nodes.find((n) => n.id === id).at);
        // Lines past a node, or back to an earlier one, get a lane around the outside.
        const back = across ? b[0] < a[0] : b[1] < a[1];
        return back || (a[0] === b[0] && Math.abs(a[1] - b[1]) > 1) || (a[1] === b[1] && Math.abs(a[0] - b[0]) > 1);
      });
      const margin = Math.max(padOf(deepest), skips ? 2 * STUB + 4 : 1);
      const fit = (columns, gap) => (width - 2 * margin - (columns - 1) * gap) / columns;
      const base = deepest ? 2 * padOf(deepest) + 18 : 44;
      const roomy = Math.max(base, across && labelWidth ? labelWidth + 28 : 0);
      const turn = fit(size(0), roomy) < Math.min(wanted, 112) && size(0) > size(1);
      const at = (n) => (turn ? [n.at[1], n.at[0]] : n.at);
      const flowsAcross = across !== turn;
      const columns = size(turn ? 1 : 0);
      let gapX = flowsAcross ? roomy : Math.max(base, 28);
      if (fit(columns, gapX) < NARROWEST) gapX = Math.max(deepest ? base : 24, 24);
      // Too many columns for this screen: keep the text readable and let the diagram scroll.
      width = Math.max(width, Math.ceil(2 * margin + columns * NARROWEST + (columns - 1) * gapX));
      const nodeWidth = Math.floor(Math.min(wanted, fit(columns, gapX)));
      if (columns > 1) gapX = Math.min(Math.max(gapX, 104), (width - 2 * margin - columns * nodeWidth) / (columns - 1));
      const left = Math.max(margin, (width - columns * nodeWidth - (columns - 1) * gapX) / 2);

      for (const box of Object.values(boxes)) box.style.cssText = `width:${nodeWidth}px`;
      const nodeHeight = Math.max(...Object.values(boxes).map((b) => b.offsetHeight));
      const labelHeight = Math.max(0, ...[...labels.values()].map((l) => l.offsetHeight));
      const gapY = Math.max(44, deepest ? topOf(deepest) + padOf(deepest) + 20 : 0, flowsAcross ? 0 : labelHeight + 40);
      // Room above the first row only for the group names that are actually there.
      const row = (n) => at(n)[1];
      const first = Math.min(...nodes.map(row));
      const heading = Math.max(0, ...groups.map((g, k) => topOf(depths[k]) - (Math.min(...nodes.filter((n) => g.nodes.includes(n.id)).map(row)) - first) * (nodeHeight + gapY)));
      const top = Math.max(heading, skips ? 2 * STUB + 4 : 1);
      const rects = Object.fromEntries(nodes.map((n) => {
        const [column, row] = at(n);
        return [n.id, { x: Math.round(left + column * (nodeWidth + gapX)), y: Math.round(top + row * (nodeHeight + gapY)), w: nodeWidth, h: nodeHeight }];
      }));
      for (const n of nodes) boxes[n.id].style.cssText = `width:${nodeWidth}px;height:${nodeHeight}px;left:${rects[n.id].x}px;top:${rects[n.id].y}px`;

      const tags = groups.map((g, k) => {
        const members = g.nodes.map((id) => rects[id]);
        const pad = padOf(depths[k]);
        const x = Math.min(...members.map((r) => r.x)) - pad;
        const y = Math.min(...members.map((r) => r.y)) - topOf(depths[k]);
        const right = Math.max(...members.map((r) => r.x + r.w)) + pad;
        const bottom = Math.max(...members.map((r) => r.y + r.h)) + pad;
        frames[k].style.cssText = `left:${x}px;top:${y}px;width:${right - x}px;height:${bottom - y}px;z-index:${-depths[k]}`;
        const { offsetWidth: w, offsetHeight: h } = captions[k];
        return { x: x + 10, y: y + 5, w, h, bottom, right: right - w - 10, frame: { x, y, w: right - x, h: bottom - y } };
      });

      const centers = (key, extent, gap) => [...new Set(Object.values(rects).flatMap((r) => [r[key] - gap / 2, r[key] + extent + gap / 2]))];
      const gutters = {
        x: centers('x', nodeWidth, gapX).filter((x) => x > 4 && x < width - 4).concat(skips ? [left - STUB, left - 2 * STUB, ...[1, 2].map((k) => left + columns * nodeWidth + (columns - 1) * gapX + k * STUB)] : []),
        // Fork early when lines carry labels, so each label gets a stretch of its own.
        y: (flowsAcross || !labels.size ? centers('y', nodeHeight, gapY) : Object.values(rects).map((r) => r.y + nodeHeight + (deepest ? padOf(deepest) + 12 : 18))).filter((y) => y > 0),
      };
      if (skips) gutters.y.push(top - STUB, top - 2 * STUB);
      const routes = routeAll(edges, rects, gutters, tags, flowsAcross, width, Math.min(STUB, gapY / 2, columns > 1 ? gapX / 2 : STUB));

      wires.replaceChildren();
      const lines = [];
      let bottom = Math.max(...Object.values(rects).map((r) => r.y + r.h), ...tags.map((t) => t.bottom));
      for (const [e, points] of routes) {
        const drawn = [e.both ? toward(points[0], points[1], 3) : points[0], ...points.slice(1, -1), toward(points.at(-1), points.at(-2), 3)];
        const common = { 'data-from': e.from, 'data-to': e.to, ...(e.tone ? { 'data-tone': e.tone } : {}) };
        shape('path', { ...common, class: e.dashed ? 'wire dashed' : 'wire', d: roundedPath(drawn) }, wires);
        shape('path', { ...common, class: 'wire head', d: arrowHead(drawn.at(-1), drawn.at(-2)) + (e.both ? arrowHead(drawn[0], drawn[1]) : '') }, wires);
        points.slice(1).forEach((p, k) => lines.push({ e, a: points[k], b: p }));
        bottom = Math.max(bottom, ...points.map((p) => p.y));
      }

      // A group name steps aside for a line. If there is no room, it covers the line instead.
      tags.forEach((tag, k) => {
        const clear = (x) => !lines.some(({ a, b }) => hits(a.x, a.y, b.x, b.y, { ...tag, x }, 2));
        const beside = lines.filter(({ a, b }) => a.x === b.x && hits(a.x, a.y, b.x, b.y, tag, 2)).map(({ a }) => a.x + 6);
        const x = [tag.x, tag.right, ...beside].find((spot) => spot <= tag.right && clear(spot));
        captions[k].toggleAttribute('data-covers', x === undefined);
        tag.x = x ?? tag.x;
        captions[k].style.cssText = `left:${tag.x}px;top:${tag.y}px`;
      });

      // Each label takes the clearest spot beside its own line.
      const taken = [];
      for (const [e, label] of labels) {
        const [w, h] = [label.offsetWidth, label.offsetHeight];
        const spots = lines.filter((l) => l.e === e).flatMap(({ a, b }) => {
          const length = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
          return [0.5, 0.3, 0.7, 0.85].flatMap((t) => {
            const [x, y] = [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t];
            // On a stretch that several lines share, a label would not say which one it means.
            const shared = lines.some((l) => l.e !== e && hits(l.a.x, l.a.y, l.b.x, l.b.y, { x, y, w: 0, h: 0 }, 2));
            const spread = Math.abs(t - 0.5) * 10 - Math.min(length, 160) / 10 + (shared ? 500 : 0);
            return a.y === b.y
              ? [{ x: x - w / 2, y: y - h - 3, cost: spread }, { x: x - w / 2, y: y + 3, cost: spread + 3 }]
              : [{ x: x + 7, y: y - h / 2, cost: spread }, { x: x - w - 7, y: y - h / 2, cost: spread + 3 }];
          });
        });
        for (const s of spots) {
          const box = { x: s.x, y: s.y, w, h };
          for (const r of [...Object.values(rects), ...taken, ...tags]) if (hits(s.x, s.y, s.x + w, s.y + h, r, 1)) s.cost += 1000;
          for (const l of lines) if (hits(l.a.x, l.a.y, l.b.x, l.b.y, box, 0)) s.cost += 200;
          for (const { frame: f } of tags) {
            const within = s.x > f.x + 2 && s.x + w < f.x + f.w - 2 && s.y > f.y + 2 && s.y + h < f.y + f.h - 2;
            if (!within && hits(s.x, s.y, s.x + w, s.y + h, f, 1)) s.cost += 60;
          }
          if (s.x < 0 || s.x + w > width || s.y < 0) s.cost += 1000;
        }
        const spot = spots.sort((a, b) => a.cost - b.cost)[0];
        if (!spot) continue;
        taken.push({ x: spot.x, y: spot.y, w, h });
        label.style.cssText = `left:${spot.x}px;top:${spot.y}px`;
        bottom = Math.max(bottom, spot.y + h);
      }
      stage.style.cssText = `width:${width}px;height:${Math.ceil(bottom + 2)}px`;
      reachable(view);
      wires.setAttribute('width', width);
      wires.setAttribute('height', Math.ceil(bottom + 2));
    });
  }

  // ------------------------------------------------------------------ charts

  const measure = document.createElement('canvas').getContext('2d');
  function textWidth(text, host) {
    const style = getComputedStyle(host);
    measure.font = `${parseFloat(style.fontSize) * 0.8125}px ${style.fontFamily}`;
    return measure.measureText(text).width;
  }
  function ticksFor(low, high, count) {
    // Flat data still needs a scale to sit on.
    if (low === high) [low, high] = low ? [low - Math.abs(low) / 10, high + Math.abs(high) / 10] : [0, 1];
    const raw = (high - low || 1) / count;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].find((m) => m * power >= raw * 0.999) * power;
    const first = Math.floor(low / step + 1e-9);
    const last = Math.ceil(high / step - 1e-9);
    return Array.from({ length: last - first + 1 }, (_, k) => +((first + k) * step).toPrecision(12));
  }
  const DATE = /^\d{4}-\d{2}(-\d{2})?$/;
  const present = (v) => typeof v === 'number' && Number.isFinite(v);

  function chart(host) {
    const root = spec(host);
    const views = root.views ?? [{}];
    const hidden = new Set();
    let view = 0;
    let active = null;
    let asTable = false;
    let data;
    let geometry;

    // A series keeps its color in every view, whatever the order there.
    const tones = new Map();
    const everySeries = [root, ...views].flatMap((v) => v.series ?? []);
    for (const s of everySeries) if (s.tone && !tones.has(s.name)) tones.set(s.name, s.tone);
    for (const s of everySeries) if (!tones.has(s.name)) tones.set(s.name, TONES.find((tone) => ![...tones.values()].includes(tone)) ?? TONES[tones.size % TONES.length]);

    const plain = (value, compact, decimals) => {
      const wide = compact && Math.abs(value) >= 10000;
      return new Intl.NumberFormat(lang, { maximumFractionDigits: decimals ?? (Math.abs(value) < 10 ? 2 : 1), ...(wide ? { notation: 'compact' } : {}) }).format(value);
    };
    const across = (value) => `${plain(value)}${data.xUnit ? `\u00a0${data.xUnit}` : ''}`;
    const number = (value, compact) => {
      const unit = data.unit ?? '';
      const text = plain(value, compact, data.decimals);
      if (/^[$€£]$/.test(unit)) return value < 0 ? `−${unit}${text.replace(/^[-−]/, '')}` : unit + text;
      return unit && !compact ? `${text}${unit === '%' && !lang.startsWith('sv') ? '' : '\u00a0'}${unit}` : text;
    };
    const load = () => {
      const merged = { ...root, ...views[view] };
      const series = (merged.series ?? []).map((s) => ({ ...s, tone: tones.get(s.name) }));
      const type = merged.type ?? 'line';
      const x = merged.x ?? [];
      const dates = x.length > 0 && x.every((v) => DATE.test(v));
      const long = dates && x[0].length === 7 ? { month: 'long', year: 'numeric' } : { day: 'numeric', month: 'long', year: 'numeric' };
      const short = dates && x[0].length === 7 ? { month: 'short' } : { day: 'numeric', month: 'short' };
      const time = (v) => Date.parse(v.length === 7 ? `${v}-01` : v);
      const names = (options) => (v) => (dates ? new Intl.DateTimeFormat(lang, { ...options, timeZone: 'UTC' }).format(time(v)) : typeof v === 'number' ? new Intl.NumberFormat(lang, { useGrouping: false, maximumFractionDigits: 3 }).format(v) : String(v));
      const scaled = type !== 'bar' && (dates || (x.length > 0 && x.every(present)));
      data = { ...merged, type, x, series, shown: series.filter((s) => !hidden.has(s.name)), short: x.map((v, k) => names(short)(v) + (dates && x[0].slice(0, 4) !== x.at(-1).slice(0, 4) && (k === 0 || v.slice(0, 4) !== x[k - 1].slice(0, 4)) ? ` ${v.slice(0, 4)}` : '')), full: x.map(names(long)), at: scaled ? x.map((v) => (dates ? time(v) : v)) : x.map((_, k) => k), references: merged.reference ? [merged.reference].flat() : [] };
    };

    const label = host.getAttribute('aria-label') ?? host.closest('figure')?.querySelector('h2')?.textContent ?? '';
    const legend = el('div', { class: 'legend' });
    const picker = views.length > 1 && el('div', { class: 'segments', role: 'group', 'aria-label': words.period }, ...views.map((v, k) => el('button', { type: 'button', 'aria-pressed': String(k === 0), text: v.label })));
    const toggle = el('button', { type: 'button', class: 'btn icon-only quiet', 'aria-label': words.table, 'aria-pressed': 'false' }, icon('table'));
    const top = el('div', { class: 'chart-top' }, picker, legend, toggle);
    const bare = () => top.toggleAttribute('data-bare', !picker && data.series.length < 2);
    const plot = el('div', { class: 'chart-plot', tabindex: '0', role: 'group', 'aria-label': `${label}. ${words.keys}` });
    const tip = el('div', { class: 'tip', hidden: true });
    const live = el('p', { class: 'sr-only', 'aria-live': 'polite' });
    const table = el('div', { class: 'chart-table scrolls', hidden: true, role: 'region', 'aria-label': label });
    host.append(top, plot, table, live);

    const swatch = (s) => el('i', { class: data.type === 'line' || s.as === 'line' ? 'key line' : 'key', 'data-tone': s.tone });
    function drawLegend() {
      legend.replaceChildren();
      bare();
      if (data.series.length < 2) return;
      for (const s of data.series) {
        const button = el('button', { type: 'button', 'aria-pressed': String(!hidden.has(s.name)) }, swatch(s), s.name);
        button.addEventListener('click', () => {
          if (hidden.has(s.name)) hidden.delete(s.name);
          else if (data.shown.length > 1) hidden.add(s.name);
          button.setAttribute('aria-pressed', String(!hidden.has(s.name)));
          load();
          draw(host.clientWidth);
          drawTable();
        });
        legend.append(button);
      }
    }
    function drawTable() {
      const cell = (tag, text, scope) => el(tag, { text, scope, class: tag === 'td' ? 'num' : undefined });
      const rows = data.type === 'scatter'
        ? data.shown.flatMap((s) => s.points.map(([x, y, name]) => [name ?? s.name, across(x), number(y)]))
        : data.x.map((_, k) => [data.full[k], ...data.shown.map((s) => (present(s.values[k]) ? number(s.values[k]) : words.none))]);
      const head = data.type === 'scatter' ? ['', data.xLabel ?? 'x', data.yLabel ?? 'y'] : ['', ...data.shown.map((s) => s.name)];
      table.replaceChildren(el('table', {}, el('thead', {}, el('tr', {}, ...head.map((t) => cell('th', t, 'col')))), el('tbody', {}, ...rows.map(([first, ...rest]) => el('tr', {}, cell('th', first, 'row'), ...rest.map((t) => cell('td', t)))))));
    }

    function draw(width) {
      if (!width) return;
      reachable(table);
      const { type, shown, stacked, references } = data;
      const small = parseFloat(getComputedStyle(host).fontSize) * 0.8125;
      const bars = shown.filter((s) => type === 'bar' && s.as !== 'line');
      const paths = type === 'scatter' ? [] : shown.filter((s) => !bars.includes(s));
      const count = data.x.length;
      const widest = (texts) => Math.max(0, ...texts.map((t) => textWidth(t, host)));
      // Names that do not fit under their columns turn the chart on its side.
      const sideways = type === 'bar' && !paths.length && (data.horizontal ?? (!data.x.every((v) => DATE.test(v)) && widest(data.short) + 14 > (width - 48) / count));

      const base = new Map();
      if (stacked) {
        const up = data.x.map(() => 0);
        const down = data.x.map(() => 0);
        for (const s of type === 'bar' ? bars : paths) base.set(s, s.values.map((v, k) => {
          const pile = v < 0 ? down : up;
          const from = pile[k];
          pile[k] += present(v) ? v : 0;
          return [from, pile[k]];
        }));
      }
      const values = type === 'scatter' ? shown.flatMap((s) => s.points.map((p) => p[1])) : shown.flatMap((s) => base.get(s)?.flat() ?? s.values.filter(present));
      values.push(...references.map((r) => r.value));
      const grounded = type === 'bar' || type === 'area' || data.zero !== false;
      const low = Math.min(...values, ...(grounded ? [0] : []));
      const high = Math.max(...values, ...(grounded ? [0] : []));
      const ticks = ticksFor(low, high, sideways ? Math.max(2, Math.floor(width / 130)) : 4);
      const [min, max] = [ticks[0], ticks.at(-1)];
      const tickText = ticks.map((t) => number(t, true));

      const ends = !stacked && paths.length && type !== 'bar' && width >= 440 ? paths.map((s) => {
        const k = s.values.findLastIndex(present);
        return { s, k, text: shown.length > 1 ? s.name : number(s.values[k]) };
      }) : [];
      const crowded = [...ends].sort((a, b) => a.s.values[a.k] - b.s.values[b.k]).some((e, k, all) => k && ((e.s.values[e.k] - all[k - 1].s.values[all[k - 1].k]) / (max - min)) * 200 < small * 1.4);
      const named = crowded ? [] : ends;
      const rowHeight = Math.max(30, bars.length > 1 && !stacked ? bars.length * 16 + 12 : 0);
      const pad = {
        top: 10 + ((sideways ? references.length : data.yLabel) ? small * 1.6 : 0),
        right: sideways ? widest(bars.length === 1 ? bars[0].values.filter(present).map((v) => number(v)) : tickText) + 12 : named.length ? widest(named.map((e) => e.text)) + 16 : 8,
        bottom: small * 1.4 + 14 + (type === 'scatter' && data.xLabel ? small * 1.6 : 0),
        left: sideways ? Math.min(widest(data.short) + 12, width * 0.4) : widest(tickText) + 12,
      };
      const height = sideways ? count * rowHeight + pad.top + pad.bottom : (data.height ?? 240) + pad.top;
      const [innerW, innerH] = [width - pad.left - pad.right, height - pad.top - pad.bottom];
      const Y = (v) => pad.top + innerH - ((v - min) / (max - min)) * innerH;
      const V = (v) => pad.left + ((v - min) / (max - min)) * innerW;
      const svg = shape('svg', { width, height, 'aria-hidden': 'true' });
      const text = (x, y, value, more = {}) => shape('text', { x, y, 'font-size': small, 'dominant-baseline': 'central', ...more }, svg, value);

      let X;
      let marks;
      if (type === 'scatter') {
        const all = shown.flatMap((s) => s.points.map((p) => p[0]));
        const xTicks = ticksFor(Math.min(...all), Math.max(...all), Math.max(3, Math.floor(width / 120)));
        X = (v) => pad.left + ((v - xTicks[0]) / (xTicks.at(-1) - xTicks[0])) * innerW;
        for (const t of xTicks) text(X(t), height - pad.bottom + 6 + small * 0.85, plain(t, true), { 'text-anchor': t === xTicks[0] ? 'start' : t === xTicks.at(-1) ? 'end' : 'middle' });
        if (data.xLabel) text(pad.left + innerW, height - small / 2 - 2, data.xLabel, { 'text-anchor': 'end' });
      } else {
        const band = (sideways ? innerH : innerW) / count;
        const inset = type === 'bar' ? 0 : 6;
        const [first, last] = [data.at[0], data.at.at(-1)];
        X = type === 'bar' ? (k) => (sideways ? pad.top : pad.left) + band * (k + 0.5) : (k) => (first === last ? pad.left + innerW / 2 : pad.left + inset + ((data.at[k] - first) / (last - first)) * (innerW - 2 * inset));
        marks = { band };
      }

      const wash = type === 'bar' && shape('rect', { class: 'wash', rx: 4, visibility: 'hidden' }, svg);
      ticks.forEach((t, k) => {
        const zero = t === 0 && min < 0 ? ' zero' : '';
        if (sideways) {
          shape('path', { class: `grid${zero}`, d: `M${V(t)} ${pad.top}V${height - pad.bottom}` }, svg);
          text(V(t), height - pad.bottom + 6 + small * 0.85, tickText[k], { 'text-anchor': 'middle' });
        } else {
          shape('path', { class: `grid${zero}`, d: `M${pad.left} ${Y(t)}H${width - pad.right}` }, svg);
          text(pad.left - 8, Y(t), tickText[k], { 'text-anchor': 'end' });
        }
      });
      const yName = data.yLabel ?? '';
      if (yName && !sideways) text(0, small / 2 + 2, yName);

      if (type !== 'scatter') {
        if (sideways) data.short.forEach((name, k) => {
          let fitted = name;
          while (fitted.length > 2 && textWidth(fitted, host) > pad.left - 12) fitted = `${fitted.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
          text(0, X(k), fitted, { class: 'name' });
        });
        else {
          const half = data.short.map((name) => textWidth(name, host) / 2);
          const place = (k) => Math.min(Math.max(X(k), half[k]), width - half[k]);
          const fits = (every) => data.short.every((_, k) => k % every || k < every || place(k) - half[k] >= place(k - every) + half[k - every] + 12);
          let every = 1;
          while (!fits(every)) every++;
          data.short.forEach((name, k) => k % every || text(place(k), height - pad.bottom + 6 + small * 0.85, name, { 'text-anchor': 'middle' }));
        }
      }

      const slot = type === 'bar' ? (stacked || bars.length < 2 ? marks.band * 0.62 : (marks.band * 0.78) / bars.length) : 0;
      const gap = stacked || bars.length < 2 ? 0 : Math.min(2, slot / 4);
      const thick = Math.min(24, slot - gap);
      const amounts = [];
      bars.forEach((s, order) => s.values.forEach((value, k) => {
        if (!present(value)) return;
        const [from, to] = base.get(s)?.[k] ?? [0, value];
        const across = X(k) + (stacked || bars.length < 2 ? -thick / 2 : (order - bars.length / 2) * (thick + gap) + gap / 2);
        const outer = !stacked || !bars.slice(order + 1).some((o) => present(o.values[k]) && o.values[k] !== 0 && o.values[k] < 0 === value < 0);
        const [a, b] = sideways ? [V(from), V(to)] : [Y(from), Y(to)];
        const sign = Math.sign(b - a) || 1;
        const length = Math.max(0, Math.abs(b - a) - (outer ? 0 : 2));
        const r = outer ? Math.min(4, length, thick / 2) : 0;
        const e = a + sign * length;
        const d = sideways
          ? `M${a} ${across}H${e - sign * r}Q${e} ${across} ${e} ${across + r}V${across + thick - r}Q${e} ${across + thick} ${e - sign * r} ${across + thick}H${a}Z`
          : `M${across} ${a}V${e - sign * r}Q${across} ${e} ${across + r} ${e}H${across + thick - r}Q${across + thick} ${e} ${across + thick} ${e - sign * r}V${a}Z`;
        shape('path', { class: 'mark', 'data-tone': s.tone, 'data-index': k, d }, svg);
        if (sideways && bars.length === 1) amounts.push([value < 0 ? V(0) + 6 : b + 6, X(k), number(value)]);
      }));

      for (const s of paths) {
        const runs = [];
        s.values.forEach((v, k) => {
          if (!present(v)) return;
          if (!present(s.values[k - 1])) runs.push([]);
          runs.at(-1).push([X(k), Y(base.get(s)?.[k][1] ?? v), Y(base.get(s)?.[k][0] ?? 0)]);
        });
        for (const run of runs) {
          const line = run.map(([x, y], k) => `${k ? 'L' : 'M'}${x} ${y}`).join('');
          if (type === 'area') shape('path', { class: stacked ? 'area stacked' : 'area', 'data-tone': s.tone, d: `${line}${[...run].reverse().map(([x, , y]) => `L${x} ${y}`).join('')}Z` }, svg);
          if (!(type === 'area' && stacked)) shape('path', { class: s.dashed ? 'line dotted' : 'line', 'data-tone': s.tone, d: line }, svg);
          if (run.length === 1) shape('circle', { class: 'dot', 'data-tone': s.tone, cx: run[0][0], cy: run[0][1], r: 4 }, svg);
        }
      }
      if (type === 'scatter') for (const s of shown) for (const [x, y] of s.points) shape('circle', { class: 'dot', 'data-tone': s.tone, cx: X(x), cy: Y(y), r: 5 }, svg);
      for (const { s, k, text: name } of named) {
        shape('circle', { class: 'dot', 'data-tone': s.tone, cx: X(k), cy: Y(s.values[k]), r: 4 }, svg);
        text(X(k) + 10, Y(s.values[k]), name, { class: 'value' });
      }
      for (const r of references) {
        const name = `${r.label} ${number(r.value)}`;
        shape('path', { class: 'reference', d: sideways ? `M${V(r.value)} ${pad.top}V${height - pad.bottom}` : `M${pad.left} ${Y(r.value)}H${width - pad.right}` }, svg);
        if (sideways) text(V(r.value) + (V(r.value) > width / 2 ? -6 : 6), small * 0.7, name, { class: 'reference-name', 'text-anchor': V(r.value) > width / 2 ? 'end' : 'start' });
        else text(pad.left + 4, Y(r.value) + (Y(r.value) < pad.top + small ? 1 : -1) * small * 0.8, name, { class: 'reference-name' });
      }

      for (const [x, y, amount] of amounts) text(x, y, amount, { class: 'value' });

      const cursor = shape('g', { visibility: 'hidden' }, svg);
      const hair = type !== 'bar' && type !== 'scatter' && shape('path', { class: 'hair' }, cursor);
      geometry = { X, Y, width, height, pad, sideways, wash, cursor, hair, base, paths, band: marks?.band, innerW };
      plot.replaceChildren(svg, tip);
      if (active !== null) point(Math.min(active, last()));
    }

    const spots = () => data.shown.flatMap((s) => s.points.map((p) => ({ s, p })));
    const last = () => (data.type === 'scatter' ? spots().length : data.x.length) - 1;
    function point(index, announce) {
      active = index;
      const g = geometry;
      const off = index === null;
      tip.hidden = off;
      g.cursor.setAttribute('visibility', off ? 'hidden' : 'visible');
      if (g.wash) g.wash.setAttribute('visibility', off ? 'hidden' : 'visible');
      if (off) return;
      g.cursor.querySelectorAll('circle').forEach((c) => c.remove());
      let x;
      let y = g.pad.top;
      let title;
      let rows;
      if (data.type === 'scatter') {
        const { s, p } = spots()[index];
        [x, y] = [g.X(p[0]), g.Y(p[1])];
        shape('circle', { class: 'dot ring', 'data-tone': s.tone, cx: x, cy: y, r: 7 }, g.cursor);
        title = p[2] ?? s.name;
        rows = [[s, number(p[1]), data.yLabel ?? 'y'], [null, across(p[0]), data.xLabel ?? 'x']];
      } else {
        title = data.full[index];
        rows = data.shown.map((s) => [s, present(s.values[index]) ? number(s.values[index]) : words.none, data.series.length > 1 ? s.name : '']);
        const pile = data.stacked ? data.shown.filter((s) => s.as !== 'line').map((s) => s.values[index]).filter(present) : [];
        if (pile.length > 1) rows.push([null, number(pile.reduce((sum, value) => sum + value, 0)), words.total]);
        for (const r of data.references) rows.push([null, number(r.value), r.label]);
        if (g.sideways) {
          for (const [k, v] of Object.entries({ x: 0, y: g.X(index) - g.band / 2 + 1, width: g.width, height: g.band - 2 })) g.wash.setAttribute(k, v);
          [x, y] = [g.pad.left + g.innerW * 0.45, g.X(index) + g.band / 2];
        } else {
          x = g.X(index);
          if (g.wash) for (const [k, v] of Object.entries({ x: x - g.band / 2 + 1, y: g.pad.top, width: g.band - 2, height: g.height - g.pad.top - g.pad.bottom })) g.wash.setAttribute(k, v);
          if (g.hair) g.hair.setAttribute('d', `M${x} ${g.pad.top}V${g.height - g.pad.bottom}`);
          for (const s of g.paths) if (present(s.values[index])) shape('circle', { class: 'dot', 'data-tone': s.tone, cx: x, cy: g.Y(g.base.get(s)?.[index][1] ?? s.values[index]), r: 4.5 }, g.cursor);
        }
      }
      tip.replaceChildren(el('strong', { text: title }), ...rows.map(([s, value, name]) => el('span', {}, s ? el('i', { class: 'key line', 'data-tone': s.tone }) : el('i'), el('b', { text: value }), name && el('small', { text: name }))));
      const [w, h] = [tip.offsetWidth, tip.offsetHeight];
      const right = x + 14 + w <= g.width;
      tip.style.left = `${Math.max(0, Math.min(right ? x + 14 : x - w - 14, g.width - w))}px`;
      tip.style.top = `${Math.max(0, g.sideways ? (y + h > g.height ? y - g.band - h : y) : Math.min(y, g.height - h))}px`;
      if (announce) live.textContent = `${title}: ${rows.map(([, value, name]) => `${name} ${value}`.trim()).join(', ')}`;
    }
    const nearest = (event) => {
      const box = plot.getBoundingClientRect();
      const [x, y] = [event.clientX - box.left, event.clientY - box.top];
      const distances = data.type === 'scatter'
        ? spots().map(({ p }) => Math.hypot(geometry.X(p[0]) - x, geometry.Y(p[1]) - y))
        : data.x.map((_, k) => Math.abs(geometry.X(k) - (geometry.sideways ? y : x)));
      return distances.indexOf(Math.min(...distances));
    };
    plot.addEventListener('pointermove', (event) => point(nearest(event)));
    plot.addEventListener('pointerdown', (event) => point(nearest(event)));
    plot.addEventListener('pointerleave', (event) => event.pointerType === 'mouse' && point(null));
    plot.addEventListener('blur', () => point(null));
    plot.addEventListener('keydown', (event) => {
      const now = active ?? -1;
      const step = { ArrowRight: now + 1, ArrowDown: now + 1, ArrowLeft: active === null ? last() : now - 1, ArrowUp: active === null ? last() : now - 1, Home: 0, End: last() }[event.key];
      if (event.key === 'Escape') point(null);
      if (step === undefined) return;
      event.preventDefault();
      point(Math.max(0, Math.min(last(), step)), true);
    });
    toggle.addEventListener('click', () => {
      asTable = !asTable;
      toggle.setAttribute('aria-pressed', String(asTable));
      toggle.setAttribute('aria-label', asTable ? words.chart : words.table);
      plot.hidden = asTable;
      table.hidden = !asTable;
      reachable(table);
    });
    if (picker) [...picker.children].forEach((button, k) => button.addEventListener('click', () => {
      view = k;
      active = null;
      tip.hidden = true;
      [...picker.children].forEach((other, o) => other.setAttribute('aria-pressed', String(o === k)));
      load();
      if (!data.shown.length) {
        hidden.clear();
        load();
      }
      drawLegend();
      drawTable();
      draw(host.clientWidth);
    }));
    load();
    drawLegend();
    drawTable();
    onResize(host, draw);
  }

  // -------------------------------------------------------------- components

  function tabs(list) {
    const all = [...list.querySelectorAll('[role=tab]')];
    const select = (tab) => {
      for (const other of all) {
        other.setAttribute('aria-selected', String(other === tab));
        other.tabIndex = other === tab ? 0 : -1;
        document.getElementById(other.getAttribute('aria-controls')).hidden = other !== tab;
      }
    };
    for (const tab of all) document.getElementById(tab.getAttribute('aria-controls')).setAttribute('aria-labelledby', tab.id);
    list.addEventListener('click', (event) => {
      const tab = event.target.closest('[role=tab]');
      if (tab) select(tab);
    });
    list.addEventListener('keydown', (event) => {
      const now = all.indexOf(document.activeElement);
      const next = { ArrowRight: (now + 1) % all.length, ArrowLeft: (now + all.length - 1) % all.length, Home: 0, End: all.length - 1 }[event.key];
      if (now < 0 || next === undefined) return;
      event.preventDefault();
      select(all[next]);
      all[next].focus();
    });
    select(all.find((tab) => tab.getAttribute('aria-selected') === 'true') ?? all[0]);
  }
  function spark(host) {
    const values = host.dataset.spark.split(',').map(Number);
    const [low, high] = [Math.min(...values), Math.max(...values)];
    const place = (v, k) => [2 + (k / (values.length - 1)) * 92, 22 - ((v - low) / (high - low || 1)) * 18];
    const svg = shape('svg', { viewBox: '0 0 100 26', class: 'spark', 'aria-hidden': 'true' });
    shape('path', { class: 'line', d: values.map((v, k) => `${k ? 'L' : 'M'}${place(v, k).join(' ')}`).join('') }, svg);
    const [cx, cy] = place(values.at(-1), values.length - 1);
    shape('circle', { class: 'dot', cx, cy, r: 3.5 }, svg);
    host.replaceChildren(svg);
  }

  // One faulty part must not take the rest of the visual with it.
  const each = (selector, build) => document.querySelectorAll(selector).forEach((host) => {
    try {
      build(host);
    } catch (error) {
      console.error(error);
      host.replaceChildren(el('p', { class: 'note', text: words.failed }));
    }
  });
  for (const host of document.querySelectorAll('i[data-icon]')) host.replaceWith(icon(host.dataset.icon));
  each('[data-spark]', spark);
  each('.scrolls', (box) => new ResizeObserver(() => reachable(box)).observe(box));
  each('[data-diagram]', diagram);
  each('[data-chart]', chart);
  document.querySelectorAll('[role=tablist]').forEach(tabs);
})();
