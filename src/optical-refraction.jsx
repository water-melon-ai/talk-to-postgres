import { useEffect } from 'react';
import html2canvas from 'html2canvas';

const vertexSource = `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const fragmentSource = `
#extension GL_OES_standard_derivatives : enable
precision highp float;

uniform sampler2D uBackdrop;
uniform vec2 uDocumentSize;
uniform vec2 uSurfaceOrigin;
uniform vec2 uSurfaceSize;
uniform vec2 uPointer;
uniform float uIOR;
uniform float uThickness;
uniform float uBulge;
uniform float uBackgroundDepth;
uniform float uChromatic;
uniform float uCornerRadius;
uniform float uBevelWidth;
uniform float uPixelRatio;
varying vec2 vUv;

float roundedRectDistance(vec2 point, vec2 halfSize, float radius) {
  vec2 q = abs(point) - halfSize + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

float glassRim(vec2 point) {
  float signedDistance = roundedRectDistance(point - uSurfaceSize * 0.5, uSurfaceSize * 0.5, uCornerRadius);
  return max(-signedDistance, 0.0);
}

float lensProfile(vec2 point) {
  vec2 q = (point - uSurfaceSize * 0.5) / max(uSurfaceSize * 0.5, vec2(1.0));
  float radial = dot(q, q);
  return 0.2 + 0.8 * max(1.0 - 0.65 * radial, 0.1);
}

float frontHeight(vec2 point) {
  float edge = smoothstep(0.0, uBevelWidth, glassRim(point));
  return (uThickness + uBulge * lensProfile(point)) * edge;
}

float rearHeight(vec2 point) {
  float edge = smoothstep(0.0, uBevelWidth, glassRim(point));
  return (uBulge * 0.36 * lensProfile(point)) * edge;
}

vec4 sceneAt(vec2 documentPoint) {
  vec2 uv = vec2(documentPoint.x / uDocumentSize.x, 1.0 - documentPoint.y / uDocumentSize.y);
  return texture2D(uBackdrop, clamp(uv, vec2(0.001), vec2(0.999)));
}

void main() {
  vec2 point = vec2(vUv.x, 1.0 - vUv.y) * uSurfaceSize;
  vec2 centered = point - uSurfaceSize * 0.5;
  float signedDistance = roundedRectDistance(centered, uSurfaceSize * 0.5, uCornerRadius);
  if (signedDistance > 0.0) discard;

  float frontZ = frontHeight(point);
  float rearZ = rearHeight(point);
  vec3 frontNormal = normalize(vec3(-dFdx(frontZ) * uPixelRatio, dFdy(frontZ) * uPixelRatio, 1.0));

  // Trace an orthographic camera ray into the curved glass with Snell's law.
  vec3 incident = vec3(0.0, 0.0, -1.0);
  vec3 insideRay = refract(incident, frontNormal, 1.0 / uIOR);
  if (dot(insideRay, insideRay) < 0.0001) insideRay = incident;

  float localThickness = max(frontZ - rearZ, 0.5);
  float glassTravel = localThickness / max(-insideRay.z, 0.12);
  vec2 exitPoint = point + insideRay.xy * glassTravel;
  float rearAtExit = rearHeight(exitPoint);
  glassTravel = max(frontZ - rearAtExit, 0.5) / max(-insideRay.z, 0.12);
  exitPoint = point + insideRay.xy * glassTravel;

  float rearAtSample = rearHeight(exitPoint);
  vec3 rearNormal = normalize(vec3(-dFdx(rearAtSample) * uPixelRatio, dFdy(rearAtSample) * uPixelRatio, 1.0));
  vec3 outgoingRay = refract(insideRay, rearNormal, uIOR);
  if (dot(outgoingRay, outgoingRay) < 0.0001) outgoingRay = insideRay;
  outgoingRay = normalize(outgoingRay);

  vec2 backgroundPoint = exitPoint + outgoingRay.xy * (uBackgroundDepth / max(-outgoingRay.z, 0.12));
  vec2 documentOrigin = uSurfaceOrigin + point;
  vec2 samplePoint = documentOrigin + (backgroundPoint - point);
  float rimDepth = glassRim(point);
  float edge = 1.0 - smoothstep(0.0, uBevelWidth * 1.35, rimDepth);

  vec2 dispersionVector = backgroundPoint - point + frontNormal.xy * 0.01;
  float dispersionLength = length(dispersionVector);
  vec2 dispersionAxis = dispersionLength > 0.001 ? dispersionVector / dispersionLength : vec2(1.0, 0.0);
  vec2 dispersion = dispersionAxis * uChromatic * (0.16 + 0.84 * edge);
  vec3 refracted;
  refracted.r = sceneAt(samplePoint + dispersion).r;
  refracted.g = sceneAt(samplePoint).g;
  refracted.b = sceneAt(samplePoint - dispersion).b;

  vec3 viewDirection = vec3(0.0, 0.0, 1.0);
  float cosine = clamp(dot(frontNormal, viewDirection), 0.0, 1.0);
  float f0 = pow((uIOR - 1.0) / (uIOR + 1.0), 2.0);
  float fresnel = f0 + (1.0 - f0) * pow(1.0 - cosine, 5.0);

  // Screen-space reflection approximates the nearby scene reflected by the curved face.
  vec3 reflectedRay = reflect(incident, frontNormal);
  vec2 reflectionPoint = documentOrigin + reflectedRay.xy * (uBackgroundDepth * 0.22) / max(reflectedRay.z, 0.15);
  vec3 reflection = sceneAt(reflectionPoint).rgb;
  vec3 color = mix(refracted, reflection, clamp(fresnel * 0.55, 0.0, 0.42));

  vec3 lightDirection = normalize(vec3((uPointer.x - point.x) / max(uSurfaceSize.x * 0.72, 1.0),
                                      (uPointer.y - point.y) / max(uSurfaceSize.y * 0.72, 1.0), 1.7));
  vec3 halfVector = normalize(lightDirection + viewDirection);
  float specular = pow(max(dot(frontNormal, halfVector), 0.0), 52.0) * 0.22;
  float broadHighlight = pow(max(dot(frontNormal, halfVector), 0.0), 12.0) * 0.035;
  float edgeHighlight = edge * (0.06 + 0.12 * (1.0 - cosine));
  color += vec3(1.0) * (specular + broadHighlight + edgeHighlight);

  gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}`;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function compileShader(gl, type, source) {
  const result = gl.createShader(type);
  gl.shaderSource(result, source);
  gl.compileShader(result);
  if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(result) || 'Could not compile the refraction shader.';
    gl.deleteShader(result);
    throw new Error(message);
  }
  return result;
}

function createRenderer(canvas) {
  const gl = canvas.getContext('webgl', {
    alpha: true,
    antialias: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
  });
  if (!gl) throw new Error('WebGL is unavailable; optical refraction cannot start.');
  if (!gl.getExtension('OES_standard_derivatives')) {
    throw new Error('This WebGL device lacks shader derivatives required for curved-surface normals.');
  }

  const program = gl.createProgram();
  const vertex = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program) || 'Could not link the refraction shader.';
    gl.deleteProgram(program);
    throw new Error(message);
  }

  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'aPosition');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const uniformNames = [
    'uBackdrop', 'uDocumentSize', 'uSurfaceOrigin', 'uSurfaceSize', 'uPointer',
    'uIOR', 'uThickness', 'uBulge', 'uBackgroundDepth', 'uChromatic',
    'uCornerRadius', 'uBevelWidth', 'uPixelRatio',
  ];
  const uniforms = Object.fromEntries(uniformNames.map((name) => [name, gl.getUniformLocation(program, name)]));
  gl.uniform1i(uniforms.uBackdrop, 0);
  gl.clearColor(0, 0, 0, 0);
  return { gl, program, texture, uniforms };
}

export default function OpticalRefractionRuntime({ onStatus = () => {} }) {
  useEffect(() => {
    const surfaces = new Map();
    const pendingPaints = new Set();
    const activeAnimations = new Map();
    let backdrop = null;
    let captureTimer = 0;
    let paintFrame = 0;
    let captureBusy = false;
    let captureAgain = false;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function markStatus(available) {
      document.documentElement.dataset.liquidGlass = available ? 'enabled' : 'unavailable';
      document.documentElement.classList.toggle('glass-unavailable', !available);
      onStatus(available);
    }

    function destroySurface(element, entry) {
      entry.renderer.gl.getExtension('WEBGL_lose_context')?.loseContext();
      entry.canvas.remove();
      surfaces.delete(element);
      pendingPaints.delete(element);
      resizeObserver.unobserve(element);
    }

    function discoverSurfaces() {
      document.querySelectorAll('[data-liquid-glass]').forEach((element) => {
        if (surfaces.has(element) || element.dataset.refractionUnavailable === 'true') return;
        const canvas = document.createElement('canvas');
        canvas.className = 'liquid-refraction-canvas';
        canvas.dataset.refractionCanvas = 'true';
        canvas.setAttribute('aria-hidden', 'true');
        element.insertBefore(canvas, element.firstChild);
        try {
          surfaces.set(element, {
            canvas,
            renderer: createRenderer(canvas),
            pointer: { x: 0.64, y: 0.22 },
          });
          resizeObserver.observe(element);
        } catch (error) {
          canvas.remove();
          element.dataset.refractionUnavailable = 'true';
          console.error('Optical refraction is unavailable:', error.message);
        }
      });

      for (const [element, entry] of surfaces) {
        if (!element.isConnected) destroySurface(element, entry);
      }
      const available = surfaces.size > 0 && [...document.querySelectorAll('[data-liquid-glass]')]
        .every((element) => surfaces.has(element));
      markStatus(available);
    }

    function paintSurface(element, entry) {
      if (!backdrop || !element.isConnected) return;
      const rect = element.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;

      const dpr = clamp(window.devicePixelRatio || 1, 1, 1.5);
      const width = Math.max(1, Math.round(rect.width * dpr));
      const height = Math.max(1, Math.round(rect.height * dpr));
      if (entry.canvas.width !== width || entry.canvas.height !== height) {
        entry.canvas.width = width;
        entry.canvas.height = height;
      }

      const { gl, texture, program, uniforms } = entry.renderer;
      const cornerRadius = clamp(Number(element.dataset.cornerRadius) || 30, 8, Math.min(rect.width, rect.height) * 0.48);
      const thickness = clamp(Number(element.dataset.glassThickness) || 24, 4, 80);
      const bulge = clamp(Number(element.dataset.glassBulge) || 56, 0, 120);
      const ior = clamp(Number(element.dataset.ior) || 1.46, 1.0, 1.85);

      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, backdrop);
      gl.uniform2f(uniforms.uDocumentSize, backdrop.width, backdrop.height);
      gl.uniform2f(uniforms.uSurfaceOrigin, rect.left + window.scrollX, rect.top + window.scrollY);
      gl.uniform2f(uniforms.uSurfaceSize, rect.width, rect.height);
      gl.uniform2f(uniforms.uPointer, entry.pointer.x * rect.width, entry.pointer.y * rect.height);
      gl.uniform1f(uniforms.uIOR, ior);
      gl.uniform1f(uniforms.uThickness, thickness);
      gl.uniform1f(uniforms.uBulge, bulge);
      gl.uniform1f(uniforms.uBackgroundDepth, clamp(Number(element.dataset.backgroundDepth) || 180, 30, 500));
      gl.uniform1f(uniforms.uChromatic, clamp(Number(element.dataset.chromatic) || 0.9, 0, 3));
      gl.uniform1f(uniforms.uCornerRadius, cornerRadius);
      gl.uniform1f(uniforms.uBevelWidth, clamp(Number(element.dataset.bevelWidth) || 34, 10, 90));
      gl.uniform1f(uniforms.uPixelRatio, dpr);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function queuePaint(element) {
      if (!surfaces.has(element)) return;
      pendingPaints.add(element);
      if (paintFrame) return;
      paintFrame = requestAnimationFrame(() => {
        paintFrame = 0;
        for (const target of pendingPaints) {
          const entry = surfaces.get(target);
          if (entry) paintSurface(target, entry);
        }
        pendingPaints.clear();
      });
    }

    function paintAll() {
      for (const element of surfaces.keys()) queuePaint(element);
    }

    function scheduleCapture(delay = 90) {
      window.clearTimeout(captureTimer);
      captureTimer = window.setTimeout(captureBackdrop, delay);
    }

    async function captureBackdrop() {
      if (captureBusy) {
        captureAgain = true;
        return;
      }
      captureBusy = true;
      try {
        discoverSurfaces();
        const width = Math.max(document.documentElement.scrollWidth, window.innerWidth);
        const height = Math.max(document.documentElement.scrollHeight, window.innerHeight);
        backdrop = await html2canvas(document.documentElement, {
          backgroundColor: null,
          scale: 1,
          width,
          height,
          windowWidth: width,
          windowHeight: height,
          scrollX: 0,
          scrollY: 0,
          useCORS: true,
          ignoreElements: (element) => element.hasAttribute?.('data-refraction-canvas') || Boolean(element.closest?.('[data-liquid-glass]')),
        });
        paintAll();
      } catch (error) {
        console.error('Could not capture the refraction backdrop:', error.message);
        markStatus(false);
      } finally {
        captureBusy = false;
        if (captureAgain) {
          captureAgain = false;
          scheduleCapture(0);
        }
      }
    }

    const resizeObserver = new ResizeObserver(() => {
      scheduleCapture(100);
      paintAll();
    });
    resizeObserver.observe(document.body);

    const observer = new MutationObserver((mutations) => {
      let sceneChanged = false;
      let structureChanged = false;
      for (const mutation of mutations) {
        const target = mutation.target.nodeType === Node.ELEMENT_NODE ? mutation.target : mutation.target.parentElement;
        if (mutation.type === 'attributes') {
          const surface = target?.closest?.('[data-liquid-glass]');
          if (surface) queuePaint(surface);
          else sceneChanged = true;
          if (mutation.attributeName === 'data-scene-revision' || target?.matches?.('[data-scene]')) sceneChanged = true;
          continue;
        }
        if (mutation.type === 'childList') structureChanged = true;
        if (!target?.closest?.('[data-refraction-canvas]') && !target?.closest?.('[data-liquid-glass]')) sceneChanged = true;
      }
      if (sceneChanged) scheduleCapture(100);
      if (structureChanged) discoverSurfaces();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'fill', 'stroke', 'd', 'data-ior', 'data-glass-thickness', 'data-glass-bulge', 'data-background-depth', 'data-chromatic', 'data-corner-radius', 'data-bevel-width', 'data-scene-revision'],
    });

    const onResize = () => scheduleCapture(120);
    const onScroll = () => backdrop ? paintAll() : scheduleCapture(100);
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });

    function animateSurface(element, duration) {
      if (reducedMotion || activeAnimations.has(element)) return;
      const deadline = performance.now() + duration;
      const tick = () => {
        if (!element.isConnected || performance.now() >= deadline) {
          activeAnimations.delete(element);
          return;
        }
        queuePaint(element);
        activeAnimations.set(element, requestAnimationFrame(tick));
      };
      activeAnimations.set(element, requestAnimationFrame(tick));
    }

    const onAnimationStart = (event) => {
      const surface = event.target.closest?.('[data-liquid-glass]');
      if (surface) animateSurface(surface, 360);
    };
    const onTransitionRun = (event) => {
      const surface = event.target.closest?.('[data-liquid-glass]');
      if (surface) animateSurface(surface, 320);
    };
    const onPointerMove = (event) => {
      const surface = event.target.closest?.('[data-liquid-glass]');
      if (!surface) return;
      const entry = surfaces.get(surface);
      const rect = surface.getBoundingClientRect();
      if (!entry || rect.width < 1 || rect.height < 1) return;
      entry.pointer = {
        x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
        y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
      };
      surface.style.setProperty('--light-x', `${entry.pointer.x * 100}%`);
      surface.style.setProperty('--light-y', `${entry.pointer.y * 100}%`);
      if (!reducedMotion) queuePaint(surface);
    };

    document.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('animationstart', onAnimationStart, true);
    document.addEventListener('transitionrun', onTransitionRun, true);
    discoverSurfaces();
    scheduleCapture(180);

    return () => {
      window.clearTimeout(captureTimer);
      observer.disconnect();
      resizeObserver.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('animationstart', onAnimationStart, true);
      document.removeEventListener('transitionrun', onTransitionRun, true);
      for (const frame of activeAnimations.values()) cancelAnimationFrame(frame);
      if (paintFrame) cancelAnimationFrame(paintFrame);
      pendingPaints.clear();
      for (const [element, entry] of surfaces) destroySurface(element, entry);
      surfaces.clear();
    };
  }, [onStatus]);

  return null;
}
