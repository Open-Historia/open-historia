/*! Open Historia — WebGL resources for map labels and region transitions. AGPL-3.0-or-later. */

// A style replacement can tear down a context between two calls. One
// obsolete handle must never prevent removal of the others or hide the
// original upload failure.
export function releaseMapHandle(gl, method, handle) {
  if (!gl || !handle) return;
  try {
    if (!gl.isContextLost?.()) gl[method](handle);
  } catch (error) {
    console.warn("[map] Could not release a WebGL resource", method, error);
  }
}

// Keep the last working program on the layer until both new shaders
// compile and link. A failed fragment still owns the vertex shader.
export function mapProgram(gl, label, vertexSource, fragmentSource) {
  const shaders = [];
  const compile = (type, source) => {
    const shader = gl.createShader(type);
    if (!shader) throw new Error(label + " shader allocation failed");
    shaders.push(shader);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(label + " shader compilation failed: " + (gl.getShaderInfoLog(shader) || "unknown shader error"));
    }
    return shader;
  };
  let program;
  try {
    const vertex = compile(gl.VERTEX_SHADER, vertexSource);
    const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
    program = gl.createProgram();
    if (!program) throw new Error(label + " program allocation failed");
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(label + " shader linking failed: " + (gl.getProgramInfoLog(program) || "unknown link error"));
    }
    return program;
  } catch (error) {
    releaseMapHandle(gl, "deleteProgram", program);
    throw error;
  } finally {
    for (const shader of shaders) releaseMapHandle(gl, "deleteShader", shader);
  }
}
