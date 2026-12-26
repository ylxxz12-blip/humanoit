// Solve for a displacement field, preserving the original fine detail. The
// unknowns are the free vertices only. A fixed vertex has zero displacement,
// but its incident edges still contribute to the smoothing energy.
export function neighbourhood(mesh) {
  const {n, index, fixed} = mesh
  const edges = Array.from({length: n}, () => new Set())
  for (let i = 0; i < index.length; ++i) {
    const a = index[i], b = index[i % 3 === 2 ? i - 2 : i + 1]
    edges[a].add(b)
    edges[b].add(a)
  }
  const offsets = new Uint32Array(n + 1), neighbours = [], seam = new Float64Array(n)
  for (let v = 0; v < n; v++) {
    for (const u of edges[v]) neighbours.push(3 * u)
    offsets[v + 1] = neighbours.length
    if (fixed[v]) {
      // Reduce visible kinks in the first two rings above the anchored neck.
      for (const u of edges[v]) {
        seam[u] = 1.5
        for (const w of edges[u]) seam[w] = Math.max(.18, seam[w])
      }
    }
  }
  return {offsets, neighbours: Uint32Array.from(neighbours), seam}
}

// Matrix-free normal equations. Each pin constrains a barycentric point on
// the original triangle, even if its closest vertex is far from that point.
function multiply(mesh, pins, weights, step, x, result) {
  const {n, neighbours, offsets} = mesh
  const {bend, stretch, pin} = step
  result.fill(0)
  for (let v = 0; v < n; v++) {
    const start = offsets[v], end = offsets[v + 1], degree = end - start
    const i = 3 * v
    for (let k = 0; k < 3; ++k) {
      let sum = 0
      for (let j = start; j < end; j++) sum += x[neighbours[j] + k]
      const lap = x[i + k] - sum / degree
      // L^T L and a first-order graph penalty (D - A), both symmetric.
      result[i + k] += weights[v] * x[i + k] + (bend + stretch * degree) * lap
      const share = bend * lap / degree
      for (let j = start; j < end; j++) result[neighbours[j] + k] -= share
    }
  }
  for (const {at, bary} of pins) {
    for (let k = 0; k < 3; ++k) {
      const value = pin * (bary[0] * x[at[0] + k] + bary[1] * x[at[1] + k] + bary[2] * x[at[2] + k])
      for (let j = 0; j < 3; ++j) result[at[j] + k] += bary[j] * value
    }
  }
}

// Diagonally preconditioned conjugate gradients. Start with the previous
// iterate; only the data term and its weights change at each ICP pass.
export function solveStep(mesh, current, pins, step, data, weights) {
  const {n, rest, free, offsets, seam} = mesh
  const {pin, bend, stretch, iterations, damping} = step
  const x = new Float64Array(3 * n), diagonal = new Float64Array(n)
  for (const v of free) {
    const i = 3 * v
    for (let k = i; k < i + 3; ++k) {
      x[k] = current[k] - rest[k]
      data[k] = weights[v] * (data[k] - rest[k]) + damping * x[k]
    }
    weights[v] += damping + seam[v] + .00015
    diagonal[v] = weights[v] + bend + stretch * (offsets[v + 1] - offsets[v])
  }
  for (const {at, bary, delta} of pins) {
    for (let j = 0; j < 3; ++j) {
      const weight = pin * bary[j]
      diagonal[at[j] / 3] += weight * bary[j]
      for (let k = 0; k < 3; ++k) data[at[j] + k] += weight * delta[k]
    }
  }
  const p = new Float64Array(3 * n), ap = new Float64Array(3 * n)
  multiply(mesh, pins, weights, step, x, ap)
  let rho = 0
  for (const v of free) {
    for (let i = 3 * v; i < 3 * v + 3; ++i) {
      data[i] -= ap[i]
      p[i] = data[i] / diagonal[v]
      rho += data[i] * p[i]
    }
  }
  const tol = Math.max(1e-23, rho * 1e-11)
  for (let j = 0; j < iterations && rho > tol; j++) {
    multiply(mesh, pins, weights, step, p, ap)
    let pap = 0
    for (const v of free) for (let i = 3 * v; i < 3 * v + 3; ++i) pap += p[i] * ap[i]
    if (!(pap > 0)) throw Error('曲面拟合无法收敛，请检查基模与定位点。')
    const alpha = rho / pap
    let next = 0
    for (const v of free) for (let i = 3 * v; i < 3 * v + 3; ++i) {
      x[i] += alpha * p[i]
      data[i] -= alpha * ap[i]
      next += data[i] * data[i] / diagonal[v]
    }
    const beta = next / rho
    for (const v of free) for (let i = 3 * v; i < 3 * v + 3; ++i)
      p[i] = data[i] / diagonal[v] + beta * p[i]
    rho = next
  }
  for (let i = 0; i < x.length; ++i) x[i] -= current[i] - rest[i]
  return x
}
