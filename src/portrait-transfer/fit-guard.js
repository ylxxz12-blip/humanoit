import {smooth} from '../math/mesh.js'

// At slider weight t the signed area on the rest plane is a quadratic.
// Even a valid final triangle can collapse between the endpoints.
function bounds(rest, moved, a, b, c) {
  const ax = rest[b] - rest[a], ay = rest[b + 1] - rest[a + 1], az = rest[b + 2] - rest[a + 2]
  const bx = rest[c] - rest[a], by = rest[c + 1] - rest[a + 1], bz = rest[c + 2] - rest[a + 2]
  const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx
  const norm = nx * nx + ny * ny + nz * nz
  if (!(norm > 0)) throw Error('基模包含退化三角面，请检查基础分辨率和网格。')
  const u = moved[b] - moved[a], v = moved[b + 1] - moved[a + 1], w = moved[b + 2] - moved[a + 2]
  const x = moved[c] - moved[a], y = moved[c + 1] - moved[a + 1], z = moved[c + 2] - moved[a + 2]
  const fx = v * z - w * y, fy = w * x - u * z, fz = u * y - v * x
  const end = (nx * fx + ny * fy + nz * fz) / norm
  const du = u - ax, dv = v - ay, dw = w - az, dx = x - bx, dy = y - by, dz = z - bz
  const curve = (nx * (dv * dz - dw * dy) + ny * (dw * dx - du * dz) + nz * (du * dy - dv * dx)) / norm
  const slope = end - 1 - curve
  const min = curve > 0 && slope < 0 && slope > -2 * curve
    ? 1 - slope * slope / (4 * curve)
    : Math.min(1, end)
  return {min, areaRatioSquared: (fx * fx + fy * fy + fz * fz) / norm}
}

// The thresholds are fit safeguards, not guarantees against self-intersection.
// 'bad' marks vertices so one tiny triangle need not stop the entire fit.
export function areaCheck(rest, moved, index, bad) {
  bad?.fill(0)
  let minAreaRatio = 1, rejected = 0
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2]
    const {min, areaRatioSquared} = bounds(rest, moved, 3 * a, 3 * b, 3 * c)
    if (!(min >= .08 && areaRatioSquared <= 16)) {
      rejected++
      if (bad) bad[a] = bad[b] = bad[c] = 1
    }
    minAreaRatio = Math.min(min, minAreaRatio)
  }
  return {minAreaRatio, rejected}
}

export function guardedStep(mesh, current, delta, maxStep, limited) {
  const {rest, index, free, n} = mesh
  const moved = current.slice(), bad = new Uint8Array(n)
  for (const v of free) {
    const i = 3 * v
    const factor = Math.min(1, maxStep / (Math.hypot(delta[i], delta[i + 1], delta[i + 2]) || 1))
    for (let k = i; k < i + 3; ++k) moved[k] += factor * delta[k]
    if (!(Math.hypot(moved[i] - rest[i], moved[i + 1] - rest[i + 1], moved[i + 2] - rest[i + 2]) <= .035)) {
      throw Error('拟合位移超过 35 毫米，请核对单位、朝向和定位点顺序。')
    }
  }
  // Halve the update around affected faces, checking their neighbours again
  // after each change. Fall back to the previous safe iterate on failure.
  for (let pass = 0; pass < 24; ++pass) {
    if (!areaCheck(rest, moved, index, bad).rejected) return moved
    for (const v of free) if (bad[v]) {
      limited[v] = 1
      for (let k = 3 * v; k < 3 * v + 3; ++k)
        moved[k] = pass < 10 ? (current[k] + moved[k]) * .5 : current[k]
    }
  }
  return current
}

// Use the same rest-distance band as Vkit's G2F neck blend. Follow mesh
// edges, not height or Euclidean distance (the jaw can sit near the neck).
// Only propagate distances within the 90 mm band.
export function blendNeck(mesh, current, limited) {
  const {n, rest, offsets, neighbours, neck} = mesh
  const distances = new Float64Array(n).fill(.09)
  const queue = [...neck], queued = new Uint8Array(n)
  for (const v of neck) {
    queued[v] = 1
    distances[v] = 0
  }
  for (let t = 0; t < queue.length; ++t) {
    const v = queue[t], i = 3 * v
    queued[v] = 0
    for (let j = offsets[v]; j < offsets[v + 1]; j++) {
      const k = neighbours[j], u = k / 3
      const d = distances[v] + Math.hypot(rest[i] - rest[k], rest[i + 1] - rest[k + 1], rest[i + 2] - rest[k + 2])
      if (d >= distances[u]) continue
      distances[u] = d
      if (!queued[u]) {
        queued[u] = 1
        queue.push(u)
      }
    }
  }
  const delta = new Float64Array(3 * n)
  let count = 0
  for (const v of mesh.free) if (distances[v] < .09) {
    const restore = 1 - smooth(.01, .09, distances[v])
    for (let i = 3 * v; i < 3 * v + 3; i++) delta[i] = restore * (rest[i] - current[i])
    count++
  }
  return {positions:guardedStep(mesh, current, delta, .035, limited), count}
}
