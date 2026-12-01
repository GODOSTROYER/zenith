// Makes every Canvas 2D in the film draw at the real output resolution.
// Scenes are authored in 1920x1080 units. Chrome renders 4K with deviceScaleFactor 2, which would only
// stretch a 1920x1080 bitmap. Here each canvas gets a backing store S times larger (S = device pixel ratio,
// times an optional supersample), and its context is pre-scaled, so scene code stays unchanged.
// At S = 1 nothing is patched, so the 1080p film is bit-for-bit what it was.
(function () {
  const S = (window.devicePixelRatio || 1) * (window.__FILM_SUPERSAMPLE || 1);
  window.__FILM_CANVAS_SCALE = S;
  if (S === 1) return;
  const CP = HTMLCanvasElement.prototype, XP = CanvasRenderingContext2D.prototype;
  const W = Object.getOwnPropertyDescriptor(CP, 'width'), H = Object.getOwnPropertyDescriptor(CP, 'height');
  const native = { getContext: CP.getContext, setTransform: XP.setTransform, resetTransform: XP.resetTransform, drawImage: XP.drawImage, putImageData: XP.putImageData, createPattern: XP.createPattern };
  const reg = new WeakMap(); // canvas -> { w, h } in authored units
  const px = (v) => Math.max(1, Math.round(v * S));
  const base = (ctx) => native.setTransform.call(ctx, S, 0, 0, S, 0, 0);

  for (const [name, d] of [['width', W], ['height', H]]) {
    const key = name === 'width' ? 'w' : 'h';
    Object.defineProperty(CP, name, {
      configurable: true, enumerable: true,
      get() { const r = reg.get(this); return r ? r[key] : d.get.call(this); },
      set(v) {
        const r = reg.get(this);
        if (!r) return d.set.call(this, v);
        r[key] = Math.max(0, Math.floor(+v || 0));
        d.set.call(this, px(r[key]));
        base(r.ctx); // resizing resets the context
      },
    });
  }
  CP.getContext = function (type, opts) {
    const ctx = native.getContext.call(this, type, opts);
    if (type === '2d' && ctx && !reg.has(this)) {
      const r = { w: W.get.call(this), h: H.get.call(this), ctx };
      W.set.call(this, px(r.w)); H.set.call(this, px(r.h));
      reg.set(this, r);
      base(ctx);
    }
    return ctx;
  };
  XP.setTransform = function (a, b, c, d, e, f) {
    if (!reg.has(this.canvas)) return arguments.length ? native.setTransform.apply(this, arguments) : native.setTransform.call(this);
    if (a === undefined) return base(this);
    if (typeof a === 'object') { const m = a; a = m.a ?? m.m11 ?? 1; b = m.b ?? m.m12 ?? 0; c = m.c ?? m.m21 ?? 0; d = m.d ?? m.m22 ?? 1; e = m.e ?? m.m41 ?? 0; f = m.f ?? m.m42 ?? 0; }
    return native.setTransform.call(this, a * S, b * S, c * S, d * S, e * S, f * S);
  };
  XP.resetTransform = function () { return reg.has(this.canvas) ? base(this) : native.resetTransform.call(this); };
  XP.drawImage = function (img, ...a) {
    const r = reg.get(img);
    if (!r) return native.drawImage.call(this, img, ...a);
    if (a.length === 2) return native.drawImage.call(this, img, a[0], a[1], r.w, r.h);
    if (a.length === 8) return native.drawImage.call(this, img, a[0] * S, a[1] * S, a[2] * S, a[3] * S, a[4], a[5], a[6], a[7]);
    return native.drawImage.call(this, img, ...a);
  };
  XP.createPattern = function (img, rep) {
    const p = native.createPattern.call(this, img, rep);
    if (p && reg.has(img)) p.setTransform(new DOMMatrix([1 / S, 0, 0, 1 / S, 0, 0]));
    return p;
  };
  // Chrome rasters anything inside a perspective transform at plain layer resolution and magnifies it when the
  // camera pushes in. Lay the element out k times larger and scale it back outside, so it keeps k times the
  // texels. The picture is identical; only sharper.
  window.__filmDense = (el, k) => {
    const outer = document.createElement('div');
    outer.style.cssText = `position:absolute;left:0;top:0;width:${1920 * k}px;height:${1080 * k}px;transform:scale(${1 / k});transform-origin:0 0`;
    el.replaceWith(outer); outer.append(el);
    Object.assign(el.style, { zoom: String(k), left: '0', top: '0', right: 'auto', bottom: 'auto', width: '1920px', height: '1080px' });
  };
  // ImageData is authored one value per unit: place it through an unscaled canvas so it fills the same area.
  XP.putImageData = function (im, x, y) {
    if (!reg.has(this.canvas) || arguments.length > 3) return native.putImageData.apply(this, arguments);
    const t = document.createElement('canvas');
    W.set.call(t, im.width); H.set.call(t, im.height);
    native.putImageData.call(native.getContext.call(t, '2d'), im, 0, 0);
    this.save();
    base(this);
    this.globalAlpha = 1; this.globalCompositeOperation = 'source-over'; this.imageSmoothingQuality = 'high';
    this.clearRect(x, y, im.width, im.height);
    native.drawImage.call(this, t, x, y);
    this.restore();
  };
})();
