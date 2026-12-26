// Browser-side portrait registration. Inspired by the stages in Vkit's
// landmark_warp.rs and dense_registration.rs (yass3d/vkit @ 90f0c66).
// Geometry and points are metres, Y up, +Z facing the camera.
import {BufferAttribute, BufferGeometry, Line3, Matrix4, Triangle, Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {solveAlignment} from '../conform/similarity.js'
import {normals, smooth} from '../math/mesh.js'
import {areaCheck, blendNeck, guardedStep} from './fit-guard.js'
import {neighbourhood, solveStep} from './fit-laplacian.js'

// Distances tighten as the fit improves. The bending and membrane energies
// act on displacement from rest, never on the shape of the original mesh.
const stages = [
  {name:'轮廓', radius:.032, dot:-.15, huber:.010, cap:.0035, passes:5, bend:5, stretch:.16},
  {name:'体积', radius:.021, dot:.05, huber:.006, cap:.0025, passes:4, bend:2, stretch:.08},
  {name:'五官', radius:.012, dot:.25, huber:.003, cap:.0015, passes:4, bend:.70, stretch:.025},
  {name:'细节', radius:.007, dot:.40, huber:.0015, cap:.0008, passes:3, bend:.24, stretch:.01}
]

function checkMesh(mesh) {
  const {positions, index, locked} = mesh ?? {}
  if (!positions?.length || !index?.length || positions.length % 3 || index.length % 3 ||
      !positions.every(Number.isFinite) ||
      !index.every(v => Number.isInteger(v) && v >= 0 && v < positions.length / 3) ||
      (locked && locked.length !== positions.length / 3))
    throw Error('头部网格坐标、三角面索引或锁定区域无效。')
}

// Work only on the indexed patch. Global G2F vertex numbers never change.
function compact(base) {
  const ids = Uint32Array.from(new Set(base.index))
  const n = ids.length, lookup = new Uint32Array(base.positions.length / 3)
  const rest = new Float64Array(3 * n), fixed = new Uint8Array(n), free = []
  const seam = new Set(base.neck), earIds = new Set(base.ears)
  const neck = [], ears = []
  for (let v = 0; v < n; v++) {
    const id = ids[v]
    lookup[id] = v
    for (let k = 0; k < 3; ++k) rest[3 * v + k] = base.positions[3 * id + k]
    if (seam.has(id)) neck.push(v)
    // There are no paired ear landmarks. Nearest skin may be the scalp or
    // the wrong side of a fold, so preserve the G2F ears as authored.
    if (earIds.has(id)) ears.push(v)
    if (base.locked?.[id] || seam.has(id) || earIds.has(id)) fixed[v] = 1
    else free.push(v)
  }
  if (neck.length !== seam.size) throw Error('颈缝索引超出头部网格。')
  if (ears.length !== earIds.size) throw Error('耳廓索引超出头部网格。')
  if (!free.length) throw Error('头部网格中没有可调整的顶点。')
  const index = Uint32Array.from(base.index, i => lookup[i])
  const mesh = {n, ids, rest, index, fixed, neck, ears, free: Uint32Array.from(free)}
  areaCheck(rest, rest, index)
  return Object.assign(mesh, neighbourhood(mesh))
}

function surface(positions, index) {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setIndex(new BufferAttribute(index, 1))
  const tree = new MeshBVH(geometry, {indirect:true})
  const triangle = new Triangle(), hit = {point:new Vector3()}
  return (point, radius = Infinity) => {
    if (!tree.closestPointToPoint(point, hit, 0, radius) || hit.distance > radius) return null
    const i = hit.faceIndex * 3
    triangle.a.fromArray(positions, 3 * index[i])
    triangle.b.fromArray(positions, 3 * index[i + 1])
    triangle.c.fromArray(positions, 3 * index[i + 2])
    hit.start = i
    hit.triangle = triangle
    return hit
  }
}

function landmarks(pairs, key) {
  const points = new Float64Array(3 * pairs.length)
  for (let i = 0; i < pairs.length; ++i) {
    const p = pairs[i]?.[key]
    if (p?.length !== 3 || !p.every(Number.isFinite)) throw Error('定位点坐标无效。')
    points.set(p, 3 * i)
  }
  // Require enough spread to determine a rotation about all three axes.
  const origin = new Vector3().fromArray(points), axis = new Vector3(), p = new Vector3()
  for (let i = 3; i < points.length; i += 3) {
    p.fromArray(points, i).sub(origin)
    if (p.lengthSq() > axis.lengthSq()) axis.copy(p)
  }
  let cross = 0
  for (let i = 3; i < points.length; i += 3)
    cross = Math.max(cross, p.fromArray(points, i).sub(origin).cross(axis).length())
  if (cross <= axis.lengthSq() * .01) throw Error('定位点重合或接近共线，请在脸上分散标记。')
  return points
}

function transform(data, matrix) {
  const out = new Float64Array(data.length), p = new Vector3()
  for (let i = 0; i < data.length; i += 3) p.fromArray(data, i).applyMatrix4(matrix).toArray(out, i)
  return out
}

function register(mesh, source, pairs, prealigned) {
  if (!Array.isArray(pairs) || pairs.length < 3) throw Error('请至少设置三对定位点。')
  const from = landmarks(pairs, 'source'), to = landmarks(pairs, 'base')
  const matrix = new Matrix4()
  if (!prealigned) {
    const {scale, matrix: rigid} = solveAlignment(from, to)
    if (!(scale >= .5 && scale <= 2) || rigid[10] <= 0 || rigid[5] <= 0)
      throw Error('两张脸的比例或方向不一致，请检查单位和左右定位点顺序。')
    matrix.fromArray(rigid).scale(new Vector3().setScalar(scale))
  }
  const aligned = transform(source.positions, matrix)
  const scan = surface(aligned, source.index)
  const target = surface(mesh.rest, mesh.index)
  const pins = pairs.map(pair => {
    const dest = new Vector3().fromArray(pair.source).applyMatrix4(matrix)
    const hit = target(new Vector3().fromArray(pair.base), .006)
    const other = scan(dest, .006)
    if (!hit || !other) throw Error('定位点偏离头部表面，请重新选择相应位置。')
    const at = Array.from(mesh.index.subarray(hit.start, hit.start + 3), i => 3 * i)
    const bary = hit.triangle.getBarycoord(hit.point, new Vector3()).toArray()
    const delta = other.point.clone().sub(hit.point)
    if (!(delta.length() < .035)) throw Error('配准后定位点偏差过大，请核对对应点。')
    return {at, bary, delta:delta.toArray()}
  })
  return {aligned, scan, matrix, pins}
}

function pinRms(pins, rest, current) {
  let error = 0
  for (const {at, bary, delta} of pins) for (let k = 0; k < 3; k++) {
    let d = -delta[k]
    for (let j = 0; j < 3; j++) d += bary[j] * (current[at[j] + k] - rest[at[j] + k])
    error += d * d
  }
  return 1000 * Math.sqrt(error / pins.length)
}

// Reduce nearest-surface influence near thin openings. Corresponding corners
// still follow their pins, with movement propagated through mesh adjacency.
function protection(mesh, pairs, semantic) {
  const influence = new Float64Array(mesh.n).fill(1)
  // Ease into the fixed ear roots across two mesh rings. The displacement
  // Laplacian and rest penalties at fixed neighbours also operate here.
  const {offsets, neighbours} = mesh
  for (const v of mesh.ears) for (let i = offsets[v]; i < offsets[v + 1]; ++i) {
    const u = neighbours[i] / 3
    influence[u] = .12
    for (let j = offsets[u]; j < offsets[u + 1]; ++j) {
      const w = neighbours[j] / 3
      influence[w] = Math.min(influence[w], .50)
    }
  }
  if (!semantic || pairs.length < 13) return influence
  const vec = i => new Vector3().fromArray(pairs[i].base)
  const bands = [[0,1],[2,3],[7,8],[9,5],[5,10]].map(([a,b]) => new Line3(vec(a),vec(b)))
  const near = new Vector3(), p = new Vector3()
  for (const v of mesh.free) {
    p.fromArray(mesh.rest, 3 * v)
    for (const line of bands) {
      const distance = line.closestPointToPoint(p, true, near).distanceTo(p)
      influence[v] = Math.min(influence[v], .12 + .88 * smooth(.003, .010, distance))
    }
  }
  return influence
}

function project(mesh, scan, current, stage, influence, sign, data, weights) {
  const normal = normals(current, mesh.index)
  const p = new Vector3(), n = new Vector3(), shape = new Vector3()
  let count = 0
  weights.fill(0)
  for (const v of mesh.free) {
    const k = v * 3
    const hit = scan(p.fromArray(current, k), stage.radius)
    if (!hit) continue
    hit.triangle.getNormal(n)
    const dot = sign * n.dot(shape.fromArray(normal, k))
    if (dot < stage.dot) continue
    count++
    // Huber weights limit influence from outliers. Suppress tangential
    // motion along open boundaries to avoid shrinking the eye and lip rims.
    const robust = hit.distance > stage.huber ? stage.huber / hit.distance : 1
    weights[v] = influence[v] * robust * (.25 + .75 * smooth(stage.dot, .85, dot))
    shape.copy(hit.point).sub(p)
    p.addScaledVector(n, .9 * n.dot(shape)).addScaledVector(shape, .1).toArray(data, k)
  }
  return count
}

function measure(mesh, scan, current) {
  const p = new Vector3(), n = new Vector3()
  const normal = normals(current, mesh.index), distances = []
  let agree = 0
  for (const v of mesh.free) {
    const hit = scan(p.fromArray(current, 3 * v))
    if (!hit) throw Error('参考头模中没有可匹配的表面。')
    distances.push(1000 * hit.distance)
    hit.triangle.getNormal(n)
    agree += n.dot(p.fromArray(normal, 3 * v)) >= 0 ? 1 : -1
  }
  // Keep ears in the head P95. Hiding a difficult region by locking it
  // would make comparisons to earlier fits look artificially favourable.
  const earDistances = mesh.ears.map(v => 1000 * scan(p.fromArray(current, 3 * v)).distance)
  const p95 = a => a.sort((a,b) => a-b)[Math.ceil(.95 * a.length) - 1]
  return {p95:p95(distances.concat(earDistances)), earP95Mm:p95(earDistances) ?? null, sign:agree < 0 ? -1 : 1}
}

export function fitHead(base, source, pairs, options = {}) {
  checkMesh(base)
  checkMesh(source)
  options.onProgress?.('配准三维定位点')
  const mesh = compact(base)
  const {rest, n, free, ids} = mesh
  const {aligned, scan, matrix, pins} = register(mesh, source, pairs, options.prealigned)
  const influence = protection(mesh, pairs, options.semantic ?? pairs.length === 13)
  const before = measure(mesh, scan, rest)
  const stats = {
    scale:matrix.getMaxScaleOnAxis(), matrix:matrix.toArray(),
    activeVertices:free.length, lockedVertices:n - free.length,
    protectedEarVertices:mesh.ears.length, earP95Mm:before.earP95Mm,
    pinRmsBeforeMm:pinRms(pins, rest, rest), surfaceBeforeMm:before.p95, stages:[]
  }
  const data = new Float64Array(n * 3), weights = new Float64Array(n), limited = new Uint8Array(n)
  options.onProgress?.('按定位点平滑变形')
  const seed = {pin:4, bend:1, stretch:.012, damping:0, iterations:180}
  let current = guardedStep(mesh, rest, solveStep(mesh, rest, pins, seed, data, weights), .025, limited)
  for (const stage of stages) {
    options.onProgress?.('稠密拟合 · ' + stage.name)
    const step = {...stage, pin:12, damping:.035, iterations:35}
    let matched = 0
    for (let i = 0; i < stage.passes; ++i) {
      matched = project(mesh, scan, current, stage, influence, before.sign, data, weights)
      if (matched / free.length < .45) throw Error('可匹配的头部表面不足 45%，请检查对齐和头模覆盖范围。')
      const delta = solveStep(mesh, current, pins, step, data, weights)
      current = guardedStep(mesh, current, delta, stage.cap, limited)
    }
    stats.stages.push({name:stage.name, matched, pinRmsMm:pinRms(pins, rest, current)})
  }
  if (mesh.neck.length) {
    options.onProgress?.('沿头颈曲面平滑过渡')
    const blend = blendNeck(mesh, current, limited)
    current = blend.positions
    stats.neckBandVertices = blend.count
  }
  const positions = Float64Array.from(base.positions)
  let maxMove = 0
  for (const v of free) {
    const i = 3 * v
    maxMove = Math.max(maxMove, Math.hypot(current[i] - rest[i], current[i + 1] - rest[i + 1], current[i + 2] - rest[i + 2]))
    for (let j = 0; j < 3; ++j) positions[3 * ids[v] + j] = current[i + j]
  }
  const {minAreaRatio, rejected} = areaCheck(rest, current, mesh.index)
  if (rejected) throw Error('形态变化期间三角面有翻转或塌陷风险，请调整定位点。')
  Object.assign(stats, {
    pinRmsMm:pinRms(pins, rest, current), surfaceAfterMm:measure(mesh, scan, current).p95,
    maxMoveMm:1000 * maxMove, minAreaRatio, guardVertices:limited.reduce((s,x) => s+x, 0)
  })
  return {positions, aligned, stats}
}
