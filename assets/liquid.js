// Tech N Tweaks liquid background. Original code, no libraries.
// Bundles of fine strands ride on a few stacked, slowly drifting currents. The pointer runs
// over a small simulated water surface, and the strands bend through the ripples it leaves.
(() => {
  const canvas = document.getElementById('liquid');
  const gl = canvas && canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'low-power' });
  if (!gl) return; // the CSS background image stays in place

  const VERT = `#version 300 es
  void main() { vec2 v = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(v * 2. - 1., 0, 1); }`;

  const FRAG = `#version 300 es
  precision highp float;
  out vec4 color;
  uniform vec2 size;      // drawing buffer, px
  uniform float px;       // drawing buffer px per CSS px
  uniform float time, scroll, level, unfold;
  uniform sampler2D drift; // CSS px each point is bent by the ripples
  uniform float cell;      // CSS px per simulation cell

  float hash(float n) { return fract(sin(n * 91.345) * 4375.545); }
  float wave(float x, float n) { // smooth 1D noise, 0 to 1
    float i = floor(x), f = x - i;
    return mix(hash(i + n * 17.), hash(i + 1. + n * 17.), f * f * (3. - 2. * f));
  }
  vec2 bent(vec2 q) { // smooth (cubic B-spline) read, so strands stay free of grid kinks
    vec2 n = vec2(textureSize(drift, 0)), g = q / cell - .5, f = fract(g), i = g - f + .5;
    vec2 a = (1. - f) * (1. - f) * (1. - f) / 6., d = f * f * f / 6.;
    vec2 b = (4. - 6. * f * f + 3. * f * f * f) / 6., lo = a + b, hi = 1. - lo;
    vec2 s = (i - 1. + b / lo) / n, t = (i + 1. + d / hi) / n;
    return (texture(drift, s).xy * lo.x + texture(drift, vec2(t.x, s.y)).xy * hi.x) * lo.y
         + (texture(drift, vec2(s.x, t.y)).xy * lo.x + texture(drift, t).xy * hi.x) * hi.y;
  }
  // One current: slides everything along a direction, by an amount that waves across it. Sliding never
  // squeezes, tears or closes anything up, so the strands stay long and whole however many are stacked.
  vec2 current(vec2 p, float angle, float reach, float tight, float speed) {
    vec2 along = vec2(cos(angle), sin(angle));
    float across = dot(p, vec2(-along.y, along.x));
    return p + along * reach * unfold * sin(across * tight + time * speed + angle * 5.);
  }
  vec3 dye(float h) { // blue, violet, magenta, gold, teal, blue
    h = fract(h) * 6.;
    vec3 c[7] = vec3[7](vec3(.10,.45,1.), vec3(.42,.20,1.), vec3(.92,.12,.86), vec3(.95,.74,.16),
                        vec3(.08,.72,.76), vec3(.12,.62,.95), vec3(.10,.45,1.));
    int i = int(h);
    return mix(c[i], c[i + 1], smoothstep(.25, .75, h - float(i)));
  }

  void main() {
    vec2 css = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) / px;
    float unit = clamp(max(size.x, size.y) / px, 700., 1700.) * .5;
    vec2 p = (css - bent(css) + vec2(0, scroll * .35)) / unit;

    p = current(p, 1.15, .42, 1.9, .21);
    p = current(p, 2.75, .34, 2.6, -.26);
    p = current(p, .35, .30, 3.1, .23);
    p = current(p, 1.95, .17, 4.3, -.31);
    p = current(p, 2.45, .08, 7.1, .37);

    float across = p.y * 2.1 + p.x * .4 + time * .010, along = p.x;
    float thin = length(vec2(dFdx(across), dFdy(across))); // change per pixel
    vec3 lit = vec3(0);
    for (float b = -1.; b <= 1.; b++) { // the bundle here and its neighbours
      float id = floor(across) + b, v = across - id - .5 - .3 * (hash(id * 5.3) - .5);
      float wide = .07 + .10 * hash(id * 3.1);
      if (abs(v) > wide * 2.2) continue;
      for (float k = 0.; k < 14.; k++) {
        float n = id * 23. + k, r = hash(n + 2.7);
        float at = (k / 13. - .5 + (hash(n) - .5) * .12) * 2. * wide;
        float core = mix(.0012, .0030, r * r); // natural width
        float w = clamp(core, thin * .7, thin * px * 1.1); // a hairline, but never thinner than the screen can draw
        if (abs(v - at) > .01 + w * 3.2) continue; // too far away to show
        float d = (v - at - .02 * (wave(along * 1.3, n + 5.) - .5)) / w;
        float ink = exp(-d * d) * min(core / w, 1.) * (.30 + 1.5 * r * r * r) * smoothstep(.15, .8, wave(along * 1.5 + n, n));
        lit += ink * (dye(id * .37 + k * .05 + .12 * wave(along * .7, id) + time * .004) + .16 * r * r * r);
      }
      lit += dye(id * .37 + .3) * .022 * exp(-v * v / (wide * wide));
    }
    lit = 1. - exp(-lit * 2.1);
    float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5) / 255.;
    color = vec4(vec3(.018, .020, .042) + lit * level + dither, 1);
  }`;

  // The water surface, on a coarse grid with row 0 at the top of the screen: x is height, y is how fast it is rising.
  const WATER = `#version 300 es
  precision highp float;
  out vec4 next;
  uniform sampler2D pond;
  uniform float cell, dt, press;
  uniform vec2 slide, from, to;
  vec2 near(float x, float y) { return texture(pond, (gl_FragCoord.xy + vec2(x, y) - slide / cell) / vec2(textureSize(pond, 0))).xy; }
  `;
  const STEPS = {
    ripple: `void main() {
      vec2 here = near(0., 0.), q = gl_FragCoord.xy * cell - from, e = to - from;
      vec2 pull = (near(1., 0.) + near(-1., 0.) + near(0., 1.) + near(0., -1.) - 4. * here) / (cell * cell);
      float d = length(q - e * clamp(dot(q, e) / max(dot(e, e), 1e-4), 0., 1.)) / 27.;
      // Waves travel at 135 CSS px per second. The second term is thickness: it wears out the finest ripples first.
      float rise = here.y + (pull.x * 135. * 135. + pull.y * 90.) * dt + press * exp(-d * d);
      rise *= exp(-dt / 2.4);
      next = vec4((here.x + rise * dt) * exp(-dt / 2.4), rise, 0, 1);
    }`,
    slope: `void main() { // strands bend along the slope of the surface, up to 14 px
      vec2 g = vec2(near(1., 0.).x - near(-1., 0.).x, near(0., 1.).x - near(0., -1.).x) / (2. * cell);
      // Where waves pile up, ease off before a strand would fold over itself.
      float mid = 2. * near(0., 0.).x, twist = near(1., 1.).x - near(-1., 1.).x - near(1., -1.).x + near(-1., -1.).x;
      float sharp = length(vec3(near(1., 0.).x + near(-1., 0.).x - mid, near(0., 1.).x + near(0., -1.).x - mid, twist * .35)) / (cell * cell);
      next = vec4(g / sqrt(1. + dot(g, g) / (14. * 14.) + sharp * sharp * 1.7), 0, 1);
    }`,
  };

  const build = frag => {
    const program = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(program, s);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    const u = { program };
    for (let i = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i--;) {
      const { name } = gl.getActiveUniform(program, i);
      u[name] = gl.getUniformLocation(program, name);
    }
    return u;
  };
  const u = build(FRAG);
  if (!u) return;
  const steps = {};
  for (const name in STEPS) steps[name] = build(WATER + STEPS[name]);
  const floats = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
  const canStir = floats && Object.values(steps).every(Boolean);

  let cell = 4, cols = 1, rows = 1, grid = {};
  const layer = () => {
    const tex = gl.createTexture(), fb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG16F, cols, rows);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    if (canStir) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    }
    return { tex, fb };
  };
  const bind = (unit, tex) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); };
  const run = (name, into, set) => {
    const p = steps[name];
    gl.useProgram(p.program);
    gl.uniform1i(p.pond, 0); gl.uniform1f(p.cell, cell);
    set(p);
    bind(0, grid.pond.tex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, grid[into].fb);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const mark = document.querySelector('[data-liquid-mark]');
  const dim = parseFloat(document.body.dataset.liquid || '.42'); // brightness behind text
  const hand = { x: 0, y: 0, toX: 0, toY: 0, on: false }; // eased pointer, and where it is heading
  let calm = 99, spare = 0, travel = 0, scrolled = scrollY, held = still.matches;
  let quality = Math.min(devicePixelRatio || 1, 1.5), queued = false, last = 0, slow = 0;
  const born = performance.now(), clock = (Date.now() - born) / 1000 % 9000;

  const resize = () => {
    const w = Math.round(innerWidth * quality), h = Math.round(canvas.clientHeight * quality);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const wide = innerWidth, tall = canvas.clientHeight, c = Math.max(4, wide / 400);
    if (cols === Math.ceil(wide / c) && rows === Math.ceil(tall / c) && grid.drift) return;
    cell = c; cols = Math.ceil(wide / c); rows = Math.ceil(tall / c);
    for (const l of Object.values(grid)) { gl.deleteTexture(l.tex); gl.deleteFramebuffer(l.fb); }
    grid = {};
    for (const n of ['pond', 'pondSpare', 'drift']) grid[n] = layer();
  };

  const stir = time => {
    const slide = [0, (scrolled - scrollY) * .35], dt = 1 / 120; // fixed steps, so every screen ripples alike
    scrolled = scrollY;
    if ((calm += time) > 8) { hand.x = hand.toX; hand.y = hand.toY; return; } // everything has settled
    gl.viewport(0, 0, cols, rows);
    for (spare += time; spare >= dt; spare -= dt) {
      const from = [hand.x, hand.y], ease = 1 - Math.exp(-dt / .03);
      hand.x += (hand.toX - hand.x) * ease; hand.y += (hand.toY - hand.y) * ease;
      const moved = Math.hypot(hand.x - from[0], hand.y - from[1]);
      travel += moved;
      run('ripple', 'pondSpare', p => {
        gl.uniform1f(p.dt, dt); gl.uniform2fv(p.slide, slide);
        gl.uniform2fv(p.from, from); gl.uniform2f(p.to, hand.x, hand.y);
        gl.uniform1f(p.press, 10500 * Math.min(moved / 27., 1) * Math.sin(travel * 2 * Math.PI / 92.)); // push, pull, push
      });
      [grid.pond, grid.pondSpare] = [grid.pondSpare, grid.pond];
      slide[1] = 0;
    }
    run('slope', 'drift', p => gl.uniform2f(p.slide, 0, 0));
  };

  const draw = now => {
    queued = false;
    if (gl.isContextLost()) return; // leaves the CSS fallback image showing
    const gap = now - last;
    last = now;
    // Lower the resolution on devices that cannot keep up.
    if (!still.matches && gap > 36 && gap < 200) { if (++slow > 40 && quality > .75) { quality = Math.max(.75, quality - .25); slow = 0; } }
    else if (slow > 0) slow--;
    if (held !== still.matches) { held = still.matches; lift(); cols = 0; } // start again from calm water
    resize();

    const age = still.matches ? 1 : Math.min((now - born) / 2200, 1), ease = 1 - (1 - age) ** 3;
    if (canStir && !still.matches) stir(Math.min(Math.max(gap, 4), 34) / 1000);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(u.program);
    bind(0, grid.drift.tex);
    const hero = mark ? Math.max(0, 1 - scrollY / (innerHeight * .75)) : 0;
    gl.uniform2f(u.size, canvas.width, canvas.height);
    gl.uniform1f(u.px, quality);
    gl.uniform1f(u.time, still.matches ? 60 : clock + now / 1000); // clock time, so pages line up
    gl.uniform1f(u.scroll, scrollY);
    gl.uniform1f(u.level, (dim + (1 - dim) * hero) * (.25 + .75 * ease));
    gl.uniform1f(u.unfold, .55 + .45 * ease);
    gl.uniform1f(u.cell, cell);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    canvas.classList.add('on');
    if (!still.matches) queue();
  };
  const queue = () => { if (!queued && !document.hidden) { queued = true; requestAnimationFrame(draw); } };

  const lead = e => {
    hand.toX = e.clientX; hand.toY = e.clientY;
    if (!hand.on) { hand.x = hand.toX; hand.y = hand.toY; hand.on = true; } // arrive without a streak
    calm = 0;
  };
  addEventListener('pointermove', e => { if (e.pointerType !== 'touch') lead(e); }, { passive: true });
  addEventListener('touchmove', e => lead(e.touches[0]), { passive: true }); // keeps coming while the page scrolls
  const lift = () => { hand.on = false; };
  document.documentElement.addEventListener('pointerleave', lift);
  addEventListener('touchend', lift);
  addEventListener('touchcancel', lift);
  addEventListener('resize', queue);
  addEventListener('scroll', queue, { passive: true });
  document.addEventListener('visibilitychange', () => { lift(); last = performance.now(); queue(); });
  still.addEventListener('change', queue);
  canvas.addEventListener('webglcontextlost', () => canvas.classList.remove('on'));
  queue();
})();
