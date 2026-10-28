import React, { useEffect, useRef, useState } from "react";

interface GreenEnergyOrbProps {
  /** Size in pixels (or CSS string). Default is 64. */
  size?: number | string;
  className?: string;
  /**
   * Rendering mode:
   * - 'auto': attempts real-time GPU WebGL shader first for 60fps infinite resolution; falls back to video/animated webp.
   * - 'webgl': force WebGL shader.
   * - 'video': force HTML5 looping video/webp element.
   */
  mode?: "auto" | "webgl" | "video";
  /** Whether the AI is thinking, processing or generating text (intensifies fluid motion). */
  isThinking?: boolean;
  /** Additional soft cinematic bloom drop shadow */
  glow?: boolean;
  /** Custom click handler */
  onClick?: (e: React.MouseEvent) => void;
  title?: string;
}

const VERTEX_SHADER_SRC = `
  attribute vec2 position;
  void main() {
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER_SRC = `
  precision highp float;
  uniform vec2 u_resolution;
  uniform float u_time;
  uniform float u_intensity;
  uniform vec2 u_mouse;

  void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution.xy) / min(u_resolution.x, u_resolution.y);
    float r = length(uv) * 2.44;
    float theta = atan(uv.y, uv.x);

    // Subtle interactive mouse deflection
    vec2 m = u_mouse * 0.15;
    r += dot(uv, m) * 0.1;

    // Organic time harmonics (speed responds to thinking intensity)
    float t = u_time * (1.8 + u_intensity * 0.8);
    float cos_t = cos(t);
    float sin_t = sin(t);
    float cos_2t = cos(2.0 * t);
    float sin_2t = sin(2.0 * t);

    // Dynamic fluid perimeter modulation
    float w1 = 0.016 * sin(2.0 * theta + 0.8 * sin_t);
    float w2 = 0.012 * cos(3.0 * theta - 0.7 * cos_t);
    float w3 = 0.008 * sin(5.0 * theta + 1.1 * cos_2t);
    float w4 = 0.005 * cos(7.0 * theta - 0.9 * sin_2t);
    
    float R_outer = 0.81 + w1 + w2 + w3 + w4;

    // Trailing double contour on lower-left
    float double_mask = pow(clamp((sin(theta + 1.6 + 0.3 * sin_t) + 0.4) / 0.8, 0.0, 1.0), 1.6);
    float R_trailing = R_outer + 0.040 * double_mask + 0.006 * sin(4.0 * theta + cos(t));
    float dist_trailing = abs(r - R_trailing);
    float trailing_filament = exp(-pow(dist_trailing / 0.0085, 2.0)) * 1.6 * double_mask;

    float dist_rim = abs(r - R_outer);

    // Crisp neon mint/emerald edge
    float rim_edge = exp(-pow(dist_rim / 0.0075, 2.0)) * 2.4;
    float rim_core = exp(-pow(dist_rim / 0.016, 2.0)) * 1.3;
    float rim_halo = exp(-pow(dist_rim / 0.048, 2.0)) * 0.55;

    // Luminous emerald bloom
    float outside = max(0.0, r - R_outer);
    float bloom = exp(-pow(outside / 0.060, 2.0)) * 0.70 +
                  exp(-pow(outside / 0.15, 2.0)) * 0.32 +
                  exp(-pow(outside / 0.36, 2.0)) * 0.10;

    // Fluid liquid shell & caustics
    float inner_wall = 0.56 - 0.14 * clamp(sin(theta - 2.1), 0.0, 1.0);
    float in_shell = clamp((r - inner_wall) / 0.08, 0.0, 1.0) * clamp((R_outer - r) / 0.045, 0.0, 1.0);

    float flow_angle = theta + 0.7 * (R_outer - r) + 0.22 * sin(t);
    float flow_rad = r + 0.035 * sin(4.0 * theta + cos(t));

    float c1 = sin(6.0 * flow_angle + 11.0 * flow_rad + 1.3 * sin(t));
    float c2 = cos(8.0 * flow_angle - 14.0 * flow_rad - 1.0 * cos(t));
    float c3 = sin(14.0 * flow_angle + 7.0 * flow_rad + 1.5 * cos(2.0 * t));

    float caustic_mix = 0.50 * c1 + 0.32 * c2 + 0.18 * c3;
    float caustic_lines = pow(clamp(caustic_mix * 0.5 + 0.5, 0.0, 1.0), 2.6);

    float vortex_weight = pow(clamp(sin(theta - 1.9), 0.0, 1.0), 2.2);
    float vortex_stream = sin(11.0 * (R_outer - r) + 3.5 * flow_angle + 1.4 * sin(t));
    float vortex_caustic = pow(clamp(vortex_stream * 0.5 + 0.5, 0.0, 1.0), 2.5) * vortex_weight * 1.6;

    float liquid_body = in_shell * (caustic_lines * 1.3 + vortex_caustic);

    // Grazing crest highlights (crisp white-mint glints)
    float g1 = pow(clamp(cos(theta - 1.48 - 0.12 * sin(t)), 0.0, 1.0), 10.0) * exp(-pow(dist_rim / 0.009, 2.0)) * 3.2;
    float g2 = pow(clamp(cos(theta + 0.72 + 0.15 * cos(t)), 0.0, 1.0), 7.5) * exp(-pow(dist_rim / 0.010, 2.0)) * 2.7;
    float g3 = pow(clamp(cos(theta - 2.55 + 0.20 * sin(2.0 * t)), 0.0, 1.0), 8.0) * exp(-pow(dist_rim / 0.010, 2.0)) * 2.0;
    float all_glints = g1 + g2 + g3;

    // Pitch black center void
    float void_mask = pow(clamp((r - 0.45) / 0.11, 0.0, 1.0), 2.4);

    float intensity = 0.95 + u_intensity * 0.35;
    float i_emerald = (bloom * 0.95 + rim_halo * 0.90 * void_mask + liquid_body * 0.65 * void_mask) * intensity;
    float i_neon = ((rim_edge * 1.5 + rim_core * 1.1 + trailing_filament * 1.25) * void_mask + 
                    liquid_body * 1.35 * void_mask + all_glints * 0.80 * void_mask) * intensity;
    float i_spec = all_glints * 1.7 * void_mask * intensity;

    // Vibrant emerald, neon mint & specular white palette (No blue, no purple)
    vec3 c_emerald = vec3(0.00, 0.80, 0.32);
    vec3 c_neon = vec3(0.14, 1.00, 0.46);
    vec3 c_spec = vec3(0.88, 1.00, 0.92);

    vec3 color = i_emerald * c_emerald + i_neon * c_neon + i_spec * c_spec;
    color = color / (1.0 + color * 0.20);
    
    // Background pure black clamp
    float max_c = max(max(color.r, color.g), color.b);
    float bg_gate = clamp((max_c - 0.006) / 0.025, 0.0, 1.0);
    color *= bg_gate;

    // Deep center core void
    float core_mask = clamp((r - 0.42) / 0.07, 0.0, 1.0);
    color *= core_mask;

    // Alpha mask: transparent outside the energy emission for seamless overlay on dark surfaces
    float alpha = clamp(max_c * 2.5, 0.0, 1.0);

    gl_FragColor = vec4(color, alpha);
  }
`;

export const GreenEnergyOrb: React.FC<GreenEnergyOrbProps> = ({
  size = 64,
  className = "",
  mode = "auto",
  isThinking = false,
  glow = true,
  onClick,
  title = "GreenLoop AI Energy Core",
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const mouseRef = useRef<[number, number]>([0, 0]);

  const sizeStyle = typeof size === "number" ? `${size}px` : size;

  // WebGL Renderer Loop
  useEffect(() => {
    if (mode === "video") return;

    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });

    if (!gl) {
      setWebglFailed(true);
      return;
    }

    // Compile Shader helper
    const createShader = (type: number, src: string) => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.warn(gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    };

    const vertShader = createShader(gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fragShader = createShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);

    if (!vertShader || !fragShader) {
      setWebglFailed(true);
      return;
    }

    const program = gl.createProgram();
    if (!program) {
      setWebglFailed(true);
      return;
    }

    gl.attachShader(program, vertShader);
    gl.attachShader(program, fragShader);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn(gl.getProgramInfoLog(program));
      setWebglFailed(true);
      return;
    }

    gl.useProgram(program);

    // Fullscreen quad buffer
    const positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const posLoc = gl.getAttribLocation(program, "position");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    // Uniform locations
    const resLoc = gl.getUniformLocation(program, "u_resolution");
    const timeLoc = gl.getUniformLocation(program, "u_time");
    const intensityLoc = gl.getUniformLocation(program, "u_intensity");
    const mouseLoc = gl.getUniformLocation(program, "u_mouse");

    let animId: number;
    const startTime = performance.now();

    const render = (now: number) => {
      if (!gl || gl.isContextLost()) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const displayWidth = Math.round(canvas.clientWidth * dpr);
      const displayHeight = Math.round(canvas.clientHeight * dpr);

      if (canvas.width !== displayWidth || canvas.height !== displayHeight) {
        canvas.width = displayWidth;
        canvas.height = displayHeight;
        gl.viewport(0, 0, displayWidth, displayHeight);
      }

      gl.useProgram(program);
      gl.uniform2f(resLoc, canvas.width, canvas.height);
      gl.uniform1f(timeLoc, (now - startTime) * 0.001);
      gl.uniform1f(intensityLoc, isThinking ? 1.4 : 1.0);
      gl.uniform2f(mouseLoc, mouseRef.current[0], mouseRef.current[1]);

      gl.drawArrays(gl.TRIANGLES, 0, 6);

      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(animId);
      if (gl) {
        gl.deleteProgram(program);
        gl.deleteShader(vertShader);
        gl.deleteShader(fragShader);
        gl.deleteBuffer(positionBuffer);
      }
    };
  }, [mode, isThinking]);

  // Subtle interactive pointer hover tracking
  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    mouseRef.current = [nx, ny];
  };

  const handleMouseLeave = () => {
    mouseRef.current = [0, 0];
  };

  const shouldRenderVideo = mode === "video" || webglFailed;

  return (
    <div
      ref={containerRef}
      onClick={onClick}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      role="img"
      aria-label={title}
      title={title}
      style={{
        width: sizeStyle,
        height: sizeStyle,
        minWidth: sizeStyle,
        minHeight: sizeStyle,
      }}
      className={`relative inline-flex items-center justify-center shrink-0 rounded-full select-none overflow-visible transition-transform duration-300 ${className}`}
    >
      {/* Outer luminous bloom glow */}
      {glow && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-[#00e575]/25 blur-xl transition-opacity duration-300"
          style={{
            transform: "scale(1.25)",
            filter: "blur(14px)",
          }}
        />
      )}

      {/* Primary rendering: WebGL 60fps organic fluid shader */}
      {!shouldRenderVideo ? (
        <canvas
          ref={canvasRef}
          className="w-full h-full rounded-full object-cover pointer-events-none drop-shadow-[0_0_12px_rgba(0,229,117,0.35)]"
          style={{ width: "100%", height: "100%" }}
        />
      ) : (
        /* Fallback: Seamless Looping Video with WebP fallback */
        <video
          autoPlay
          loop
          muted
          playsInline
          poster="/media/green-energy-orb-poster.png"
          className="w-full h-full rounded-full object-cover pointer-events-none drop-shadow-[0_0_12px_rgba(0,229,117,0.35)]"
          style={{ width: "100%", height: "100%" }}
        >
          <source src="/media/green-energy-orb.mp4" type="video/mp4" />
          <source src="/media/green-energy-orb.webp" type="image/webp" />
          <img
            src="/media/green-energy-orb.webp"
            alt={title}
            className="w-full h-full rounded-full object-cover"
          />
        </video>
      )}
    </div>
  );
};

export default GreenEnergyOrb;
