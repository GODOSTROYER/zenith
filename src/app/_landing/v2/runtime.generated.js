/* Exported from juice-prep/site. Adapted for scoped effects and cleanup in Zenith. */
/* eslint-disable */
// @ts-nocheck
export function startBody(host) {
  const abort = new AbortController();
  const observed = new Set();
  const frames = new Set();
  const timeouts = new Set();
  const intervals = new Set();
  const byId = id => {
    const node = host.ownerDocument.getElementById(id);
    return node && host.contains(node) ? node : null;
  };
  const listen = (target, event, callback) =>
    target.addEventListener(event, callback, { signal: abort.signal });
  const watchIntersection = (...args) => {
    const observer = new window.IntersectionObserver(...args);
    observed.add(observer);
    return observer;
  };
  const watchResize = (...args) => {
    const observer = new window.ResizeObserver(...args);
    observed.add(observer);
    return observer;
  };
  const requestAnimationFrame = callback => {
    if (abort.signal.aborted) return 0;
    const id = window.requestAnimationFrame(time => {
      frames.delete(id);
      if (!abort.signal.aborted) callback(time);
    });
    frames.add(id);
    return id;
  };
  const cancelAnimationFrame = id => {
    frames.delete(id);
    window.cancelAnimationFrame(id);
  };
  const setTimeout = (callback, delay) => {
    if (abort.signal.aborted) return 0;
    const id = window.setTimeout(() => {
      timeouts.delete(id);
      if (!abort.signal.aborted) callback();
    }, delay);
    timeouts.add(id);
    return id;
  };
  const clearTimeout = id => {
    timeouts.delete(id);
    window.clearTimeout(id);
  };
  const setInterval = (callback, delay) => {
    if (abort.signal.aborted) return 0;
    const id = window.setInterval(callback, delay);
    intervals.add(id);
    return id;
  };
  const clearInterval = id => {
    intervals.delete(id);
    window.clearInterval(id);
  };
  // ---- script 1 ----
  try {
(function () {
    // 2. Scroll reveals via IntersectionObserver
    var revealEls = host.querySelectorAll('[data-reveal]');
    if ('IntersectionObserver' in window) {
      var observer = watchIntersection(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('in-view');
            observer.unobserve(entry.target);
          }
        });
      }, { threshold: 0.2 });
      revealEls.forEach(function (el) { observer.observe(el); });
    } else {
      revealEls.forEach(function (el) { el.classList.add('in-view'); });
    }

    // 3. Sliding Tabs (Plan first & Navigator)
    var tabCopy = {
      plan: {
        infra: {
          title: 'Review before you apply',
          desc: 'Every change generates a clear plan with exact resources, costs, and risks — before anything is applied.'
        },
        cost: {
          title: 'Know the cost before you ship',
          desc: 'See exact monthly deltas alongside every infrastructure change, so there are no billing surprises.'
        },
        rollbacks: {
          title: 'A rollback point saved every time',
          desc: 'Deploys stream their progress to a live URL and snapshot the previous state for one-click recovery.'
        }
      },
      nav: {
        setup: {
          title: 'A guide that knows your system',
          desc: 'Ask questions, get answers. The Navigator understands your architecture and helps you through setup, debugging, and optimization.'
        },
        debug: {
          title: 'Trace issues across every service',
          desc: 'Navigator reads your live logs, latency spikes, and topology to pinpoint root causes and propose safe fixes.'
        },
        opt: {
          title: 'Right-size with audited approvals',
          desc: 'Work with a five-level autonomy dial and explicit approval steps so you always stay in control.'
        }
      }
    };

    function positionIndicator(pill, activeBtn) {
      var indicator = pill.querySelector('.tab-indicator');
      if (!indicator || !activeBtn) return;
      indicator.style.width = activeBtn.offsetWidth + 'px';
      indicator.style.transform = 'translateX(' + (activeBtn.offsetLeft - 4) + 'px)';
    }

    host.querySelectorAll('.tabs-pill[data-tab-group="nav"]').forEach(function (pill) {
      var group = pill.getAttribute('data-tab-group');
      var buttons = pill.querySelectorAll('.tab-btn');
      var active = pill.querySelector('[aria-selected="true"]');
      positionIndicator(pill, active);

      buttons.forEach(function (btn) {
        listen(btn, 'click', function () {
          buttons.forEach(function (b) { b.setAttribute('aria-selected', 'false'); });
          btn.setAttribute('aria-selected', 'true');
          positionIndicator(pill, btn);

          var key = btn.getAttribute('data-tab');
          if (tabCopy[group] && tabCopy[group][key]) {
            var titleEl = byId(group + '-copy-title');
            var descEl = byId(group + '-copy-desc');
            if (titleEl) titleEl.textContent = tabCopy[group][key].title;
            if (descEl) descEl.textContent = tabCopy[group][key].desc;
          }
        });
      });

      listen(window, 'resize', function () {
        positionIndicator(pill, pill.querySelector('[aria-selected="true"]'));
      });
    });

    // 4. Radio Groups (Navigator & Cloud)
    function bindRadioGroup(selector) {
      host.querySelectorAll(selector).forEach(function (group) {
        var options = group.querySelectorAll('[role="radio"]');
        options.forEach(function (opt) {
          listen(opt, 'click', function () {
            options.forEach(function (o) {
              o.classList.remove('is-selected');
              o.setAttribute('aria-checked', 'false');
            });
            opt.classList.add('is-selected');
            opt.setAttribute('aria-checked', 'true');
          });
        });
      });
    }
    bindRadioGroup('.chat-options');


    // Waitlist actions use Zenith's shared React dialog and real link fallback.
  })();
  } catch (error) { console.error('landing body script 1', error) }
  // ---- script 2 ----
  try {
/* part: tools */
(function () {
  var grid = host.querySelector('#problem .tl-grid');
  if (!grid) return;
  var tiles = Array.prototype.slice.call(grid.querySelectorAll('.tl-tile'));
  var N = tiles.length;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  if ((reduce && reduce.matches) || !('IntersectionObserver' in window)) {
    grid.classList.add('tl-static');
    return;
  }

  var STEP = 1400;       // time each tool holds the highlight
  var TAIL = 120;        // previous tile lets go a beat after the next one lifts
  var START = 700;       // after the entrance settles
  var timers = [];
  var idx = -1;          // tile currently lit (-1: none)
  var next = 0;          // where the loop resumes
  var visible = false, held = false, entered = false, running = false;

  grid.classList.add('tl-js');

  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function stop() {
    timers.forEach(clearTimeout); timers = []; running = false;
    tiles.forEach(function (t, k) { if (k !== idx) t.classList.remove('is-on'); });   // drop any pending hand-off
  }

  function light(i) {
    var prev = idx;
    idx = i;
    tiles.forEach(function (t, k) { if (k !== i && k !== prev) t.classList.remove('is-on'); });
    if (i >= 0) tiles[i].classList.add('is-on');
    if (prev >= 0 && prev !== i) {
      var p = tiles[prev];
      if (i >= 0) later(function () { if (idx !== prev) p.classList.remove('is-on'); }, TAIL);
      else p.classList.remove('is-on');
    }
  }
  function clearAll() { tiles.forEach(function (t) { t.classList.remove('is-on'); }); idx = -1; }

  // Rest beat: ten separate tiles close ranks into one block, hold, then part.
  function gather(on) {
    if (on) {
      var arts = tiles.map(function (t) { return t.querySelector('.tl-art').getBoundingClientRect(); });
      var rows = [];
      arts.forEach(function (r) { if (rows.indexOf(Math.round(r.top)) < 0) rows.push(Math.round(r.top)); });
      var cols = arts.filter(function (r) { return Math.round(r.top) === rows[0]; }).length;
      var w = arts[0].width, h = arts[0].height;
      var gx = cols > 1 ? arts[1].left - arts[0].left - w : 0;           // gap between tiles
      var gy = rows.length > 1 ? rows[1] - rows[0] - h : 0;               // gap between rows
      var bw = cols * w + (cols - 1) * -1;
      var g = grid.getBoundingClientRect();
      var left0 = g.left + (g.width - bw) / 2;
      var R = parseFloat(getComputedStyle(tiles[0].querySelector('.tl-art')).borderTopLeftRadius) || 16;
      var r = Math.max(4, Math.round(R / 3)) + 'px', RR = R + 'px';
      tiles.forEach(function (t, k) {
        var row = Math.floor(k / cols), col = k % cols, last = rows.length - 1;
        var tx = left0 + col * (w - 1) - arts[k].left;
        var ty = rows.length > 1 ? (row === 0 ? 1 : -1) * (gy + 1) / 2 * (last === 1 ? 1 : 0) : 0;
        var art = t.querySelector('.tl-art');
        art.style.setProperty('--tl-gx', tx.toFixed(2) + 'px');
        art.style.setProperty('--tl-gy', ty.toFixed(2) + 'px');
        art.style.borderRadius = [
          row === 0 && col === 0 ? RR : r,
          row === 0 && col === cols - 1 ? RR : r,
          row === last && col === cols - 1 ? RR : r,
          row === last && col === 0 ? RR : r
        ].join(' ');
      });
      grid.classList.add('is-gathered');
    } else {
      grid.classList.remove('is-gathered');
      tiles.forEach(function (t) {
        var art = t.querySelector('.tl-art');
        art.style.removeProperty('--tl-gx'); art.style.removeProperty('--tl-gy'); art.style.removeProperty('border-radius');
      });
    }
  }

  function step(i) {
    if (i >= N) { restBeat(); return; }
    light(i);
    next = i + 1;
    later(function () { step(i + 1); }, STEP);
  }

  function restBeat() {
    light(-1);                       // last tool settles back like the rest
    next = 0;
    later(function () { gather(true); }, 700);
    later(function () { gather(false); }, 700 + 1100 + 1300);
    later(function () { step(0); }, 700 + 1100 + 1300 + 1000);
  }

  function run(delay) {
    if (running || held || !visible || document.hidden) return;
    running = true;
    later(function () { step(next); }, delay || 0);
  }

  // Hover or keyboard focus takes the highlight there and pauses the loop.
  function hold(i) {
    held = true;
    stop();
    gather(false);
    tiles.forEach(function (t, k) { if (k !== i) t.classList.remove('is-on'); });
    idx = i;
    tiles[i].classList.add('is-on');
    next = i + 1;
  }
  function release() {
    if (!held) return;
    held = false;
    later(function () {
      if (held) return;
      if (next >= N) { stop(); running = true; restBeat(); }
      else run(0);
    }, 500);
  }

  tiles.forEach(function (t, i) {
    listen(t, 'mouseenter', function () { hold(i); });
    listen(t, 'focus', function () { hold(i); });
  });
  listen(grid, 'mouseleave', function () {
    if (grid.contains(document.activeElement)) return;
    release();
  });
  listen(grid, 'focusout', function (e) {
    if (e.relatedTarget && grid.contains(e.relatedTarget)) return;
    if (grid.matches(':hover')) return;
    release();
  });

  var io = watchIntersection(function (entries) {
    entries.forEach(function (en) {
      visible = en.isIntersecting;
      if (visible) {
        if (!entered) { entered = true; grid.classList.add('tl-in'); run(START + N * 45); }
        else run(300);
      } else {
        stop();
      }
    });
  }, { threshold: 0.35 });
  io.observe(grid);

  listen(document, 'visibilitychange', function () {
    if (document.hidden) stop(); else run(300);
  });
})();
  } catch (error) { console.error('landing body script 2', error) }
  // ---- script 3 ----
  try {
/* part: overview */
(function () {
  var section = byId('overview');
  if (!section) return;
  var frame = section.querySelector('.ov-frame');
  var canvas = section.querySelector('.ov-canvas');
  var svg = section.querySelector('.ov-routes');
  var linesG = svg.querySelector('.ov-route-lines');
  var pulsesG = svg.querySelector('.ov-route-pulses');
  var NS = 'http://www.w3.org/2000/svg';
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

  // Route order = flow order (used for the reveal stagger and pulse timing).
  var ORDER = ['r1', 'r4', 'r2', 'r3', 'r5', 'r6', 'r7'];

  function box(id) {
    var el = canvas.querySelector('[data-node="' + id + '"]');
    // Layout box (ignores the reveal transform); cards are direct children of the canvas.
    var l = el.offsetLeft, t = el.offsetTop, w = el.offsetWidth, h = el.offsetHeight;
    return { l: l, t: t, r: l + w, b: t + h, cx: l + w / 2, cy: t + h / 2 };
  }

  // Horizontal-vertical-horizontal and vertical-horizontal-vertical connectors.
  function hvh(x1, y1, x2, y2) {
    if (Math.abs(y1 - y2) < 1) return [[x1, y1], [x2, y1]];
    var m = (x1 + x2) / 2;
    return [[x1, y1], [m, y1], [m, y2], [x2, y2]];
  }
  function vhv(x1, y1, x2, y2) {
    if (Math.abs(x1 - x2) < 1) return [[x1, y1], [x1, y2]];
    var m = (y1 + y2) / 2;
    return [[x1, y1], [x1, m], [x2, m], [x2, y2]];
  }
  function mid(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }

  // Each layout returns { id: { pts, label: [x, y, place] | null } }.
  // Every path runs in the direction data flows, so arrowheads and pulses agree.
  var LAYOUTS = {
    wide: function (n) {
      var P = n['public-route'], A = n['upload-api'], U = n.uploads, J = n['process-jobs'], W = n['process-worker'], R = n.results;
      var r1 = hvh(P.r, P.cy, A.l, A.cy), r4 = hvh(A.r, A.cy, J.l, J.cy), r5 = hvh(J.r, J.cy, W.l, W.cy);
      var r2 = [[A.cx, A.t], [A.cx, U.cy], [U.l, U.cy]];
      var r3 = [[A.cx, A.b], [A.cx, R.cy], [R.l, R.cy]];
      var r6 = [[U.r, U.cy], [W.cx, U.cy], [W.cx, W.t]];
      var r7 = [[W.cx, W.b], [W.cx, R.cy], [R.r, R.cy]];
      return {
        r1: { pts: r1, label: mid(r1[0], r1[r1.length - 1]).concat('above', A.l - P.r - 8) },
        r4: { pts: r4, label: mid(r4[0], r4[r4.length - 1]).concat('above', J.l - A.r - 8) },
        r5: { pts: r5, label: mid(r5[0], r5[r5.length - 1]).concat('above', W.l - J.r - 8) },
        r2: { pts: r2, label: mid(r2[1], r2[2]).concat('above') },
        r3: { pts: r3, label: mid(r3[1], r3[2]).concat('below') },
        r6: { pts: r6, label: mid(r6[0], r6[1]).concat('above') },
        r7: { pts: r7, label: mid(r7[1], r7[2]).concat('below') }
      };
    },
    tall: function (n) {
      var P = n['public-route'], A = n['upload-api'], U = n.uploads, J = n['process-jobs'], W = n['process-worker'], R = n.results;
      var r1 = vhv(P.cx, P.b, A.cx, A.t), r4 = vhv(A.cx, A.b, J.cx, J.t), r5 = vhv(J.cx, J.b, W.cx, W.t);
      var r2 = [[A.l, A.cy], [U.cx, A.cy], [U.cx, U.t]];
      var r3 = [[A.r, A.cy], [R.cx, A.cy], [R.cx, R.t]];
      var r6 = [[U.cx, U.b], [U.cx, W.cy], [W.l, W.cy]];
      var r7 = [[W.r, W.cy], [R.cx, W.cy], [R.cx, R.b]];
      return {
        r1: { pts: r1, label: mid(r1[0], r1[r1.length - 1]).concat('right') },
        r4: { pts: r4, label: mid(r4[0], r4[r4.length - 1]).concat('right') },
        r5: { pts: r5, label: mid(r5[0], r5[r5.length - 1]).concat('right') },
        r2: { pts: r2, label: mid(r2[0], r2[1]).concat('above') },
        r3: { pts: r3, label: mid(r3[0], r3[1]).concat('above') },
        r6: { pts: r6, label: mid(r6[1], r6[2]).concat('above') },
        r7: { pts: r7, label: mid(r7[0], r7[1]).concat('above') }
      };
    },
    stack: function (n) {
      var P = n['public-route'], A = n['upload-api'], U = n.uploads, J = n['process-jobs'], W = n['process-worker'], R = n.results;
      var gl = A.l - 11, gr = U.r + 11, y = function (T) { return T.t + 21; };
      // upload-api's three bindings share a left-hand trunk and enter each card beside its name;
      // uploads -> worker uses a right-hand one. Their labels sit in the gap just above the arrow.
      var trunkL = function (T) { return [[A.l, A.cy], [gl, A.cy], [gl, y(T)], [T.l, y(T)]]; };
      var r1 = vhv(P.cx, P.b, A.cx, A.t), r5 = vhv(J.cx, J.b, W.cx, W.t), r7 = vhv(W.cx, W.b, R.cx, R.t);
      return {
        r1: { pts: r1, label: mid(r1[0], r1[r1.length - 1]).concat('right') },
        r5: { pts: r5, label: mid(r5[0], r5[r5.length - 1]).concat('left') },
        r7: { pts: r7, label: mid(r7[0], r7[r7.length - 1]).concat('right') },
        r2: { pts: trunkL(U), label: [gl + 8, U.t - 7, 'tl'] },
        r4: { pts: trunkL(J), label: [gl + 8, J.t - 7, 'tl'] },
        r3: { pts: trunkL(R), label: [gl + 8, R.t - 7, 'tl'] },
        r6: { pts: [[U.r, y(U)], [gr, y(U)], [gr, y(W)], [W.r, y(W)]], label: [gr - 8, W.t - 7, 'tr'] }
      };
    }
  };

  // Orthogonal polyline with rounded corners.
  function pathD(pts, rad) {
    var d = 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1);
    for (var i = 1; i < pts.length - 1; i++) {
      var p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1];
      var l1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), l2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      var r = Math.min(rad, l1 / 2, l2 / 2);
      var a = [p1[0] - (p1[0] - p0[0]) / l1 * r, p1[1] - (p1[1] - p0[1]) / l1 * r];
      var b = [p1[0] + (p2[0] - p1[0]) / l2 * r, p1[1] + (p2[1] - p1[1]) / l2 * r];
      d += ' L' + a[0].toFixed(1) + ' ' + a[1].toFixed(1) + ' Q' + p1[0].toFixed(1) + ' ' + p1[1].toFixed(1) + ' ' + b[0].toFixed(1) + ' ' + b[1].toFixed(1);
    }
    var e = pts[pts.length - 1];
    return d + ' L' + e[0].toFixed(1) + ' ' + e[1].toFixed(1);
  }

  var lines = {}, pulses = {};
  ORDER.forEach(function (id, i) {
    var p = document.createElementNS(NS, 'path');
    p.setAttribute('class', 'ov-route');
    p.setAttribute('pathLength', '1');
    p.setAttribute('marker-end', 'url(#ov-arrow)');
    p.style.setProperty('--ov-d', i);
    linesG.appendChild(p);
    lines[id] = p;
    var q = document.createElementNS(NS, 'path');
    q.setAttribute('class', 'ov-pulse');
    pulsesG.appendChild(q);
    pulses[id] = q;
    var lab = canvas.querySelector('.ov-label[data-route="' + id + '"]');
    if (lab) lab.style.setProperty('--ov-d', i);
  });

  var lastKey = '';
  function draw() {
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w) return;
    var layout = getComputedStyle(canvas).getPropertyValue('--ov-layout').trim() || 'wide';
    var n = {};
    ['public-route', 'upload-api', 'uploads', 'process-jobs', 'process-worker', 'results'].forEach(function (id) { n[id] = box(id); });
    var key = layout + w + 'x' + h + JSON.stringify(n);
    if (key === lastKey) return;
    lastKey = key;
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    var routes = LAYOUTS[layout](n);
    ORDER.forEach(function (id, i) {
      var r = routes[id];
      // End each arrow 1px short of the card edge so the chevron tip touches the border.
      var d = pathD(r.pts, layout === 'stack' ? 7 : 10);
      lines[id].setAttribute('d', d);
      var q = pulses[id];
      q.setAttribute('d', d);
      var len = q.getTotalLength();
      var dash = 7, idle = Math.max(240, len * 1.4);
      var period = len + dash + idle;
      q.style.strokeDasharray = dash + ' ' + (period - dash);
      q.style.setProperty('--ov-period', period.toFixed(1));
      q.style.setProperty('--ov-dur', (period / 70).toFixed(2) + 's');
      q.style.setProperty('--ov-delay', (i * 0.45).toFixed(2) + 's');
      var lab = canvas.querySelector('.ov-label[data-route="' + id + '"]');
      if (!lab) return;
      if (!r.label) { lab.hidden = true; return; }
      lab.hidden = false;
      lab.style.left = r.label[0].toFixed(1) + 'px';
      lab.style.top = r.label[1].toFixed(1) + 'px';
      lab.setAttribute('data-place', r.label[2]);
      // Narrow gaps get a wrapped, centred label; otherwise one line.
      lab.style.width = r.label[3] ? r.label[3].toFixed(0) + 'px' : '';
      lab.classList.toggle('ov-label--wrap', !!r.label[3]);
    });
  }

  var raf = 0;
  function schedule() { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); }
  draw();
  if ('ResizeObserver' in window) watchResize(schedule).observe(canvas);
  else listen(window, 'resize', schedule);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!abort.signal.aborted) schedule(); });

  // Pulses run only while the map is on screen, and never with reduced motion.
  function setLive(on) { frame.classList.toggle('ov-live', on && !reduce.matches); }
  if ('IntersectionObserver' in window) {
    watchIntersection(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) frame.classList.add('in-view');
        setLive(e.isIntersecting);
      });
    }, { threshold: 0.15 }).observe(frame);
  } else {
    frame.classList.add('in-view');
  }
  if (reduce.addEventListener) listen(reduce, 'change', function () { if (reduce.matches) setLive(false); });
})();
  } catch (error) { console.error('landing body script 3', error) }
  // ---- script 4 ----
  try {
/* part: plan */
(function () {
  var root = byId('plan-first');
  if (!root) return;
  var pill = root.querySelector('.pf-pill');
  var tabs = [].slice.call(root.querySelectorAll('.pf-tab'));
  var panels = tabs.map(function (t) { return byId(t.getAttribute('aria-controls')); });
  var ind = root.querySelector('.pf-ind');
  var fill = root.querySelector('.pf-ind-fill');
  var stage = root.querySelector('.pf-stage');
  if (!pill || !tabs.length || panels.indexOf(null) !== -1) return;

  var DWELL = 7600;                    // ms each tab stays before the next one
  var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  var reduced = mq.matches;
  var idx = 0;
  var elapsed = 0;                     // rotation clock, pauses on hover / keyboard focus / off screen
  var playT = 0;                       // animation clock of the active panel, pauses off screen
  var last = 0;
  var onScreen = false, hovering = false, focusHold = false;
  var raf = 0;

  root.classList.add('pf-js');
  root.classList.add('pf-off');

  // ---- counters (numbers that count with the animation) ----
  function counters(panel) { return [].slice.call(panel.querySelectorAll('[data-pf-count]')); }
  function paintCounters(panel, t, finished) {
    counters(panel).forEach(function (el) {
      var p = el.getAttribute('data-pf-count').split(',').map(Number);
      var from = p[0], to = p[1], start = p[2], dur = p[3];
      var k = finished ? 1 : Math.max(0, Math.min(1, (t - start) / dur));
      k = 1 - Math.pow(1 - k, 3);
      var v = Math.round(from + (to - from) * k);
      if (el.getAttribute('data-pf-format') === 'clock') {
        el.textContent = Math.floor(v / 60) + ':' + ('0' + (v % 60)).slice(-2);
      } else {
        el.textContent = String(v);
      }
    });
  }

  // ---- indicator ----
  function placeIndicator(animate) {
    var b = tabs[idx];
    if (!animate) ind.classList.add('pf-no-anim');
    ind.style.width = b.offsetWidth + 'px';
    ind.style.height = b.offsetHeight + 'px';
    ind.style.transform = 'translate(' + b.offsetLeft + 'px,' + b.offsetTop + 'px)';
    if (!animate) { void ind.offsetWidth; ind.classList.remove('pf-no-anim'); }
  }
  function paintFill() {
    fill.style.transform = 'scaleX(' + Math.min(1, elapsed / DWELL).toFixed(4) + ')';
  }

  // ---- playing a panel's animation from the start ----
  function play(panel) {
    panels.forEach(function (p) { if (p !== panel) p.classList.remove('is-playing'); });
    panel.classList.remove('is-playing');
    playT = 0;
    if (reduced) { paintCounters(panel, 0, true); return; }
    void panel.offsetWidth;            // restart CSS animations
    panel.classList.add('is-playing');
    paintCounters(panel, 0, false);
  }

  function select(i, opts) {
    opts = opts || {};
    var prev = idx;
    idx = (i + tabs.length) % tabs.length;
    tabs.forEach(function (t, n) {
      var on = n === idx;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    panels.forEach(function (p, n) {
      p.classList.remove('is-leaving');
      if (n === prev && prev !== idx) p.classList.add('is-leaving');
      p.classList.toggle('is-active', n === idx);
    });
    if (prev !== idx) {
      setTimeout(function () { panels[prev].classList.remove('is-leaving'); panels[prev].classList.remove('is-playing'); }, 320);
    }
    placeIndicator(true);
    elapsed = 0;
    paintFill();
    play(panels[idx]);
    if (opts.focus) tabs[idx].focus();
  }

  // ---- the clock ----
  function running() { return onScreen && !reduced && !document.hidden; }
  listen(document, 'visibilitychange', function () {
    root.classList.toggle('pf-off', !onScreen || document.hidden);
    kick();
  });
  function tick(now) {
    raf = 0;
    if (!running()) return;
    var dt = last ? Math.min(64, now - last) : 16;
    last = now;
    playT += dt;
    paintCounters(panels[idx], playT, false);
    if (!hovering && !focusHold) {
      elapsed += dt;
      if (elapsed >= DWELL) { select(idx + 1); }
    }
    paintFill();
    raf = requestAnimationFrame(tick);
  }
  function kick() {
    if (running() && !raf) { last = 0; raf = requestAnimationFrame(tick); }
  }

  // ---- events ----
  tabs.forEach(function (t, n) {
    listen(t, 'click', function () { select(n); kick(); });
    listen(t, 'keydown', function (e) {
      var k = e.key, to = null;
      if (k === 'ArrowRight' || k === 'ArrowDown') to = idx + 1;
      else if (k === 'ArrowLeft' || k === 'ArrowUp') to = idx - 1;
      else if (k === 'Home') to = 0;
      else if (k === 'End') to = tabs.length - 1;
      if (to === null) return;
      e.preventDefault();
      select(to, { focus: true });
      kick();
    });
  });

  // pause while the pointer rests on a visual
  panels.forEach(function (p) {
    var card = p.querySelector('.pf-card');
    if (!card) return;
    listen(card, 'pointerenter', function (e) { if (e.pointerType === 'mouse') hovering = true; });
    listen(card, 'pointerleave', function () { hovering = false; });
  });

  // pause while keyboard focus is inside the section (a mouse click on a tab does not hold it)
  listen(root, 'focusin', function (e) {
    var kb = true;
    try { kb = e.target.matches(':focus-visible'); } catch (err) { kb = true; }
    focusHold = kb;
  });
  listen(root, 'focusout', function (e) {
    if (!e.relatedTarget || !root.contains(e.relatedTarget)) focusHold = false;
  });

  // run only while the visuals are on screen
  if ('IntersectionObserver' in window) {
    watchIntersection(function (entries) {
      entries.forEach(function (entry) {
        // any part of the stage inside the middle 80% of the viewport counts, however tall the stage is
        onScreen = entry.isIntersecting;
        root.classList.toggle('pf-off', !onScreen);
        kick();
      });
    }, { threshold: 0, rootMargin: '-10% 0px -10% 0px' }).observe(stage);
  } else {
    onScreen = true;
    root.classList.remove('pf-off');
  }

  listen(window, 'resize', function () { placeIndicator(false); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { if (!abort.signal.aborted) placeIndicator(false); });

  function onMotionPref() {
    reduced = mq.matches;
    if (reduced) {
      panels.forEach(function (p) { p.classList.remove('is-playing'); paintCounters(p, 0, true); });
      elapsed = 0; paintFill();
    } else {
      play(panels[idx]);
      kick();
    }
  }
  if (mq.addEventListener) listen(mq, 'change', onMotionPref);
  else if (mq.addListener) mq.addListener(onMotionPref);

  // ---- start: first tab armed (held at its start frame until it scrolls into view) ----
  placeIndicator(false);
  paintFill();
  play(panels[0]);
  panels.forEach(function (p, n) { if (n !== 0) paintCounters(p, 0, true); });
})();
  } catch (error) { console.error('landing body script 4', error) }
  // ---- script 5 ----
  try {
/* part: observe */
(function () {
  var sec = byId('observe');
  if (!sec || !sec.querySelector('.ob-console')) return;

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce) sec.classList.add('ob-anim');

  /* ---------- deterministic sample data ---------- */
  var seed = 4207;
  function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  var N = 61, STEP = 3000;           // 61 points, one every 3 s = the last 3 minutes
  var W = 600, H = 200, HL = 60;     // viewBox sizes
  var REQ_MAX = 240, LAT_MAX = 160;
  var dx = W / (N - 1);
  var phase = 0;
  var req = [], lat = [];

  function nextReq(prev) {
    phase += 0.17;
    var target = 152 + 20 * Math.sin(phase) + 8 * Math.sin(phase * 2.6 + 1);
    return clamp(prev + (target - prev) * 0.4 + (rnd() - 0.5) * 16, 104, 214);
  }
  function nextLat(r, prev) {
    var target = 82 + (r - 150) * 0.32 + (rnd() < 0.06 ? 34 : 0);
    return clamp(prev + (target - prev) * 0.55 + (rnd() - 0.5) * 10, 64, 172);
  }
  (function seedSeries() {
    var r = 150, l = 96;
    for (var i = 0; i < N; i++) { r = nextReq(r); l = nextLat(r, l); req.push(r); lat.push(l); }
  })();

  /* ---------- path building (monotone cubic) ---------- */
  function pathFor(vals, max, h, step) {
    var n = vals.length, xs = [], ys = [], i;
    for (i = 0; i < n; i++) { xs.push(i * step); ys.push(h - (vals[i] / max) * h); }
    if (n < 2) return '';
    var d = [], m = [];
    for (i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
    m[0] = d[0]; m[n - 1] = d[n - 2];
    for (i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    var p = 'M' + xs[0].toFixed(2) + ' ' + ys[0].toFixed(2);
    for (i = 0; i < n - 1; i++) {
      var hx = (xs[i + 1] - xs[i]) / 3;
      p += 'C' + (xs[i] + hx).toFixed(2) + ' ' + (ys[i] + m[i] * hx).toFixed(2) + ' ' +
        (xs[i + 1] - hx).toFixed(2) + ' ' + (ys[i + 1] - m[i + 1] * hx).toFixed(2) + ' ' +
        xs[i + 1].toFixed(2) + ' ' + ys[i + 1].toFixed(2);
    }
    return p;
  }
  function areaFor(line, n, step, h) { return line + 'L' + ((n - 1) * step).toFixed(2) + ' ' + h + 'L0 ' + h + 'Z'; }

  /* ---------- hero chart ---------- */
  var plot = sec.querySelector('.ob-plot');
  var gReq = sec.querySelector('[data-ob-g="req"]');
  var gLat = sec.querySelector('[data-ob-g="lat"]');
  var nowReq = sec.querySelector('.ob-now--req');
  var nowLat = sec.querySelector('.ob-now--lat');
  var numReq = sec.querySelector('[data-ob="req"]');
  var numLat = sec.querySelector('[data-ob="lat"]');
  var numErr = sec.querySelector('[data-ob="err"]');

  function drawSeries(g, vals, max, h) {
    var line = pathFor(vals, max, h, dx);
    g.querySelector('.ob-line').setAttribute('d', line);
    g.querySelector('.ob-area').setAttribute('d', areaFor(line, vals.length, dx, h));
  }
  function placeNow() {
    nowReq.style.top = (100 - (req[N - 1] / REQ_MAX) * 100) + '%';
    nowLat.style.top = (100 - (lat[N - 1] / LAT_MAX) * 100) + '%';
  }
  function setG(g, x, animate) {
    g.style.transition = animate ? 'transform 900ms cubic-bezier(0.4, 0, 0.2, 1)' : 'none';
    g.style.transform = 'translateX(' + x + 'px)';
  }
  drawSeries(gReq, req, REQ_MAX, H);
  drawSeries(gLat, lat, LAT_MAX, HL);
  placeNow();

  /* number tweening */
  function tween(el, from, to, dec, ms) {
    if (reduce || !el) { if (el) el.textContent = to.toFixed(dec); return; }
    var t0 = performance.now();
    function f(t) {
      var k = Math.min(1, (t - t0) / ms); k = 1 - Math.pow(1 - k, 3);
      el.textContent = (from + (to - from) * k).toFixed(dec);
      if (k < 1) requestAnimationFrame(f);
    }
    requestAnimationFrame(f);
  }
  numReq.textContent = Math.round(req[N - 1]);
  numLat.textContent = Math.round(lat[N - 1]);
  var errRate = 0;

  /* ---------- parts table ---------- */
  var parts = {};
  sec.querySelectorAll('.ob-table tbody tr').forEach(function (tr) {
    parts[tr.getAttribute('data-part')] = { m: tr.querySelector('[data-m]'), path: tr.querySelector('.ob-spark-line'), vals: [] };
  });
  var SP = 24;
  var state = { gb: 3.214, cpu: 14, depth: 3, jobs: 22 };
  function partValues() {
    return {
      'public-route': Math.round(req[N - 1]),
      'upload-api': Math.round(lat[N - 1]),
      'uploads': state.gb,
      'results': Math.round(state.cpu),
      'process-jobs': state.depth,
      'process-worker': Math.round(state.jobs)
    };
  }
  function stepState() {
    state.gb += 0.0004 + rnd() * 0.0008;
    state.cpu = clamp(state.cpu + (rnd() - 0.5) * 4, 9, 24);
    state.depth = clamp(Math.round(state.depth + (rnd() - 0.5) * 3), 0, 7);
    state.jobs = clamp(state.jobs + (rnd() - 0.5) * 4, 16, 30);
  }
  (function seedSparks() {
    for (var i = 0; i < SP; i++) {
      stepState();
      var v = partValues();
      v['public-route'] = req[N - SP + i]; v['upload-api'] = lat[N - SP + i];
      for (var k in parts) parts[k].vals.push(v[k]);
    }
  })();
  var SPARK_RANGE = { 'uploads': [3.19, 3.24] };
  function drawSpark(k) {
    var p = parts[k], vals = p.vals;
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    if (SPARK_RANGE[k]) { lo = Math.min(lo, SPARK_RANGE[k][0]); }
    var pad = (hi - lo) * 0.15 || 1; lo -= pad; hi += pad;
    var norm = vals.map(function (v) { return ((v - lo) / (hi - lo)) * 18; });
    p.path.setAttribute('d', pathFor(norm, 18, 20, 64 / (SP - 1)));
    p.path.setAttribute('transform', 'translate(0,-1)');
  }
  function writeParts(animate) {
    var v = partValues();
    for (var k in parts) {
      var el = parts[k].m;
      if (k === 'uploads') el.textContent = v[k].toFixed(3);
      else if (animate && (k === 'public-route' || k === 'upload-api')) tween(el, parseFloat(el.textContent) || v[k], v[k], 0, 700);
      else el.textContent = v[k];
    }
  }
  for (var pk in parts) drawSpark(pk);
  writeParts(false);

  /* ---------- logs ---------- */
  var view = sec.querySelector('.ob-log-view');
  var list = sec.querySelector('.ob-log-list');
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function clock(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
  // rewrite the static times so they end at "now"
  (function retime() {
    var rows = list.children, now = Date.now(), gaps = [18, 15, 12, 9, 6, 6, 5, 3, 2, 1, 0];
    for (var i = 0; i < rows.length; i++) rows[i].querySelector('.ob-log-time').textContent = clock(new Date(now - (gaps[i] || 0) * 1000));
  })();

  var jobN = 0x7f3b, script = [];
  function hex() { return (jobN++).toString(16); }
  function ri(a, b) { return Math.round(a + rnd() * (b - a)); }
  function queueJob() {
    var id = hex(), kb = ri(80, 900);
    script.push(['info', 'upload-api', 'POST /uploads 201 · ' + kb + ' KB · ' + ri(70, 130) + ' ms']);
    script.push(['info', 'uploads', 'stored uploads/' + id + '.png · ' + kb + ' KB']);
    script.push(['info', 'process-jobs', 'enqueued job ' + id + ' · depth ' + state.depth]);
    if (rnd() < 0.5) script.push(['info', 'public-route', 'GET / 200 · ' + ri(3, 9) + ' ms']);
    script.push(['info', 'process-worker', 'took job ' + id + ' from process-jobs']);
    if (rnd() < 0.22) script.push(['warn', 'process-worker', 'job ' + id + ' retry 1/3 · read timeout on uploads']);
    script.push(['info', 'results', 'insert into results · job ' + id + ' · ' + ri(2, 6) + ' ms']);
    script.push(['info', 'process-worker', 'job ' + id + ' done in ' + (0.8 + rnd() * 1.6).toFixed(1) + ' s']);
    if (rnd() < 0.3) script.push(['info', 'upload-api', 'GET /healthz 200 · 2 ms']);
  }
  function makeRow(e) {
    var li = document.createElement('li');
    li.className = 'ob-log ob-log--' + e[0];
    var parts4 = [['ob-log-time', clock(new Date())], ['ob-log-lvl', e[0]], ['ob-log-part', e[1]], ['ob-log-msg', e[2]]];
    parts4.forEach(function (p) { var s = document.createElement('span'); s.className = p[0]; s.textContent = p[1]; li.appendChild(s); });
    return li;
  }
  var logBusy = false;
  function pushLog() {
    if (logBusy) return;
    if (!script.length) queueJob();
    var li = makeRow(script.shift());
    li.classList.add('is-new');
    list.appendChild(li);
    var rowH = li.getBoundingClientRect().height || 36;
    logBusy = true;
    // the list is anchored to the bottom: appending lifts it by one row, so start one row
    // lower and glide back up
    list.style.transition = 'none';
    list.style.transform = 'translateY(' + rowH + 'px)';
    void list.offsetHeight;
    list.style.transition = 'transform 700ms cubic-bezier(0.4, 0, 0.2, 1)';
    list.style.transform = 'translateY(0)';
    setTimeout(function () {
      while (list.children.length > 11) list.removeChild(list.firstElementChild);
      li.classList.remove('is-new');
      logBusy = false;
    }, 760);
  }

  /* ---------- chart tick ---------- */
  var reading = false, sliding = false;
  function tick() {
    if (reading || sliding) return;
    var r = nextReq(req[N - 1]), l = nextLat(r, lat[N - 1]);
    var oldR = req[N - 1], oldL = lat[N - 1];
    sliding = true;
    // draw with the new point just beyond the right edge, then slide one step left
    drawSeries(gReq, req.concat(r), REQ_MAX, H);
    drawSeries(gLat, lat.concat(l), LAT_MAX, HL);
    setG(gReq, 0, false); setG(gLat, 0, false);
    void gReq.getBoundingClientRect();
    setG(gReq, -dx, true); setG(gLat, -dx, true);
    req.push(r); req.shift(); lat.push(l); lat.shift();
    placeNow();
    tween(numReq, oldR, r, 0, 800);
    tween(numLat, oldL, l, 0, 800);
    var e2 = rnd() < 0.2 ? 0.1 : 0; if (e2 !== errRate) { numErr.textContent = e2.toFixed(1); errRate = e2; }
    stepState();
    var v = partValues();
    for (var k in parts) { parts[k].vals.push(v[k]); parts[k].vals.shift(); drawSpark(k); }
    writeParts(true);
    setTimeout(function () {
      drawSeries(gReq, req, REQ_MAX, H);
      drawSeries(gLat, lat, LAT_MAX, HL);
      setG(gReq, 0, false); setG(gLat, 0, false);
      sliding = false;
    }, 940);
  }

  /* ---------- read-out ---------- */
  var cross = sec.querySelector('.ob-cross');
  var cdReq = sec.querySelector('.ob-cross-dot--req');
  var cdLat = sec.querySelector('.ob-cross-dot--lat');
  var tip = sec.querySelector('.ob-tip');
  var tipTime = tip.querySelector('.ob-tip-time');
  var tipReq = tip.querySelector('[data-tip="req"]');
  var tipLat = tip.querySelector('[data-tip="lat"]');
  var live = sec.querySelector('#ob-readout-live');
  var canvasMain = sec.querySelector('.ob-plot-main .ob-canvas');
  var canvasSub = sec.querySelector('.ob-plot-sub .ob-canvas');
  var cur = N - 1;

  function show(i, announce) {
    cur = clamp(i, 0, N - 1);
    reading = true;
    plot.classList.add('is-reading');
    var pr = plot.getBoundingClientRect(), cm = canvasMain.getBoundingClientRect(), cs = canvasSub.getBoundingClientRect();
    var x = cm.left - pr.left + (cur / (N - 1)) * cm.width;
    cross.style.transform = 'translateX(' + x + 'px)';
    var yR = cm.top - pr.top + (1 - req[cur] / REQ_MAX) * cm.height;
    var yL = cs.top - pr.top + (1 - lat[cur] / LAT_MAX) * cs.height;
    cdReq.style.transform = 'translate(' + (x - (cm.left - pr.left)) + 'px,' + ((1 - req[cur] / REQ_MAX) * cm.height) + 'px)';
    cdLat.style.transform = 'translate(' + (x - (cs.left - pr.left)) + 'px,' + ((1 - lat[cur] / LAT_MAX) * cs.height) + 'px)';
    var t = new Date(Date.now() - (N - 1 - cur) * STEP);
    tipTime.textContent = cur === N - 1 ? clock(t) + ' · now' : clock(t);
    tipReq.textContent = Math.round(req[cur]) + ' req/min';
    tipLat.textContent = Math.round(lat[cur]) + ' ms';
    var tw = tip.offsetWidth, tx = x + 14;
    if (tx + tw > pr.width) tx = x - 14 - tw;
    var ty = Math.max(0, Math.min(yR, yL) - 70);
    tip.style.transform = 'translate(' + Math.max(0, tx) + 'px,' + ty + 'px)';
    if (announce) live.textContent = tipTime.textContent + ', ' + tipReq.textContent + ', p95 ' + tipLat.textContent;
  }
  function hide() { reading = false; plot.classList.remove('is-reading'); }
  function fromPointer(ev) {
    var cm = canvasMain.getBoundingClientRect();
    return Math.round(((ev.clientX - cm.left) / cm.width) * (N - 1));
  }
  listen(plot, 'pointermove', function (ev) { show(fromPointer(ev), false); });
  listen(plot, 'pointerdown', function (ev) { show(fromPointer(ev), false); });
  listen(plot, 'pointerleave', function () { if (document.activeElement !== plot) hide(); });
  listen(plot, 'focus', function () { show(N - 1, true); });
  listen(plot, 'blur', hide);
  listen(plot, 'keydown', function (ev) {
    var k = ev.key, i = cur;
    if (k === 'ArrowLeft') i -= 1; else if (k === 'ArrowRight') i += 1;
    else if (k === 'Home') i = 0; else if (k === 'End') i = N - 1;
    else if (k === 'Escape') { plot.blur(); return; }
    else return;
    ev.preventDefault();
    show(i, true);
  });

  /* ---------- lifecycle: run only while on screen ---------- */
  var timers = [], onScreen = false, revealed = false;
  function start() {
    if (reduce || timers.length || document.hidden) return;
    sec.classList.add('ob-running');
    timers.push(setInterval(tick, STEP));
    timers.push(setInterval(pushLog, 3400));
  }
  function stop() {
    sec.classList.remove('ob-running');
    timers.forEach(clearInterval); timers = [];
  }
  function reveal() {
    if (revealed) return;
    revealed = true;
    sec.classList.add('ob-in');
    setTimeout(function () { sec.classList.add('ob-settled'); }, 1800);
  }
  if ('IntersectionObserver' in window) {
    watchIntersection(function (entries) {
      entries.forEach(function (en) {
        onScreen = en.isIntersecting;
        if (onScreen) { reveal(); setTimeout(function () { if (onScreen) start(); }, reduce ? 0 : 1600); }
        else stop();
      });
    }, { threshold: 0.2 }).observe(sec.querySelector('.ob-console'));
  } else { reveal(); start(); }
  listen(document, 'visibilitychange', function () { if (document.hidden) stop(); else if (onScreen) start(); });
})();
  } catch (error) { console.error('landing body script 5', error) }
  // ---- script 6 ----
  try {
/* part: cloud */
(function () {
  var wall = host.querySelector('#cloud .cl-wall');
  if (!wall || !('IntersectionObserver' in window)) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var r = wall.getBoundingClientRect();
  if (r.top < window.innerHeight && r.bottom > 0) return; // already on screen: show as is
  wall.classList.add('cl-armed');
  var io = watchIntersection(function (entries) {
    entries.forEach(function (e) {
      if (e.isIntersecting) { wall.classList.add('in-view'); io.disconnect(); }
    });
  }, { threshold: 0.2 });
  io.observe(wall);
})();
  } catch (error) { console.error('landing body script 6', error) }
  return () => {
    abort.abort();
    observed.forEach(observer => observer.disconnect());
    frames.forEach(cancelAnimationFrame);
    timeouts.forEach(clearTimeout);
    intervals.forEach(clearInterval);
  };
}
