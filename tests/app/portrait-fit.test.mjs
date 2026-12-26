import test from 'node:test'
import assert from 'node:assert/strict'
import {Matrix4, Vector3} from 'three'
import {fitHead} from '../../src/portrait-transfer/fit.js'
import {areaCheck, guardedStep} from '../../src/portrait-transfer/fit-guard.js'

// Independent analytic surfaces. The low-resolution patch uses non-contiguous
// global indices and includes an anchored bottom edge and unused body vertices.
function patch(n, height = 0, reverse = false) {
  const positions = new Float64Array(3 * (2 * n * n + 1)).fill(.24)
  const locked = new Uint8Array(positions.length / 3), faces = []
  const id = (x,y) => 1 + (n * y + x) * 2
  for (let y = 0; y < n; ++y) for (let x = 0; x < n; ++x) {
    const u = 2 * x / (n - 1) - 1, v = 2 * y / (n - 1) - 1
    const i = id(x,y)
    positions.set([u * .07, 1.6 + v * .08, .04 - .008 * u * u + height * Math.exp(-4*u*u - 5*v*v)], i * 3)
    if (!y) locked[i] = 1
    if (x && y) {
      const a = id(x - 1,y - 1), b = id(x,y - 1), c = id(x - 1,y)
      faces.push(a,b,i, a,i,c)
    }
  }
  const index = Uint32Array.from(reverse ? faces.reverse() : faces)
  return {positions, index, locked, id}
}

function points(mesh, ids) {
  return ids.map(([x,y]) => {
    const k = 3 * mesh.id(x,y)
    return mesh.positions.slice(k, k + 3)
  })
}

function marks(a, b, ids, mul = 1) {
  const dest = points(b, ids.map(([x,y]) => [mul * x, mul * y]))
  return points(a, ids).map((base, i) => ({base, source:dest[i]}))
}

test('fit aligns frames and scale without mutating geometry or introducing a reflection', () => {
  const base = patch(13), source = patch(13)
  const pose = new Matrix4().makeRotationY(.27).scale(new Vector3(.82, .82, .82)).setPosition(.02, -.7, .06)
  const p = new Vector3()
  for (let i = 0; i < source.positions.length; i += 3)
    p.fromArray(source.positions,i).applyMatrix4(pose).toArray(source.positions,i)
  const original = structuredClone({a:base.positions, b:source.positions, i:source.index})
  const pairs = marks(base, source, [[1,3],[2,8],[6,10],[9,4],[6,6]])
  const {positions, aligned, stats} = fitHead(base, source, pairs)
  assert.ok(Math.abs(stats.scale - 1/.82) < 1e-10)
  assert.ok(new Matrix4().fromArray(stats.matrix).determinant() > 0)
  assert.ok(stats.maxMoveMm < 1e-8)
  assert.ok(aligned.every((v,i) => Math.abs(v - base.positions[i]) < 1e-12))
  assert.notEqual(positions, base.positions)
  assert.deepEqual({a:base.positions, b:source.positions, i:source.index}, original)
})

test('nonrigid fit follows the higher-resolution shape with reversed winding and fixed seam', () => {
  const base = patch(21), source = patch(41, .008, true)
  const pairs = marks(base, source, [[2,5],[4,17],[17,6],[16,15],[10,10]], 2)
  const updates = []
  const {positions, aligned, stats} = fitHead(base, source, pairs, {prealigned:true, onProgress:msg => updates.push(msg)})
  assert.deepEqual(aligned, source.positions)
  assert.equal(stats.activeVertices, 420)
  assert.equal(stats.lockedVertices, 21)
  assert.equal(stats.stages.length, 4)
  assert.ok(updates.length >= 4)
  assert.ok(stats.surfaceAfterMm < .15 * stats.surfaceBeforeMm)
  assert.ok(stats.pinRmsMm < .15 * stats.pinRmsBeforeMm)
  assert.ok(stats.maxMoveMm > 7.7 && stats.maxMoveMm < 8.5)
  assert.ok(stats.minAreaRatio >= .08)
  assert.deepEqual(JSON.parse(JSON.stringify(stats)), stats)
  for (let i = 0; i < positions.length; ++i) {
    const v = Math.floor(i / 3)
    if (v % 2 === 0 || base.locked[v]) assert.equal(positions[i], base.positions[i])
  }
})

test('an interior barycentric pin pulls along the surface even when the projected shape is unchanged', () => {
  const base = patch(11), source = patch(11)
  const pairs = marks(base,source,[[2,3],[7,3],[2,8],[7,8]])
  const mid = ([a,b]) => a.map((v,i) => .5 * (v + b[i]))
  const start = mid(points(base, [[4,5],[5,6]]))
  const end = start.slice()
  end[1] += .003
  pairs.push({base:start, source:end})
  const {positions,stats} = fitHead(base, source, pairs, {prealigned:true})
  const finish = mid(points({...base,positions}, [[4,5],[5,6]]))
  assert.ok(Math.abs(finish[1] - end[1]) < .0006)
  assert.ok(stats.pinRmsMm < .25 * stats.pinRmsBeforeMm)
})

test('area check catches an inversion between valid endpoints and limits only affected vertices', () => {
  const rest = new Float64Array([0,0,0,.004,0,0,0,.004,0, .1,0,0,.11,0,0,.1,.01,0])
  const end = new Float64Array([0,0,0,-.008,0,0,0,-.004,0, .1,0,.001,.11,0,.001,.1,.01,.001])
  const index = Uint32Array.of(0,1,2,3,4,5)
  const mesh = {rest, index, n:6, free:[0,1,2,3,4,5]}
  const limited = new Uint8Array(6)
  const unsafe = areaCheck(rest, end, index)
  assert.equal(unsafe.rejected, 1)
  assert.ok(unsafe.minAreaRatio < 0)
  const moved = guardedStep(mesh, rest, end.map((v,i) => v - rest[i]), .02, limited)
  assert.equal(areaCheck(rest, moved, index).rejected, 0)
  assert.deepEqual(moved.slice(9),end.slice(9))
  assert.deepEqual(limited, Uint8Array.of(1,1,1,0,0,0))
})

test('rejects invalid topology, collinear marks, remote marks and reflected registration', () => {
  const base = patch(7), source = patch(7)
  const pairs = marks(base,source,[[1,1],[5,1],[3,5]])
  assert.throws(() => fitHead(base,source,pairs.slice(0,2)), /三对/)
  assert.throws(() => fitHead(base,source,marks(base,source,[[1,2],[1,3],[1,4]])), /共线/)
  assert.throws(() => fitHead(base,{...source,index:Uint32Array.of(0,1,2345)},pairs), /索引/)
  assert.throws(() => fitHead({...base,index:Uint32Array.of(0,1,1)},source,pairs), /退化/)
  assert.throws(() => fitHead(base,source,pairs.map(p=>({...p,source:[NaN,0,0]}))), /坐标/)
  assert.throws(() => fitHead(base,source,pairs.map(p=>({...p,source:p.source.map((v,i)=>i===2?v+.02:v)})),{prealigned:true}), /偏离/)
  assert.throws(() => fitHead(base,source,pairs.map(p=>({...p,source:p.source.map((v,i)=>i===0?-v:v)}))), /比例或方向/)
})

test('neckline IDs anchor exactly and smoothly restore the rest surface over the first 90 mm', () => {
  const base = patch(21), source = patch(41, .008)
  const pairs = marks(base, source, [[2,5],[4,17],[17,6],[16,15],[10,10]], 2)
  const before = fitHead(base, source, pairs, {prealigned:true})
  const neck = Uint32Array.from({length:21}, (_,i) => base.id(i,0))
  const {positions,stats} = fitHead({...base,neck,locked:undefined}, source, pairs, {prealigned:true})
  assert.equal(stats.lockedVertices, neck.length)
  assert.ok(stats.neckBandVertices > neck.length)
  assert.ok(stats.minAreaRatio >= .08)
  // Vertical edges are exactly 8 mm. The first free row is completely
  // restored, halfway through the band it is partial, then there is no fade.
  for (let y = 0; y <= 20; ++y) {
    const k = base.id(10,y) * 3 + 2
    const t = Math.max(0,Math.min(1,(8 * y - 10) / 80))
    const expected = base.positions[k] + t*t*(3-2*t)*(before.positions[k] - base.positions[k])
    assert.ok(Math.abs(positions[k] - expected) < 1e-12)
  }
  assert.throws(() => fitHead({...base,neck:[0]},source,pairs), /颈缝索引/)
})

test('ear folds stay intact against a smooth reference, without dropping them from the error metric', () => {
  const base = patch(21), source = patch(41, .007)
  const pairs = marks(base, source, [[6,5],[6,15],[14,5],[14,15],[10,10]], 2)
  // The scan misses both raised folds. Independent projections onto the flat
  // surface would erase them even though the surrounding face aligns well.
  const ears = []
  for (const x of [0,1,2,18,19,20]) for (let y = 7; y <= 13; ++y) {
    const id = base.id(x,y)
    base.positions[3 * id + 2] += (x === 1 || x === 19) ? .009 : .005
    ears.push(id)
  }
  const neck = Uint32Array.from({length:21}, (_,i) => base.id(i,0))
  const plain = fitHead({...base,neck}, source, pairs, {prealigned:true})
  const {positions,stats} = fitHead({...base, neck, ears:Uint32Array.from(ears)}, source, pairs, {prealigned:true})
  assert.equal(stats.protectedEarVertices, ears.length)
  assert.equal(stats.lockedVertices, neck.length + ears.length)
  assert.ok(stats.earP95Mm > 8)
  assert.ok(stats.surfaceAfterMm > 4)
  assert.ok(stats.minAreaRatio >= .08)
  for (const id of [...neck, ...ears]) for (let k = 3 * id; k < 3 * id + 3; ++k)
    assert.equal(positions[k],base.positions[k])
  const mid = 3 * base.id(10,13) + 2
  assert.ok(Math.abs(positions[mid] - plain.positions[mid]) < .0002)
  assert.ok(positions[mid] - base.positions[mid] > .003)
  const fold = 3 * base.id(1,10) + 2
  assert.ok(positions[fold] - plain.positions[fold] > .003)
  assert.throws(() => fitHead({...base, ears:[0]},source,pairs), /耳廓索引/)
})
