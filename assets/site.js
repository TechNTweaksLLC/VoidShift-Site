// Tech N Tweaks page motion. Original code, no libraries.
// 1. The index that opens from the menu button.
// 2. Pictures marked data-pour arrive as liquid strands and settle. The logo melts as you scroll away from it.
(() => {
  const root = document.documentElement;

  const index = document.getElementById('index'), menu = document.querySelector('.menu');
  if (index.showModal) {
    menu.hidden = false;
    menu.addEventListener('click', () => index.showModal());
    index.addEventListener('click', e => {
      const a = e.target.closest('a');
      if (e.target.closest('button') || (a && a.pathname === location.pathname)) index.close();
    });
    addEventListener('pagehide', () => index.close());
  }

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const plain = () => root.classList.remove('pour'); // every picture simply shows
  if (still.matches || !('IntersectionObserver' in window)) return plain();

  const VERT = `#version 300 es
  void main() { vec2 v = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(v * 2. - 1., 0, 1); }`;
  const FRAG = `#version 300 es
  precision highp float;
  out vec4 color;
  uniform sampler2D pic;
  uniform vec2 pane, box; // the canvas and the picture inside it, px
  uniform float melt, time, corner; // melt: 0 is the clean picture, 1 is gone

  float hash(float n) { return fract(sin(n * 91.345) * 4375.545); }
  float wave(float x, float n) {
    float i = floor(x), f = x - i;
    return mix(hash(i + n * 17.), hash(i + 1. + n * 17.), f * f * (3. - 2. * f));
  }
  // The same sliding currents that carry the background strands.
  vec2 current(vec2 p, float angle, float reach, float tight, float speed) {
    vec2 along = vec2(cos(angle), sin(angle));
    return p + along * reach * melt * sin(dot(p, vec2(-along.y, along.x)) * tight + time * speed + angle * 5.);
  }
  void main() {
    vec2 at = gl_FragCoord.xy - .5 * pane;
    vec2 p = vec2(at.x, -at.y) / box.x, half_ = .5 * vec2(1, box.y / box.x);
    p = current(p, .35, .34, 3.4, .9);
    p = current(p, 1.75, .20, 5.2, -1.1);
    p = current(p, 2.70, .12, 9.0, 1.3);

    // Pull the picture into long strands, each reaching a different distance.
    vec2 along = vec2(.940, .342), side = vec2(-.342, .940);
    float s = dot(p, along), t = dot(p, side);
    float strand = .6 * wave(t * 13., 3.) + .4 * wave(t * 47., 8.);
    float pull = smoothstep(0., .9, melt);
    vec2 q = along * mix(s, s * .10 + (strand - .5) * .5, pull) + side * t;

    vec2 edge = abs(p) - half_ + corner;
    float out_ = (length(max(edge, 0.)) + min(max(edge.x, edge.y), 0.) - corner) * box.x; // px outside the picture
    float ink = 1. - smoothstep(-.5, .5 + 60. * melt, out_);
    float full = melt * 1.35 - .2; // strands fill in one after another
    ink *= smoothstep(full - .12, full + .12, strand + .25 * wave(s * 2.5 - time * .6, floor(t * 13.)) - .1);
    vec2 rim = smoothstep(vec2(0), vec2(.08), .5 - abs(at) / pane);
    ink *= mix(1., rim.x * rim.y, min(melt * 20., 1.));
    color = texture(pic, clamp(q, -half_, half_) / (2. * half_) + .5, -.6) * ink;
  }`;

  // Each picture draws straight to its own canvas. Copying frames out of a shared one stalls Safari.
  const surface = pane => {
    const gl = pane.getContext('webgl2', { antialias: false, powerPreference: 'low-power' });
    if (!gl) return null;
    const program = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(program, s);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    return { gl, at: Object.fromEntries(['pane', 'box', 'melt', 'time', 'corner'].map(n => [n, gl.getUniformLocation(program, n)])) };
  };

  const mark = document.querySelector('[data-liquid-mark]'), live = new Map();
  let queued = false;

  const free = ({ gl }) => gl.getExtension('WEBGL_lose_context')?.loseContext(); // browsers allow only a few at once

  const start = async img => {
    try { await img.decode(); } catch { img.classList.add('dry'); return; }
    if (!root.classList.contains('pour')) return;
    if (live.size > 5) { img.classList.add('dry'); return; } // Android allows 8 surfaces, background included
    const pane = document.createElement('canvas'), made = surface(pane);
    if (!made) return stop();
    const { gl, at } = made;
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    pane.className = 'pane';
    pane.setAttribute('aria-hidden', 'true');
    pane.addEventListener('webglcontextlost', () => { if (live.get(img)?.pane === pane) stop(); });
    live.set(img, { pane, gl, at, born: performance.now(), left: 0 });
    queue();
  };

  const paint = (img, { pane, gl, at }, melt, now) => {
    const r = img.getBoundingClientRect(), o = img.offsetParent.getBoundingClientRect();
    const mx = r.width * .3, my = r.width * .22; // room for strands to spill
    if (r.bottom + my < 0 || r.top - my > innerHeight) return; // out of sight
    const k = Math.min(devicePixelRatio || 1, 2, Math.max(img.naturalWidth / r.width, 1)); // no sharper than the file
    const w = Math.round((r.width + 2 * mx) * k), h = Math.round((r.height + 2 * my) * k);
    if (pane.width !== w || pane.height !== h) { pane.width = w; pane.height = h; }
    pane.style.cssText = `left:${r.left - o.left - mx}px;top:${r.top - o.top - my}px;width:${r.width + 2 * mx}px;height:${r.height + 2 * my}px`;
    gl.viewport(0, 0, w, h);
    gl.uniform2f(at.pane, w, h);
    gl.uniform2f(at.box, r.width * k, r.height * k);
    gl.uniform1f(at.melt, melt);
    gl.uniform1f(at.time, now / 1000 % 900);
    gl.uniform1f(at.corner, parseFloat(getComputedStyle(img).borderTopLeftRadius) / 100 || 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!pane.isConnected) img.offsetParent.append(pane);
  };

  const draw = now => {
    queued = false;
    let busy = false;
    for (const [img, it] of live) {
      const age = Math.min(Math.max(now - it.born, 0) / 1900, 1);
      let melt = (1 - age) ** 2.6;
      if (it.left) melt = Math.min((now - it.left) / 420, 1);
      if (img === mark) melt = Math.max(melt, Math.min(Math.max(scrollY / innerHeight - .04, 0) / .75, 1));
      img.classList.toggle('dry', !melt);
      if (melt) { paint(img, it, melt, now); busy ||= age < 1 || melt < 1; continue; }
      it.pane.remove();
      if (img !== mark) { live.delete(img); free(it); }
    }
    if (busy) queue();
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };

  const seen = new IntersectionObserver(list => {
    for (const { isIntersecting, target } of list) if (isIntersecting) { seen.unobserve(target); start(target); }
  }, { threshold: .15 });
  for (const img of document.querySelectorAll('[data-pour]')) seen.observe(img);
  addEventListener('scroll', () => { if (live.size) queue(); }, { passive: true });

  const stop = () => {
    plain();
    seen.disconnect();
    const all = [...live.values()];
    live.clear();
    for (const it of all) { it.pane.remove(); free(it); }
  };
  still.addEventListener('change', stop);

  // The ring at the end of a page melts before the next page opens.
  const next = document.querySelector('.next');
  if (next) {
    const ring = next.querySelector('img');
    next.addEventListener('click', async e => {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !root.classList.contains('pour')) return;
      e.preventDefault();
      if (!live.has(ring)) await start(ring);
      if (live.has(ring)) live.get(ring).left = performance.now();
      setTimeout(() => { location.href = next.href; }, 420);
    });
    addEventListener('pageshow', e => { // back again: whole once more
      if (!e.persisted || !live.has(ring)) return;
      const it = live.get(ring);
      it.left = 0; it.born = performance.now();
      queue();
    });
  }
})();
