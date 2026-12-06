(() => {
  "use strict";

  const canvas = document.querySelector("canvas");
  const pianoScene = canvas.dataset.scene === "early-summer";
  const snowScene = canvas.dataset.scene === "snow";
  const windowScene = canvas.dataset.scene === "window" || snowScene;
  const seasonalScene = pianoScene || windowScene;
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
  });
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const loopSeconds = 96;
  const turn = 2 * Math.PI;
  const glyphs = " .,:;!+=*ox%#&@";
  const glyphWidth = 32;
  const glyphHeight = 48;

  const vertexSource = `#version 300 es
    void main() {
      // One full-viewport triangle.
      vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
    }
  `;

  const sampleSource = `#version 300 es
    #define PIANO_SCENE ${pianoScene ? 1 : 0}
    #define WINDOW_SCENE ${windowScene ? 1 : 0}
    #define SNOW_SCENE ${snowScene ? 1 : 0}
    #define SEASONAL_SCENE ${seasonalScene ? 1 : 0}
    precision highp float;
    uniform sampler2D photograph;
    uniform vec2 grid;
    uniform vec2 cropScale;
    uniform vec2 cropCenter;
    uniform vec2 sourceStep;
    uniform float phase;
    uniform float motionScale;
    #if SEASONAL_SCENE
    uniform sampler2D garden;
    uniform bool seasonsAvailable;
    #endif
    out vec4 cell;

    float influence(vec2 p, vec2 center, vec2 radius) {
      vec2 distance = (p - center) / radius;
      return exp(-dot(distance, distance) * 1.8);
    }

    vec2 fingertips(vec2 p, vec2 center, vec2 reach, vec2 direction, float beat) {
      vec2 local = (p - center) / reach;
      // Neighboring digits take slightly different phases as they press and lift.
      float across = dot(local, vec2(-direction.y, direction.x));
      float envelope = exp(-dot(local, local) * 2.1);
      float flex = sin(beat + across * 2.4) + 0.22 * sin(beat * 2.0 + across * 3.1);
      return direction * (envelope * 0.0056 * flex);
    }

    vec2 displacement(vec2 p, float t) {
      #if WINDOW_SCENE
      return vec2(0.0);
      #elif PIANO_SCENE
      float leftHand = t * 34.0 + 0.45 * sin(t * 3.0);
      float rightHand = t * 47.0 + 0.63 * sin(t * 5.0 + 0.8);
      vec2 left = fingertips(p, vec2(0.373, 0.792), vec2(0.038, 0.050),
        vec2(0.17, 0.99), leftHand);
      vec2 right = fingertips(p, vec2(0.482, 0.910), vec2(0.043, 0.060),
        vec2(0.21, 0.98), rightHand + 1.9);
      return (left + right) * motionScale;
      #else
      // Centers are fingertip positions in the source photograph, in top-left UV.
      float pianoBeat = t * 23.0 + 0.25 * sin(t * 3.0);
      vec2 piano = fingertips(p, vec2(0.299, 0.776), vec2(0.026, 0.030),
        vec2(0.15, 0.99), pianoBeat);
      piano += fingertips(p, vec2(0.333, 0.818), vec2(0.026, 0.033),
        vec2(0.12, 0.99), pianoBeat + 2.4);

      float bassBeat = t * 17.0 + 0.24 * sin(t * 2.0);
      vec2 bass = fingertips(p, vec2(0.338, 0.396), vec2(0.017, 0.032),
        vec2(0.65, 0.76), bassBeat + 1.1);
      bass += fingertips(p, vec2(0.357, 0.612), vec2(0.018, 0.033),
        vec2(-0.94, 0.34), bassBeat - 1.6);

      float saxBeat = t * 19.0 + 0.34 * sin(t * 4.0);
      vec2 sax = fingertips(p, vec2(0.606, 0.573), vec2(0.019, 0.035),
        vec2(-0.89, 0.46), saxBeat + 0.6);
      sax += fingertips(p, vec2(0.560, 0.713), vec2(0.021, 0.044),
        vec2(0.84, 0.54), saxBeat + 2.8);

      float drumBeat = t * 20.0 + 0.17 * sin(t * 3.0);
      vec2 drums = fingertips(p, vec2(0.725, 0.657), vec2(0.023, 0.036),
        vec2(0.38, -0.92), drumBeat);

      return (piano + bass + sax + drums) * motionScale;
      #endif
    }

    float luminance(vec2 uv) {
      return dot(texture(photograph, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
    }

    float smokeSeed(vec2 point) {
      // Periodic vertically so upward advection can wrap without a cut.
      point.y = mod(point.y, 48.0);
      vec3 q = fract(point.xyx * 0.1031);
      q += dot(q, q.yzx + 33.33);
      return fract((q.x + q.y) * q.z);
    }

    float smokeNoise(vec2 point) {
      vec2 corner = floor(point);
      vec2 f = smoothstep(vec2(0.0), vec2(1.0), fract(point));
      float lower = mix(smokeSeed(corner), smokeSeed(corner + vec2(1, 0)), f.x);
      float upper = mix(smokeSeed(corner + vec2(0, 1)), smokeSeed(corner + 1.0), f.x);
      return mix(lower, upper, f.y);
    }

    #if SEASONAL_SCENE
    #if WINDOW_SCENE
    const vec2 glassTopLeft = vec2(0.112, 0.088);
    const vec2 glassBottomRight = vec2(0.887, 0.905);
    #else
    const vec2 glassTopLeft = vec2(0.053, 0.059);
    const vec2 glassBottomRight = vec2(0.950, 0.543);
    #endif

    float windowMask(vec2 p) {
      vec2 feather = vec2(0.005, 0.008);
      vec2 enter = smoothstep(glassTopLeft, glassTopLeft + feather, p);
      vec2 leave = 1.0 - smoothstep(glassBottomRight - feather, glassBottomRight, p);
      return enter.x * enter.y * leave.x * leave.y;
    }

    vec2 windowCoordinates(vec2 p) {
      return clamp((p - glassTopLeft) / (glassBottomRight - glassTopLeft), 0.0, 1.0);
    }

    float seasonTime() {
      return phase * (4.0 / 6.28318530718);
    }

    float gardenLuminance(vec2 uv) {
      return dot(texture(garden, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
    }

    float gardenTone(vec2 view, int season) {
      // Atlas order is spring, summer, autumn and winter, in reading order.
      vec2 tile = vec2(float(season % 2), float(season / 2));
      #if WINDOW_SCENE
      vec2 inside = mix(vec2(0.032, 0.018), vec2(0.968, 0.982), view);
      #else
      vec2 inside = mix(vec2(0.018, 0.07), vec2(0.982, 0.94), view);
      #endif
      vec2 uv = (tile + inside) * 0.5;
      vec2 dx = vec2(0.0018, 0.0);
      vec2 dy = vec2(0.0, 0.0032);
      float center = gardenLuminance(uv);
      float neighborhood = (gardenLuminance(uv - dx) + gardenLuminance(uv + dx)
        + gardenLuminance(uv - dy) + gardenLuminance(uv + dy)) * 0.25;
      return clamp(center + clamp(center - neighborhood, -0.15, 0.15) * 0.32, 0.0, 1.0);
    }

    #if SNOW_SCENE
    float snowTime() {
      return fract(phase / 6.28318530718 + 0.025);
    }

    float snowCover(vec2 view) {
      float time = snowTime();
      float added = smoothstep(0.021, 0.47, time);
      float melted = smoothstep(0.54, 0.945, time);
      float depth = added * (1.0 - melted);

      // Differently exposed patches gather and lose snow at distinct rates.
      float patches = smokeNoise(view * vec2(8.0, 6.0)) - 0.5;
      float terrain = smokeNoise(view * vec2(22.0, 14.0)) - 0.5;
      float variation = patches * 0.25 + terrain * 0.13;
      return clamp(depth + variation * 4.0 * depth * (1.0 - depth), 0.0, 1.0);
    }

    float snowflakes(vec2 view, float columns, float lanes, float crossings, float size) {
      // Modulo on the falling axis makes the snowfall itself repeat at the seam.
      vec2 flow = vec2(view.x * columns, view.y * lanes - phase / 6.28318530718 * crossings);
      vec2 key = vec2(floor(flow.x), mod(floor(flow.y), crossings));
      float seed = smokeSeed(key + vec2(columns, 3.0));
      vec2 position = mix(vec2(0.19), vec2(0.81), vec2(
        smokeSeed(key + vec2(9.1, 1.0)), smokeSeed(key + vec2(16.7, 19.0))
      ));
      position.x += 0.13 * sin(phase * 7.0 + seed * 40.0 + view.y * 4.0);
      vec2 delta = (fract(flow) - position) / vec2(columns, lanes);
      delta.x *= 1.6;
      float flake = 1.0 - smoothstep(size * 0.21, size, length(delta));
      return flake * smoothstep(0.24, 0.79, seed);
    }
    #endif

    float seasonalWindow(vec2 p, float photographDetail, float glass) {
      float windowArea = windowMask(p);
      if (!seasonsAvailable || windowArea < 0.005) return photographDetail;

      vec2 view = windowCoordinates(p);
      #if SNOW_SCENE
      float stage = snowCover(view) * 3.0;
      int step = int(floor(stage));
      float blend = smoothstep(0.06, 0.94, fract(stage));
      float landscape = gardenTone(view, step);
      if (blend > 0.0) landscape = mix(landscape, gardenTone(view, min(step + 1, 3)), blend);
      #else
      float timeline = seasonTime();
      int season = int(floor(timeline)) % 4;
      float offset = (smokeNoise(view * vec2(9.0, 4.0)) - 0.5) * 0.12;
      float fade = smoothstep(0.69 + offset, 0.93 + offset, fract(timeline));
      float landscape = gardenTone(view, season);
      if (fade > 0.0) landscape = mix(landscape, gardenTone(view, (season + 1) % 4), fade);
      #endif
      #if WINDOW_SCENE
      float outdoor = pow(landscape, 0.92) * 0.88;
      return mix(photographDetail, outdoor, windowArea);
      #else
      float outdoor = pow(landscape, 1.03) * 0.82 + max(0.0, glass) * 0.18;
      return mix(photographDetail, outdoor, windowArea * 0.985);
      #endif
    }

    float atmosphere(vec2 p, float base) {
      float windowArea = windowMask(p);
      if (windowArea < 0.005) return 0.0;

      #if SNOW_SCENE
      float time = snowTime();
      float snowfall = smoothstep(0.0, 0.049, time)
        * (1.0 - smoothstep(0.39, 0.52, time));
      if (snowfall <= 0.0) return 0.0;
      vec2 view = windowCoordinates(p);
      float distant = snowflakes(view, 66.0, 8.0, 31.0, 0.0044);
      float near = snowflakes(view, 37.0, 5.0, 44.0, 0.0072);
      return (distant * 0.39 + near * 0.59) * windowArea * snowfall
        * (1.0 - 0.29 * base) * motionScale;
      #else
      float slant = (p.x + p.y * 0.042) * 76.0;
      float seed = smokeSeed(vec2(floor(slant), 17.0));
      float cycles = 16.0 + floor(seed * 12.0);
      float clock = phase / 6.28318530718;
      float run = fract(p.y * 3.4 - clock * cycles + seed * 8.1);
      float strand = 1.0 - smoothstep(0.023, 0.19, abs(fract(slant) - seed));
      float streak = smoothstep(0.04, 0.09, run) * (1.0 - smoothstep(0.14, 0.28, run));
      float water = strand * streak * smoothstep(0.64, 0.94, seed);
      float reflected = smokeNoise(vec2(p.x * 15.0, p.y * 9.0 + clock * 48.0));
      #if WINDOW_SCENE
      float rain = 1.0 - smoothstep(0.28, 0.70, abs(seasonTime() - 1.43));
      #else
      float rain = 0.4 + 0.6 * (1.0 - smoothstep(0.15, 1.0, abs(seasonTime() - 1.45)));
      #endif
      float sheen = water * 0.22 * rain + smoothstep(0.57, 0.93, reflected) * 0.042;
      return sheen * windowArea * (1.0 - smoothstep(0.40, 0.79, base)) * motionScale;
      #endif
    }

    float exposure(vec2 p) {
      #if WINDOW_SCENE
      return 1.0 + 0.22 * (1.0 - windowMask(p));
      #else
      float hands = influence(p, vec2(0.36, 0.84), vec2(0.20, 0.16));
      return 1.0 + 0.16 * hands;
      #endif
    }
    #else
    float smokePlume(vec2 p, vec2 center, vec2 size, float lean, float seed, float stretch) {
      float x = p.x - center.x + (p.y - center.y) * lean;
      float shaft = influence(vec2(x, p.y), vec2(0.0, center.y), size);
      if (shaft < 0.008) return 0.0;
      float rise = phase * (48.0 / 6.28318530718);
      vec2 flow = vec2(x * 36.0 + seed, p.y * stretch + rise + seed);
      float roll = smokeNoise(flow * vec2(0.46, 1.0) + vec2(2.7, 11.3));
      flow.x += (roll - 0.5) * 2.8 + 0.48 * sin(phase * 9.0 + p.y * 17.0 + seed);
      float billows = smokeNoise(flow);
      float wisps = smokeNoise(flow * 2.0 + vec2(7.3, 14.2));
      return shaft * smoothstep(0.31, 0.77, billows * 0.76 + wisps * 0.24);
    }

    float atmosphere(vec2 p, float base) {
      if (p.y < 0.09 || p.y > 0.53) return 0.0;
      float fog = smokePlume(p, vec2(0.175, 0.326), vec2(0.069, 0.14), -0.23, 3.1, 13.0) * 0.19;
      fog += smokePlume(p, vec2(0.410, 0.361), vec2(0.077, 0.17), 0.23, 8.3, 17.0) * 0.26;
      fog += smokePlume(p, vec2(0.665, 0.286), vec2(0.056, 0.17), -0.24, 13.7, 13.7) * 0.20;
      fog += smokePlume(p, vec2(0.808, 0.370), vec2(0.084, 0.18), 0.29, 20.4, 20.0) * 0.24;
      float taper = smoothstep(0.09, 0.19, p.y) * (1.0 - smoothstep(0.43, 0.53, p.y));
      float background = 1.0 - smoothstep(0.24, 0.49, base);
      return fog * taper * background * motionScale;
    }

    float exposure(vec2 p) {
      // Feathered exposure correction around the faces in this particular still.
      float faces = influence(p, vec2(0.237, 0.521), vec2(0.057, 0.092));
      faces += influence(p, vec2(0.291, 0.365), vec2(0.047, 0.080));
      faces += influence(p, vec2(0.582, 0.357), vec2(0.063, 0.094));
      faces += influence(p, vec2(0.750, 0.487), vec2(0.048, 0.082));
      return 1.0 + 0.31 * faces;
    }
    #endif

    void main() {
      vec2 uv = vec2(gl_FragCoord.x, grid.y - gl_FragCoord.y) / grid;
      vec2 p = (uv - 0.5) * cropScale + cropCenter;
      vec2 now = p - displacement(p, phase);
      vec2 dx = vec2(sourceStep.x, 0.0);
      vec2 dy = vec2(0.0, sourceStep.y);
      float center = luminance(now);
      float around = (luminance(now - dx) + luminance(now + dx)
        + luminance(now - dy) + luminance(now + dy)) * 0.25;
      // The cell footprint smooths fine grain. Restore bounded local contrast.
      float detail = center + clamp(center - around, -0.18, 0.18) * 0.34;
      #if SEASONAL_SCENE
      detail = seasonalWindow(p, detail, center - around);
      #endif

      // Closed-form history keeps the very first frame and loop seam identical.
      float recent = luminance(p - displacement(p, phase - 0.091));
      float older = luminance(p - displacement(p, phase - 0.205));
      float trail = max(0.0, recent - center) * 0.21
        + max(0.0, older - center) * 0.08;
      #if WINDOW_SCENE
      float light = 1.0;
      #else
      float light = 1.0 + 0.031 * sin(phase + p.x * 6.0 - p.y * 3.0);
      #endif
      #if SEASONAL_SCENE
      float haze = atmosphere(p, detail);
      #else
      float haze = atmosphere(p, center);
      #endif
      float shadow = smoothstep(0.024, 0.103, detail + haze);
      float exposed = detail * exposure(p) * light + trail + haze;
      float tone = pow(clamp((exposed - 0.026) * 1.33, 0.0, 1.0), 0.89) * shadow;
      float encoded = tone * 255.0;
      cell = vec4(floor(encoded) / 255.0, fract(encoded), 0.0, 1.0);
    }
  `;

  const drawSource = `#version 300 es
    precision highp float;
    uniform sampler2D cells;
    uniform sampler2D atlas;
    uniform vec2 resolution;
    uniform vec2 grid;
    out vec4 pixel;

    float glyph(float index, vec2 uv) {
      // Sample inside each atlas tile to keep its neighbors out of the footprint.
      vec2 tile = mix(vec2(0.5), vec2(${glyphWidth}.0, ${glyphHeight}.0) - 0.5, uv);
      return texture(atlas, vec2(
        (index + tile.x / ${glyphWidth}.0) / ${glyphs.length}.0,
        tile.y / ${glyphHeight}.0
      )).r;
    }

    void main() {
      vec2 position = gl_FragCoord.xy * grid / resolution;
      ivec2 address = ivec2(position);
      vec2 encoded = texelFetch(cells, address, 0).rg;
      float tone = encoded.r + encoded.g / 255.0;
      if (tone <= 0.0) {
        pixel = vec4(0.0, 0.0, 0.0, 1.0);
        return;
      }

      vec2 uv = fract(position);
      uv.y = 1.0 - uv.y;
      float level = pow(tone, 0.82) * ${glyphs.length - 1}.0;
      float low = floor(level);
      float high = min(low + 1.0, ${glyphs.length - 1}.0);
      // A fixed cell-dependent threshold softens transitions across the grid.
      float offset = (fract(dot(vec2(address), vec2(0.7548777, 0.5698403))) - 0.5) * 0.24;
      float fade = smoothstep(0.15 + offset, 0.85 + offset, fract(level));
      float ink = mix(glyph(low, uv), glyph(high, uv), fade);
      float gray = ink * pow(tone, 0.49);
      pixel = vec4(vec3(gray), 1.0);
    }
  `;

  function makeProgram(fragmentSource, uniformNames) {
    const program = gl.createProgram();
    const shaders = [
      [gl.VERTEX_SHADER, vertexSource],
      [gl.FRAGMENT_SHADER, fragmentSource],
    ];
    for (const [type, source] of shaders) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader));
      }
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program));
    }
    const uniforms = Object.fromEntries(uniformNames.map(
      (name) => [name, gl.getUniformLocation(program, name)],
    ));
    return { program, uniforms };
  }

  function makeTexture(filter, image) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (image) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    }
    return texture;
  }

  function makeGlyphAtlas() {
    const atlas = document.createElement("canvas");
    atlas.width = glyphs.length * glyphWidth;
    atlas.height = glyphHeight;
    const context = atlas.getContext("2d", { alpha: false, willReadFrequently: true });
    context.fillStyle = "#000";
    context.fillRect(0, 0, atlas.width, atlas.height);
    context.fillStyle = "#fff";
    context.font = '700 48px "Courier New", monospace';
    context.textAlign = "center";
    context.textBaseline = "alphabetic";

    // Measure the actual font and sort tiles by covered area on this device.
    const tiles = Array.from(glyphs, (char, index) => {
      const left = index * glyphWidth;
      context.save();
      context.beginPath();
      context.rect(left, 0, glyphWidth, glyphHeight);
      context.clip();
      context.fillText(char, left + glyphWidth / 2, glyphHeight - 11);
      context.restore();
      const tile = context.getImageData(left, 0, glyphWidth, glyphHeight);
      let coverage = 0;
      for (let i = 0; i < tile.data.length; i += 4) coverage += tile.data[i];
      return { tile, coverage };
    });
    tiles.sort((a, b) => a.coverage - b.coverage);
    tiles.forEach(({ tile }, index) => context.putImageData(tile, index * glyphWidth, 0));
    return atlas;
  }

  function createRenderer(image, seasonalImage) {
    const sample = makeProgram(sampleSource, [
      "photograph", "grid", "cropScale", "cropCenter", "sourceStep", "phase", "motionScale",
      "garden", "seasonsAvailable",
    ]);
    const draw = makeProgram(drawSource, ["cells", "atlas", "grid", "resolution"]);
    const photograph = makeTexture(gl.LINEAR, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    const garden = seasonalImage?.naturalWidth ? makeTexture(gl.LINEAR, seasonalImage) : null;
    const atlas = makeTexture(gl.LINEAR, makeGlyphAtlas());
    const cells = makeTexture(gl.NEAREST);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cells, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DITHER);
    const limits = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    const maxSide = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    let columns = 0;
    let rows = 0;

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const ratio = Math.min(devicePixelRatio || 1, limits[0] / rect.width,
        limits[1] / rect.height, maxSide / Math.max(rect.width, rect.height),
        5120 / rect.width, 2880 / rect.height);
      const width = Math.max(1, Math.round(rect.width * ratio));
      const height = Math.max(1, Math.round(rect.height * ratio));
      canvas.width = width;
      canvas.height = height;
      columns = Math.round(Math.max(350, Math.min(480, 350 + width / 38)));
      rows = Math.max(1, Math.round(columns * height / width * glyphWidth / glyphHeight));
      const imageAspect = image.naturalWidth / image.naturalHeight;
      const screenAspect = width / height;
      const cropX = Math.min(screenAspect / imageAspect, 1);
      const cropY = Math.min(imageAspect / screenAspect, 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, cells);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, columns, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

      gl.useProgram(sample.program);
      gl.uniform1i(sample.uniforms.photograph, 0);
      if (seasonalScene) {
        gl.uniform1i(sample.uniforms.garden, 2);
        gl.uniform1i(sample.uniforms.seasonsAvailable, garden ? 1 : 0);
      }
      gl.uniform2f(sample.uniforms.grid, columns, rows);
      gl.uniform2f(sample.uniforms.cropScale, cropX, cropY);
      const cropBias = windowScene ? 0 : 0.055;
      gl.uniform2f(sample.uniforms.cropCenter, 0.5 + (1 - cropX) * cropBias, 0.5);
      gl.uniform2f(sample.uniforms.sourceStep, cropX / columns * 0.69, cropY / rows * 0.69);
      gl.useProgram(draw.program);
      gl.uniform1i(draw.uniforms.cells, 0);
      gl.uniform1i(draw.uniforms.atlas, 1);
      gl.uniform2f(draw.uniforms.grid, columns, rows);
      gl.uniform2f(draw.uniforms.resolution, width, height);
    }

    return {
      resize,
      frame(phase, motionScale) {
        // First pass works at character resolution, independent of the 5K output.
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.viewport(0, 0, columns, rows);
        gl.useProgram(sample.program);
        gl.uniform1f(sample.uniforms.phase, phase);
        gl.uniform1f(sample.uniforms.motionScale, motionScale);
        if (seasonalScene) {
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, garden || photograph);
        }
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, photograph);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.useProgram(draw.program);
        gl.bindTexture(gl.TEXTURE_2D, cells);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, atlas);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
    };
  }

  window.addEventListener("keydown", async (event) => {
    const fullscreenKey = event.code === "KeyF" || event.key.toLowerCase() === "f";
    if (!fullscreenKey || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch (error) {
      console.warn("Fullscreen unavailable.", error);
    }
  });

  if (!gl) {
    console.error("WebGL 2 is required to render the artwork.");
    return;
  }

  const image = new Image();
  const seasonalImage = seasonalScene ? new Image() : null;
  let ready = false;
  let renderer;
  let frameRequest = 0;
  let startTime = 0;
  let lastFrame = -Infinity;
  let needsResize = true;

  function invalidate() {
    if (renderer && !frameRequest) frameRequest = requestAnimationFrame(render);
  }

  function render(time) {
    frameRequest = 0;
    if (!renderer) return;
    if (needsResize || time - lastFrame >= 32) {
      if (needsResize) renderer.resize();
      const elapsed = (time - startTime) / 1000;
      const phase = (elapsed % loopSeconds) / loopSeconds * turn;
      renderer.frame(phase, reducedMotion.matches ? 0.4 : 1);
      lastFrame = time;
      needsResize = false;
    }
    invalidate();
  }

  function initialize() {
    if (!ready || gl.isContextLost()) return;
    renderer = createRenderer(image, seasonalImage);
    needsResize = true;
    lastFrame = -Infinity;
    invalidate();
  }

  new ResizeObserver(() => {
    needsResize = true;
    invalidate();
  }).observe(canvas);
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    cancelAnimationFrame(frameRequest);
    frameRequest = 0;
    renderer = null;
  });
  canvas.addEventListener("webglcontextrestored", initialize);

  async function loadArtwork() {
    if (windowScene) image.src = "assets/window-frame.jpg";
    else image.src = pianoScene ? "assets/early-summer-wide.jpg" : "assets/quartet-wide.jpg";
    if (seasonalImage) seasonalImage.src = snowScene ? "assets/snow-stages.jpg" : "assets/seasons.jpg";
    await Promise.all([
      image.decode(),
      seasonalImage?.decode().catch(() => console.warn("The seasonal landscape could not be loaded.")),
    ]);
    ready = true;
    startTime = performance.now();
    initialize();
  }

  loadArtwork().catch((error) => console.error("The performance could not be loaded.", error));
})();
