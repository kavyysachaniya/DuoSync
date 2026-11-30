import React, { useEffect, useRef, useState } from 'react';

const VERTEX = `
attribute vec2 aPosition;
void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }`;

// A glass sphere in which a rose and a sky current flow into each other, bright where they meet.
const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes;
uniform float uTime;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p) {
  return 0.57 * noise(p) + 0.29 * noise(p * 2.03) + 0.14 * noise(p * 4.01);
}

void main() {
  vec2 uv = (gl_FragCoord.xy * 2.0 - uRes) / uRes.y;
  float R = 0.76;
  float d = length(uv);
  vec3 rose = vec3(0.984, 0.337, 0.478);
  vec3 sky = vec3(0.180, 0.710, 0.980);
  vec3 halo = mix(rose, sky, smoothstep(-0.6, 0.6, uv.x - uv.y * 0.45));

  vec3 col = vec3(0.0);
  float alpha = 0.0;
  vec2 p = uv / R;
  float r = length(p);
  if (r < 1.0) {
    float z = sqrt(1.0 - r * r);
    vec3 n = vec3(p, z);
    float a = uTime * 0.16;
    vec3 q = vec3(cos(a) * n.x - sin(a) * n.z, n.y, sin(a) * n.x + cos(a) * n.z);
    vec3 warp = vec3(fbm(q * 1.5 + uTime * 0.09), fbm(q * 1.5 + 4.2 - uTime * 0.07), fbm(q * 1.5 + 9.1));
    float flow = fbm(q * 1.35 + warp * 2.1);
    float side = smoothstep(-0.5, 0.5, p.x * 0.8 - p.y * 0.55 + (flow - 0.5) * 2.4);
    float ribbon = smoothstep(0.34, 0.78, flow);
    float seam = exp(-pow((side - 0.5) * 3.6, 2.0));

    col = mix(rose, sky, side) * (0.10 + 0.92 * ribbon);
    col += vec3(1.0, 0.93, 0.96) * seam * ribbon * 0.5;
    col *= 0.34 + 0.66 * z;
    col += halo * pow(1.0 - z, 2.4) * 0.95;
    vec3 light = normalize(vec3(-0.45, 0.62, 0.64));
    col += vec3(pow(max(dot(n, light), 0.0), 42.0)) * 0.5;
    col += vec3(pow(max(dot(n, light), 0.0), 5.0)) * 0.07;
    alpha = smoothstep(1.0, 0.982, r);
  }

  float glow = exp(-max(d - R, 0.0) * 12.0) * 0.34 * smoothstep(1.0, 0.8, d) * (1.0 - alpha);
  float dither = (hash(vec3(gl_FragCoord.xy, 1.0)) - 0.5) / 255.0;
  gl_FragColor = vec4(col * alpha + halo * glow + dither * step(0.001, alpha + glow), alpha + glow);
}`;

/** Draws the sphere with WebGL. Renders a single still frame for reduced motion, and a CSS sphere without WebGL. */
export const OrbCanvas: React.FC<{ still: boolean }> = ({ still }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas?.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
    if (!canvas || !gl) {
      setFailed(true);
      return;
    }
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    };
    const program = gl.createProgram()!;
    const shaders = [compile(gl.VERTEX_SHADER, VERTEX), compile(gl.FRAGMENT_SHADER, FRAGMENT)];
    shaders.forEach((s) => gl.attachShader(program, s));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      setFailed(true);
      return;
    }
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'aPosition');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const uRes = gl.getUniformLocation(program, 'uRes');
    const uTime = gl.getUniformLocation(program, 'uTime');

    let frame = 0;
    let visible = true;
    let clock = 6; // start part-way through the flow so the first frame already has shape
    let last = 0;
    const draw = () => {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, clock);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const tick = (now: number) => {
      frame = 0;
      if (!visible || document.hidden) return;
      clock += last ? Math.min((now - last) / 1000, 0.05) : 0;
      last = now;
      draw();
      frame = requestAnimationFrame(tick);
    };
    const wake = () => {
      last = 0;
      if (!still && !frame && visible && !document.hidden) frame = requestAnimationFrame(tick);
    };
    const resize = new ResizeObserver(() => {
      const ratio = Math.min(window.devicePixelRatio || 1, 1.75);
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio));
      draw();
      wake();
    });
    resize.observe(canvas);
    const inView = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting);
      wake();
    });
    inView.observe(canvas);
    document.addEventListener('visibilitychange', wake);

    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      inView.disconnect();
      document.removeEventListener('visibilitychange', wake);
      shaders.forEach((s) => gl.deleteShader(s));
      gl.deleteProgram(program);
      gl.deleteBuffer(buffer);
    };
  }, [still]);

  if (failed) {
    return (
      <div
        aria-hidden
        className="absolute inset-[12%] rounded-full shadow-[0_0_60px_rgba(244,114,182,0.25)]"
        style={{ background: 'radial-gradient(circle at 32% 28%, #fff6 0, #fb567a 28%, #7c3a6b 55%, #2eb5fa 82%, #0b3550 100%)' }}
      />
    );
  }
  return <canvas ref={canvasRef} aria-hidden className="absolute inset-0 h-full w-full" />;
};
