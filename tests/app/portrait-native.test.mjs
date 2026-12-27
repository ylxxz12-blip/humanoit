import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,Float32BufferAttribute,Group,Mesh} from 'three'
import {applyIrises,guardPortrait,nativeChart,portraitPins} from '../../src/portrait-transfer/native.js'
import {previewMotion,solveControls} from '../../src/portrait-transfer/native-expression.js'
import {bakeSurface} from '../../src/portrait-transfer/bake.js'
import {lidPigment,lidWeights} from '../../src/portrait-transfer/native-lids.js'

test('native face UV corners retain welded seam splits and skip body triangles',()=>{
  const body={indices:[0,1,2,3,2,1,4,5,6],baseIndex:[0,1,2,0,3,4,5],
    tileUV:[0,1,.5,1,.5,0,0,.5,1,0,1,0,1,0]}
  const template={face:{snapshot:{head:new Float32Array(9)}},reconstructedPositionsCm:Float32Array.of(0,0,0,100,0,0,100,100,0)}
  const {index,positions,coords}=nativeChart(body,template)
  assert.deepEqual([...index],[0,1,2,0,2,1])
  assert.equal(positions[3],1)
  assert.deepEqual([...coords],[0,0,1,0,1,1,0,.5,1,1,1,0])
  assert.throws(()=>nativeChart({...body,tileUV:[0,0]},template),/UV/)
})

test('conservative detail transfer limits a folded patch in both frames',()=>{
  const original=Float32Array.of(0,0,0,1,0,0,0,1,0)
  const delta=Float32Array.of(0,0,0,0,0,0,0,-2,0)
  const head=original.map((x,i)=>x+delta[i])
  const fit={face:{snapshot:{head}},vertexDeltasCm:delta,
    fittedPositionsCm:original.map(x=>x*2+1),reconstructedPositionsCm:head.map(x=>x*2+1)}
  const safe=guardPortrait({triangles:[0,1,2]},fit)
  assert.ok(safe.face.snapshot.head[7]>0)
  assert.equal(safe.reconstructedPositionsCm[7],2*safe.face.snapshot.head[7]+1)
  assert.equal(head[7],-1)
  assert.equal(safe.face.diagnostics.limitedVertices,3)
  delta[7]=-4
  assert.throws(()=>guardPortrait({triangles:[0,1,2]},fit),/35 毫米/)
})

test('native anchors are in cm, resolve by role and reject reflected layouts',()=>{
  const marks=Array.from({length:68},()=>[0,0,0])
  marks[36][0]=-.045;marks[39][0]=-.015;marks[42][0]=.018;marks[45][0]=.05
  marks[30][2]=.1;marks[8][1]=-.12;marks[48][0]=-.02;marks[54][0]=.02
  marks[37][1]=.01;marks[38][1]=.02
  const available=Array.from({length:34},(_,i)=>({name:'P'+(i+1),region:'head',index:i+2})).reverse()
  const pins=portraitPins(marks,available)
  assert.equal(new Set(pins.map(p=>p.index)).size,15)
  assert.deepEqual(pins.find(p=>p.index===8).position,[0,1.5,0])
  assert.equal(marks[36][0],-.045)
  assert.throws(()=>portraitPins(marks.map(([x,y,z])=>[-x,y,z]),available),/定位/)
})

test('the iris transfer preserves per-eye pupil controls and rejects invalid colours',()=>{
  const look={eyeSides:{left:{eyePupil:21,eyeColor:'#010101'}}}
  const pair={left:{radiusMm:6.04,srgb:[10,17,255]},right:{radiusMm:5,srgb:[80,32,0]}}
  applyIrises(look,pair,1)
  assert.equal(look.eyeIris,50)
  assert.equal(look.eyeColor,'#0a11ff')
  assert.deepEqual(look.eyeSides.left,{eyePupil:21})
  assert.equal(look.eyeSides.right.eyeColor,'#502000')
  assert.ok(look.eyeSides.right.eyeIris<50)
  pair.right.srgb[0]=-1
  assert.throws(()=>applyIrises(look,pair,1),/虹膜/)
})

test('preview sampling respects relative shape weights without mutating the rest surface',()=>{
  const root=new Group(),g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3))
  g.morphTargetsRelative=true
  g.morphAttributes.position=[new Float32BufferAttribute([0,.002,0,0,0,0,0,0,0],3)]
  const skin=new Mesh(g)
  skin.name='Portrait';root.add(skin)
  assert.equal(previewMotion(root),undefined)
  skin.morphTargetInfluences[0]=.5
  const {rest,posed}=previewMotion(root).skin
  assert.ok(Math.abs(posed[1]-.001)<1e-8)
  assert.equal(rest[1],0)
  assert.equal(skin.morphTargetInfluences[0],.5)
  const solution=solveControls([-3,6,-1],{lookX:[10,0,0],smile:[0,10,0],squint:[0,0,1]})
  assert.ok(Math.abs(solution.lookX+.3)<.01&&Math.abs(solution.smile-.6)<.01)
  assert.equal(solution.squint,undefined)
})

test('native collar allowance cannot extend the face projection range',()=>{
  const index=Uint32Array.of(0,1,2),uv=Float32Array.of(0,0,1,0,0,1)
  const positions=Float32Array.of(0,0,0,1,0,0,0,1,0)
  const target={index,positions:positions.map((v,i)=>i%3===2?.025:v)}
  const source={index,positions,texture:{uv}}
  const image={data:new Uint8ClampedArray([255,127,1,255]),width:1,height:1}
  const chart={coords:uv,count:1,collar:{start:-1},pack:(data,i)=>data[i+3]=91}
  assert.throws(()=>bakeSurface(source,target,image,32,null,chart),/皮肤/)
  chart.collar.start=2
  const result=bakeSurface(source,target,image,32,null,chart)
  assert.deepEqual([...result.data.slice(0,4)],[255,127,1,91])
  assert.ok(result.stats.projected>0)
})

test('a missing lower neck receives body colour without masking face holes',()=>{
  const index=Uint32Array.of(0,1,2,3,4,5),uv=Float32Array.of(0,0,1,0,0,1,1,1,0,1,1,0)
  const positions=Float32Array.of(0,0,0,1,0,0,0,.3,0,1,1,0,0,1,0,1,.7,0)
  const target={index,positions:positions.map((v,i)=>i<9&&i%3===2?.09:v)}
  const source={index,positions,texture:{uv}}
  const image={data:new Uint8ClampedArray([255,127,1,255]),width:1,height:1}
  const chart={coords:uv,count:2,collar:{start:.4,fill:(data,k)=>data.set([91,62,46,140],k)}}
  const {data,stats}=bakeSurface(source,target,image,32,null,chart)
  assert.ok(stats.bodyFallback>0&&stats.projected>0)
  assert.equal(stats.projected+stats.bodyFallback,stats.texels)
  assert.deepEqual([...data.slice(0,4)],[91,62,46,140])
  chart.collar.start=-1
  assert.throws(()=>bakeSurface(source,target,image,32,null,chart),/皮肤/)
})

test('lid pigment corrects dark fold samples without crossing the lashes',()=>{
  const index=[0,1,2,2,3,4]
  const lids=lidWeights(index,5,[
    {name:'crv_eyefold_l',indices:[0]},
    {name:'crv_eyelid_upper_l',indices:[2]}
  ])
  assert.ok(lids[1]>0)
  assert.deepEqual([...lids.slice(2)],[0,0,0])
  const marks=Array.from({length:68},()=>[0,0,0])
  marks[36]=[-.045,0,0]; marks[39]=[-.015,0,0]
  marks[37]=marks[38]=[-.03,0,0]
  const pigment=lidPigment({index,lids},marks)
  const data=Uint8ClampedArray.of(160,120,100,90,20,15,8,83,20,15,8,91,161,134,124,104)
  const sample=(k,y,r,s,t)=>pigment.sample(data,k,{x:-.03,y,z:0},0,r,s,t)
  sample(0,.006,1,0,0)
  sample(4,0,0,1,0)
  sample(8,0,0,0,1)
  sample(12,0,1,0,0)
  pigment.finish(data)
  assert.ok(data[4]>100&&data[4]<160)
  assert.deepEqual([...data.slice(7)],[83,20,15,8,91,161,134,124,104])
})
