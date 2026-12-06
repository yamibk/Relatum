(function () {
  'use strict';

  const SVG = 'http://www.w3.org/2000/svg';
  const WIDTH = 560;
  const HEIGHT = 344;
  const COLORS = ['#5a9eab', '#d0ad4e', '#b66c82', '#6f8a61', '#8e6bc2'];
  const BLOCK_FILL = '#d9b7ad';
  const SWATCHES = ['#e7dcc3', '#cfe3f7', BLOCK_FILL];
  let sceneId = 0;
  const clamp = value => Math.max(0, Math.min(1, value));
  const progress = (time, start, end) => clamp((time - start) / (end - start));
  const ease = value => 1 - (1 - value) ** 3;
  const slide = (time, start, end) => ease(progress(time, start, end));
  const dragProgress = (time, start, end) => {
    const value = progress(time, start, end);
    return value * value * (3 - 2 * value);
  };
  const mix = (from, to, amount) => from + (to - from) * amount;
  const between = (a, b, amount) => [mix(a[0], b[0], amount), mix(a[1], b[1], amount)];
  const shown = (time, on, off) => time >= on && time < off;
  const box = (x, y, w, h) => ({ x, y, w, h });
  const shift = (rect, [dx, dy]) => box(rect.x + dx, rect.y + dy, rect.w, rect.h);
  const center = rect => [rect.x + rect.w / 2, rect.y + rect.h / 2];

  function set(node, attrs) {
    for (const [name, value] of Object.entries(attrs)) {
      if (node.getAttribute(name) !== String(value)) node.setAttribute(name, value);
    }
  }

  function svg(parent, tag, attrs, label) {
    const node = document.createElementNS(SVG, tag);
    if (attrs) set(node, attrs);
    if (label) node.textContent = label;
    parent.appendChild(node);
    return node;
  }

  function group(parent, part) {
    return svg(parent, 'g', part ? { 'data-scene-part': part } : {});
  }

  function rect(parent, { x, y, w, h }, className, radius = 8) {
    return svg(parent, 'rect', { x, y, width: w, height: h, rx: radius, class: className });
  }

  function text(parent, x, y, label, className = 'ob-label') {
    return svg(parent, 'text', { x, y, class: className, 'dominant-baseline': 'central' }, label);
  }

  function path(parent, className, d = '') {
    return svg(parent, 'path', { class: className, d });
  }

  function move(node, [x, y]) {
    set(node, { transform: `translate(${x} ${y})` });
  }

  function opacity(node, value) {
    set(node, { opacity: Number(value) });
  }

  function geometry(rectNode, value) {
    set(rectNode, { x: value.x, y: value.y, width: value.w, height: value.h });
  }

  function dragBox(a, b) {
    return box(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  }

  function outline(parent, bounds, part, className = 'ob-frame') {
    const node = rect(parent, bounds, className, 4);
    set(node, { 'data-scene-part': part });
    return node;
  }

  function card(parent, part, label, initial, className = 'ob-card') {
    const node = group(parent, part);
    const surface = rect(node, initial, className);
    const title = text(node, 0, 0, label, 'ob-label ob-centered');
    const place = (bounds, radius = 8) => {
      move(node, [bounds.x, bounds.y]);
      set(surface, { x: 0, y: 0, width: bounds.w, height: bounds.h, rx: radius });
      set(title, { x: bounds.w / 2, y: bounds.h / 2 });
    };
    place(initial);
    return { node, surface, title, place };
  }

  function lines(parent, x, y, widths, gap = 13) {
    widths.forEach((width, index) => rect(parent, box(x, y + index * gap, width, 3), 'ob-text-line', 1.5));
  }

  function chip(parent, label, bounds, className = 'ob-chip') {
    const node = group(parent);
    rect(node, bounds, className, className === 'ob-key' ? 7 : bounds.h / 2);
    text(node, ...center(bounds), label, 'ob-small ob-centered');
    return node;
  }

  function toolbar(parent, mode) {
    const tabs = [parent.labels.canvas, parent.labels.mindmap, parent.labels.shapes];
    const bar = group(parent.world);
    rect(bar, box(20, 17, 216, 36), 'ob-ui', 10);
    tabs.forEach((label, index) => chip(bar, label, box(24 + index * 70, 21, 68, 28),
      index === mode ? 'ob-tab-active' : 'ob-tab'));
  }

  function pointer(parent) {
    const node = group(parent, 'pointer');
    path(node, 'ob-pointer', 'M0 0 L0 22 L6 17 L10 25 L14 23 L10 15 L18 14 Z');
    return node;
  }

  function clickRing(parent) {
    return svg(parent, 'circle', { class: 'ob-click', r: 0, opacity: 0 });
  }

  function flash(ring, point, time, start) {
    const age = progress(time, start, start + 155);
    set(ring, { cx: point[0], cy: point[1], r: mix(4, 16, age) });
    opacity(ring, shown(time, start, start + 155) ? (1 - age) * 0.82 : 0);
  }

  function anchor(rect, dx, dy) {
    const [x, y] = center(rect);
    const scale = 1 / (Math.max(Math.abs(dx) / (rect.w / 2), Math.abs(dy) / (rect.h / 2)) || 1);
    return [x + dx * scale, y + dy * scale];
  }

  function connection(from, to, amount = 0) {
    const [sx, sy] = center(from);
    const [tx, ty] = center(to);
    const dx = tx - sx;
    const dy = (ty - sy) * (1 - amount);
    const a = anchor(from, dx, dy);
    const b = anchor(to, -dx, -dy);
    const bend = mix(a[0], b[0], 0.46);
    return `M${a.join(' ')} C${mix(a[0], bend, amount)} ${a[1]} ${mix(b[0], bend, amount)} ${b[1]} ${b.join(' ')}`;
  }

  function preview(from, point) {
    const [x, y] = center(from);
    const [ex, ey] = point;
    const a = anchor(from, ex - x, ey - y);
    const bend = (ex - a[0]) * 0.46;
    return `M${a.join(' ')} C${a[0] + bend} ${a[1]} ${ex - bend} ${ey} ${ex} ${ey}`;
  }

  function connectDrag(time, from, to, edge, target, key, start, release) {
    const source = center(from);
    const destination = center(to);
    const drag = shown(time, start, release);
    const point = between(source, destination, dragProgress(time, start, release));
    const inside = drag && point[0] >= to.x && point[0] <= to.x + to.w
      && point[1] >= to.y && point[1] <= to.y + to.h;
    set(target.surface, { 'data-selected': inside });
    set(edge, {
      d: drag ? preview(from, point) : connection(from, to, 1),
      'data-preview': drag,
    });
    opacity(edge, time >= start + 28);
    opacity(key, shown(time, start - 140, release + 100));
    return point;
  }

  const scenes = {
    create({ world, labels }) {
      const point = [282, 148];
      const outside = [433, 239];
      const created = card(world, 'created-card', '', box(185, 103, 194, 101));
      created.title.remove();
      const title = text(created.node, 16, 32, '', 'ob-label');
      const words = svg(title, 'tspan');
      const caret = svg(title, 'tspan', { dx: 1, class: 'ob-caret' }, '▏');
      const glyphs = Array.from(labels.idea);
      const body = group(created.node);
      lines(body, 16, 61, [118, 88]);
      const click = clickRing(world);
      const cursor = pointer(world);
      return { duration: 1720, paint(time) {
        const typing = Math.floor(progress(time, 580, 1110) * glyphs.length);
        const typed = glyphs.slice(0, typing).join('');
        if (words.textContent !== typed) words.textContent = typed;
        opacity(caret, shown(time, 464, 1420));
        opacity(body, slide(time, 1420, 1525));
        const reveal = slide(time, 464, 575);
        opacity(created.node, reveal);
        move(created.node, [185, 103 + 4 * (1 - reveal)]);
        set(created.surface, { 'data-selected': shown(time, 464, 1420) });
        move(cursor, time < 1150 ? between([146, 228], point, slide(time, 0, 250))
          : between(point, outside, slide(time, 1150, 1400)));
        opacity(cursor, 1 - progress(time, 1510, 1660));
        flash(click, time >= 1420 ? outside : point, time, time >= 1420 ? 1420 : time >= 464 ? 464 : 292);
      } };
    },

    connect({ world, labels }) {
      const from = box(82, 153, 137, 53);
      const to = box(346, 89, 130, 53);
      const edge = path(world, 'ob-edge');
      set(edge, { 'data-scene-part': 'connection' });
      card(world, 'source', labels.core, from);
      const target = card(world, 'target', labels.clue, to);
      const alt = chip(world, 'Alt', box(26, 264, 54, 28), 'ob-key');
      const cursor = pointer(world);
      return { duration: 1690, paint(time) {
        const point = connectDrag(time, from, to, edge, target, alt, 430, 1120);
        move(cursor, time < 430 ? between([50, 243], point, slide(time, 38, 302)) : point);
        opacity(cursor, 1 - progress(time, 1200, 1460));
      } };
    },

    navigate({ world, stage, labels }) {
      const main = box(162, 137, 116, 50);
      const upper = box(351, 91, 108, 46);
      const lower = box(361, 210, 118, 46);
      path(world, 'ob-edge', connection(main, upper, 1));
      path(world, 'ob-edge', connection(main, lower, 1));
      card(world, 'main', labels.core, main);
      card(world, 'upper', labels.define, upper);
      card(world, 'lower', labels.summary, lower);
      const space = chip(stage, labels.space, box(24, 249, 65, 28), 'ob-key');
      const zoom = chip(stage, '100%', box(24, 285, 65, 28)).querySelector('text');
      const cursor = pointer(stage);
      const wheel = group(stage);
      rect(wheel, box(-7, -25, 14, 20), 'ob-key', 6);
      lines(wheel, -1, -20, [2]);
      const start = [313, 181];
      const focus = [241, 211];
      return { duration: 1760, paint(time) {
        const offset = between([0, 0], [-72, 30], dragProgress(time, 330, 850));
        const scale = mix(1, 1.24, slide(time, 1040, 1460));
        set(world, { transform: `translate(${focus.join(' ')}) scale(${scale}) translate(${offset[0] - focus[0]} ${offset[1] - focus[1]})` });
        move(cursor, [start[0] + offset[0], start[1] + offset[1]]);
        move(wheel, focus);
        opacity(cursor, 1 - progress(time, 1510, 1700));
        opacity(space, shown(time, 167, 873));
        opacity(wheel, shown(time, 1000, 1500));
        const reading = Math.round(scale * 100) + '%';
        if (reading !== zoom.textContent) zoom.textContent = reading;
      } };
    },

    'canvas-mode'(scene) {
      const { world, labels } = scene;
      toolbar(scene, 0);
      const a = box(69, 147, 129, 53);
      const b = box(285, 83, 123, 50);
      const edge = path(world, 'ob-edge');
      card(world, 'course', labels.idea, a);
      const dragged = card(world, 'dragged', labels.reference, b);
      card(world, 'extra', labels.insight, box(348, 221, 111, 47));
      const menu = group(world, 'node-menu');
      rect(menu, box(364, 157, 146, 80), 'ob-ui', 10);
      text(menu, 375, 173, labels.color, 'ob-small');
      SWATCHES.forEach((color, index) => rect(menu, box(375 + index * 23, 185, 17, 15), 'ob-swatch', 4)
        .style.setProperty('--ob-object-fill', color));
      text(menu, 375, 219, labels.duplicate, 'ob-small ob-soft');
      const right = chip(world, labels.rightClick, box(24, 272, 100, 25), 'ob-key');
      const click = clickRing(world);
      const cursor = pointer(world);
      const origin = center(b);
      const moved = [origin[0] + 21, origin[1] + 29];
      const swatch = [406, 193];
      return { duration: 1990, paint(time) {
        const bounds = shift(b, between([0, 0], [21, 29], dragProgress(time, 330, 805)));
        dragged.place(bounds);
        set(edge, { d: connection(a, bounds, 0.8) });
        set(dragged.surface, { 'data-colored': time >= 1530, 'data-selected': shown(time, 330, 960) });
        const menuOpen = slide(time, 1030, 1150);
        opacity(menu, menuOpen * (1 - progress(time, 1530, 1625)));
        move(menu, [0, 4 * (1 - menuOpen)]);
        opacity(right, shown(time, 970, 1360));
        move(cursor, time < 330 ? between([269, 149], origin, slide(time, 0, 250))
          : time < 1110 ? center(bounds) : between(moved, swatch, slide(time, 1110, 1470)));
        opacity(cursor, 1 - progress(time, 1580, 1830));
        flash(click, time < 1530 ? moved : swatch, time, time < 1530 ? 1030 : 1530);
      } };
    },

    'mindmap-mode'(scene) {
      const { world, labels } = scene;
      toolbar(scene, 1);
      const from = [
        box(216, 145, 104, 46), box(79, 83, 91, 39), box(47, 227, 105, 40),
        box(390, 81, 97, 43), box(426, 158, 93, 40), box(349, 236, 98, 41),
      ];
      const to = [
        box(205, 142, 126, 52), box(50, 106, 101, 43), box(50, 191, 101, 43),
        box(389, 76, 108, 43), box(389, 146, 108, 43), box(389, 216, 108, 43),
      ];
      const names = [labels.topic, labels.define, labels.summary, labels.example, labels.clue, labels.reference];
      const edges = COLORS.map((color, index) => {
        const edge = path(world, 'ob-edge ob-branch');
        set(edge, { 'data-scene-part': 'branch-' + (index + 1) });
        edge.style.setProperty('--ob-branch-color', color);
        return edge;
      });
      const cards = from.map((bounds, index) => {
        const node = card(world, 'mindmap-node-' + index, names[index], bounds);
        node.surface.style.setProperty('--ob-branch-color', index ? COLORS[index - 1] : '#305b62');
        return node;
      });
      const preset = group(world, 'preset');
      rect(preset, box(358, 16, 182, 38), 'ob-ui', 10);
      text(preset, 369, 35, labels.preset, 'ob-small');
      const apply = rect(preset, box(507, 23, 24, 24), 'ob-key', 7);
      text(preset, 519, 35, '✓', 'ob-small ob-centered');
      const click = clickRing(world);
      const cursor = pointer(world);
      const applyPoint = [519, 35];
      const presetTime = 1090;
      return { duration: 1910, paint(time) {
        const amount = slide(time, presetTime, presetTime + 460);
        const bounds = from.map((start, index) => {
          const end = to[index];
          return box(mix(start.x, end.x, amount), mix(start.y, end.y, amount),
            mix(start.w, end.w, amount), mix(start.h, end.h, amount));
        });
        cards.forEach((node, index) => {
          node.place(bounds[index], mix(9, index ? 6 : 8, amount));
          set(node.surface, {
            'data-preset': time >= presetTime,
            'data-selected': index === 0 && time >= 310,
          });
        });
        edges.forEach((edge, index) => set(edge, {
          d: connection(bounds[0], bounds[index + 1], amount),
          'data-preset': time >= presetTime,
        }));
        set(apply, { 'data-selected': time >= presetTime });
        const rootPoint = center(bounds[0]);
        move(cursor, time < 435 ? between([182, 242], rootPoint, slide(time, 0, 285))
          : between(rootPoint, applyPoint, slide(time, 435, 1030)));
        opacity(cursor, 1 - progress(time, 1160, 1370));
        flash(click, time < presetTime ? rootPoint : applyPoint, time, time < presetTime ? 310 : presetTime);
      } };
    },

    'decor-mode'(scene) {
      const { world, labels } = scene;
      toolbar(scene, 2);
      const start = [47, 77];
      const end = [468, 261];
      const region = dragBox(start, end);
      const section = group(world, 'section');
      rect(section, region, 'ob-group-box', 9);
      text(section, 64, 93, labels.weekly, 'ob-small ob-soft');
      const block = rect(world, box(61, 112, 390, 135), 'ob-color-block', 5);
      const a = box(76, 130, 113, 49);
      const b = box(244, 150, 115, 49);
      path(world, 'ob-edge', connection(a, b, 1));
      card(world, 'course', labels.idea, a);
      card(world, 'reference', labels.reference, b);
      const note = card(world, 'sticky', labels.emphasis, box(367, 117, 70, 60), 'ob-sticky');
      const aside = group(world, 'side-note');
      text(aside, 366, 211, labels.note, 'ob-small');
      lines(aside, 366, 224, [65, 44], 8);
      const frame = outline(world, region, 'frame');
      const cursor = pointer(world);
      return { duration: 2440, paint(time) {
        const point = between(start, end, dragProgress(time, 280, 840));
        geometry(frame, dragBox(start, point));
        opacity(frame, shown(time, 290, 860));
        opacity(section, progress(time, 860, 980));
        opacity(block, progress(time, 1110, 1250) * 0.38);
        opacity(note.node, progress(time, 1550, 1690));
        opacity(aside, progress(time, 1910, 2040));
        move(cursor, time < 280 ? start : time < 1030 ? point : time < 1250
          ? between(end, [434, 232], slide(time, 1030, 1110))
          : time < 1680 ? between([434, 232], [400, 145], slide(time, 1250, 1540))
          : between([400, 145], [375, 214], slide(time, 1680, 1910)));
        opacity(cursor, 1 - progress(time, 2050, 2240));
      } };
    },

    'panel-control'(scene) {
      const { world, labels } = scene;
      toolbar(scene, 1);
      const main = box(106, 136, 111, 45);
      const related = box(260, 203, 103, 43);
      path(world, 'ob-edge', connection(main, related, 1));
      card(world, 'main', labels.topic, main);
      card(world, 'related', labels.reference, related);
      const tab = chip(world, 'Tab', box(22, 282, 56, 29), 'ob-key');
      const panel = group(world, 'panel');
      const backdrop = rect(panel, box(375, 52, 164, 215), 'ob-ui', 12);
      const content = group(panel);
      text(content, 388, 72, labels.panel, 'ob-small');
      text(content, 388, 105, labels.presets, 'ob-small ob-soft');
      for (let index = 0; index < 4; index++) {
        const x = 388 + (index % 2) * 69;
        const y = 119 + Math.floor(index / 2) * 37;
        rect(content, box(x, y, 64, 31), 'ob-chip', 5);
        path(content, 'ob-icon', `M${x + 11} ${y + 20} q16 0 21 -7 t21 -1`);
      }
      text(content, 388, 206, labels.layout, 'ob-small ob-soft');
      lines(content, 388, 225, [133, 107]);
      const lamp = group(panel);
      rect(lamp, box(502, 59, 27, 25), 'ob-chip', 6);
      path(lamp, 'ob-icon', 'M509 65 h13 l-4 6 v7 h-5 v-7 Z M509 68 h13');
      const cursor = pointer(world);
      const click = clickRing(world);
      const point = [516, 71];
      return { duration: 2410, paint(time) {
        const collapsed = slide(time, 365, 585) * (1 - slide(time, 900, 1150));
        const dimmed = progress(time, 1780, 2000);
        move(panel, [collapsed * 191, 0]);
        opacity(tab, shown(time, 245, 515) || shown(time, 785, 1060));
        opacity(backdrop, mix(1, 0.19, dimmed));
        opacity(content, mix(1, 0.22, dimmed));
        move(cursor, between([313, 108], point, slide(time, 1320, 1720)));
        opacity(cursor, progress(time, 1320, 1430) * (1 - progress(time, 1850, 2110)));
        flash(click, point, time, 1780);
      } };
    },

    'color-block'({ world, labels }) {
      const start = [131, 101];
      const end = [428, 236];
      const block = rect(world, dragBox(start, end), 'ob-color-block', 2);
      set(block, { 'data-scene-part': 'color-block' });
      const frame = outline(world, dragBox(start, start), 'frame');
      const key = chip(world, labels.rightDrag, box(21, 21, 118, 29), 'ob-key');
      const cursor = pointer(world);
      const click = clickRing(world);
      return { duration: 1610, paint(time) {
        const point = between(start, end, dragProgress(time, 360, 1100));
        geometry(frame, dragBox(start, point));
        opacity(frame, shown(time, 370, 1100));
        opacity(block, time >= 1100);
        opacity(key, shown(time, 250, 1170));
        move(cursor, time < 360 ? between([73, 172], start, slide(time, 0, 290)) : point);
        opacity(cursor, 1 - progress(time, 1150, 1430));
        flash(click, start, time, 360);
      } };
    },

    reader({ world, labels }) {
      const bounds = box(189, 104, 180, 111);
      const node = card(world, 'reader-card', labels.idea, bounds);
      set(node.title, { x: 14, y: 23, class: 'ob-label' });
      text(node.node, 14, 49, labels.excerpt, 'ob-small ob-soft');
      lines(node.node, 14, 70, [97, 67]);
      const shade = rect(world, box(0, 0, WIDTH, HEIGHT), 'ob-reader-shade', 0);
      const modal = group(world, 'reader');
      rect(modal, box(94, 47, 372, 241), 'ob-ui', 14);
      text(modal, 116, 70, labels.reader, 'ob-small ob-soft');
      text(modal, 444, 70, '×', 'ob-label ob-centered');
      lines(modal, 116, 89, [328]);
      text(modal, 116, 119, labels.idea, 'ob-reader-title');
      text(modal, 116, 149, labels.excerpt, 'ob-label');
      lines(modal, 116, 174, [282, 262, 186], 15);
      chip(modal, 'Esc', box(116, 237, 45, 25), 'ob-key');
      const key = chip(world, 'F', box(24, 267, 42, 27), 'ob-key');
      const cursor = pointer(world);
      const click = clickRing(world);
      const point = [241, 128];
      return { duration: 1630, paint(time) {
        const open = progress(time, 720, 870);
        set(node.surface, { 'data-selected': time >= 320 });
        opacity(shade, open * 0.2);
        opacity(modal, time >= 720);
        move(modal, [0, (1 - ease(open)) * 8]);
        opacity(key, shown(time, 670, 1030));
        move(cursor, between([136, 228], point, slide(time, 0, 300)));
        opacity(cursor, 1 - progress(time, 450, 650));
        flash(click, point, time, 320);
      } };
    },

    group({ world, labels }) {
      const start = [64, 83];
      const end = [373, 234];
      const bounds = box(70, 87, 296, 141);
      const region = group(world, 'group');
      rect(region, bounds, 'ob-group-box', 8);
      rect(region, box(80, 77, 116, 21), 'ob-ui', 5);
      text(region, 89, 88, labels.materials, 'ob-small');
      const items = [box(92, 110, 105, 39), box(226, 110, 110, 39),
        box(103, 167, 104, 39), box(241, 167, 101, 39)];
      const cards = [labels.idea, labels.reference, labels.insight, labels.summary]
        .map((label, index) => card(world, 'member-' + index, label, items[index]));
      const frame = outline(world, bounds, 'frame');
      const action = chip(world, labels.group, box(380, 239, 100, 29), 'ob-tab-active');
      const click = clickRing(world);
      const cursor = pointer(world);
      const button = [424, 254];
      const title = [129, 88];
      return { duration: 2550, paint(time) {
        const point = between(start, end, dragProgress(time, 290, 840));
        const offset = between([0, 0], [52, -17], dragProgress(time, 1880, 2280));
        geometry(frame, dragBox(start, point));
        opacity(frame, shown(time, 300, 1390));
        opacity(action, shown(time, 855, 1390));
        opacity(region, progress(time, 1390, 1510));
        move(region, offset);
        cards.forEach((node, index) => {
          node.place(shift(items[index], offset));
          const [x, y] = center(items[index]);
          set(node.surface, { 'data-selected': shown(time, 300, 1390) && x <= point[0] && y <= point[1] });
        });
        let cursorPoint = point;
        if (time >= 900 && time < 1430) cursorPoint = between(end, button, slide(time, 900, 1330));
        else if (time >= 1430) {
          const [x, y] = between(button, title, slide(time, 1450, 1810));
          cursorPoint = [x + offset[0], y + offset[1]];
        }
        move(cursor, cursorPoint);
        opacity(cursor, 1 - progress(time, 2280, 2480));
        flash(click, button, time, 1390);
      } };
    },

    begin({ world, labels }) {
      const a = box(86, 136, 137, 53);
      const b = box(341, 136, 137, 53);
      const edge = path(world, 'ob-edge');
      const first = card(world, 'first', labels.core, a);
      const second = card(world, 'second', labels.clue, b);
      const key = chip(world, 'Alt', box(24, 267, 51, 28), 'ob-key');
      const click = clickRing(world);
      const cursor = pointer(world);
      const end = center(b);
      const start = center(a);
      return { duration: 2200, paint(time) {
        const point = connectDrag(time, a, b, edge, second, key, 1190, 1800);
        opacity(first.node, time >= 270);
        opacity(second.node, time >= 735);
        const beforeDrag = time < 370 ? between([50, 217], start, slide(time, 0, 150))
          : time < 820 ? between(start, end, slide(time, 370, 605))
          : between(end, start, slide(time, 820, 1110));
        move(cursor, time < 1190 ? beforeDrag : point);
        opacity(cursor, 1 - progress(time, 1870, 2100));
        const press = time < 270 ? 155 : time < 565 ? 270 : time < 735 ? 615 : 735;
        flash(click, time < 565 ? start : end, time, press);
      } };
    },
  };

  function mount(host, name, english) {
    host.replaceChildren();
    host.dataset.scene = name;
    const stage = svg(host, 'svg', { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, 'aria-hidden': 'true', focusable: 'false' });
    const defs = svg(stage, 'defs');
    const gridId = 'editor-guide-grid-' + ++sceneId;
    const pattern = svg(defs, 'pattern', { id: gridId, patternUnits: 'userSpaceOnUse', width: 18, height: 18 });
    svg(pattern, 'circle', { cx: 1, cy: 1, r: 0.85, class: 'ob-grid-dot' });
    const world = group(stage, 'world');
    svg(world, 'rect', { x: -WIDTH, y: -HEIGHT, width: WIDTH * 3, height: HEIGHT * 3, fill: `url(#${gridId})` });
    const labels = english ? {
      core: 'Core idea', clue: 'Key clue', define: 'Define', example: 'Example', summary: 'Summary',
      idea: 'Course notes', reference: 'Reference', insight: 'New thought', topic: 'Research',
      canvas: 'Canvas', mindmap: 'Mind Map', shapes: 'Shapes', preset: 'Classic Branches', space: 'Space',
      color: 'Color', duplicate: 'Duplicate', weekly: 'This week', emphasis: 'Key point', note: 'Side note',
      panel: 'Mind Map', presets: 'Presets', layout: 'Layout', rightClick: 'Right-click', rightDrag: 'Right-drag', reader: 'Reading view',
      excerpt: 'What did I learn today?', materials: 'Study materials', group: '+ Group',
    } : {
      core: '核心想法', clue: '关键线索', define: '定义', example: '例题', summary: '总结',
      idea: '课程笔记', reference: '参考资料', insight: '补充想法', topic: '研究主题',
      canvas: '画布', mindmap: '导图', shapes: '图案', preset: '经典枝桠', space: '空格',
      color: '颜色', duplicate: '复制', weekly: '本周重点', emphasis: '重点', note: '旁注',
      panel: '思维导图模式', presets: '预设', layout: '排版', rightClick: '右键', rightDrag: '按住右键', reader: '放大阅读',
      excerpt: '今天学到了什么？', materials: '学习资料', group: '+ 分组',
    };
    return scenes[name]({ stage, world, labels });
  }

  window.RelatumEditorOnboardingScenes = { mount };
})();
