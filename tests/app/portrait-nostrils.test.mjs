import test from 'node:test'
import assert from 'node:assert/strict'
import {checkNostrils,extendNostrils,nostrilPatch} from '../../src/portrait-transfer/nostrils.js'
import {readMorph,writeMorph} from '../../src/portrait-transfer/g2.js'

// A synthetic recessed square with a ring, four interior points, and two
// unrelated locked vertices. The origin is offset to exercise global IDs.
function fixture(){
  const positions=new Float64Array(3*18)
  const quads=[],rim=new Set()
  for(let j=0;j<4;j++)for(let i=0;i<4;i++){
    const v=1+j*4+i
    const edge=!i||!j||i===3||j===3
    positions.set([i*.002,j*.002,edge?0:-.002],3*v)
    if(edge)rim.add(v)
    if(i<3&&j<3)quads.push([v,v+1,v+5,v+4])
  }
  const other=new Set([0,...rim,17])
  const locked=new Uint8Array(18)
  locked[0]=locked[17]=1
  return {positions,quads,rim,other,locked,nostrils:nostrilPatch(quads,rim,other)}
}

test('harmonic displacements follow the rim and preserve depth, numbering and locked vertices through VMB',()=>{
  const base=fixture()
  const {nostrils,positions,rim}=base
  assert.deepEqual(new Set(nostrils.inside),new Set([6,7,10,11]))
  assert.deepEqual(new Set(nostrils.neighbours[0]),new Set([2,5,7,10]))
  const moved=positions.slice()
  const shift=v=>.003+.05*positions[3*v]
  for(const v of rim)moved[3*v+2]+=shift(v)
  const start=moved.slice()
  extendNostrils(base,moved)
  const {vmi,vmb}=writeMorph(base,moved,'Test')
  const decoded=readMorph(base,vmi,vmb)
  for(let v=0;v<18;v++){
    if(!nostrils.inside.includes(v))assert.equal(moved[3*v+2],start[3*v+2])
    if(!base.locked[v])assert.ok(Math.abs(decoded[3*v+2]-positions[3*v+2]-shift(v))<1e-9)
    else assert.equal(decoded[3*v+2],positions[3*v+2])
  }
  const report=checkNostrils(base,decoded)
  assert.equal(report.interiorVertices,4)
  assert.equal(report.triangles,18)
  assert.equal(report.rejected,0)
})

test('reject missing rims, isolated islands and shared interior vertices',()=>{
  const {quads,rim,other}=fixture()
  assert.throws(()=>nostrilPatch(quads,new Set([...rim,18]),other),/边界/)
  assert.throws(()=>nostrilPatch([...quads,[18,19,20]],rim,other),/孤立面/)
  assert.throws(()=>nostrilPatch(quads,rim,new Set([...other,6])),/重叠/)
})

test('the slider guard catches a collapsed midpoint even when the final triangle is valid',()=>{
  const base={positions:Float64Array.of(0,0,0,.001,0,0,0,.001,0),
    nostrils:nostrilPatch([[0,1,2]],new Set([0,1]),new Set([0,1]))}
  assert.equal(checkNostrils(base,base.positions).minAreaRatio,1)
  assert.throws(()=>checkNostrils(base,base.positions.map(x=>-x)),/塌陷/)
})
