import test from 'node:test'
import assert from 'node:assert/strict'
import {bakeFace,bakeNeck,faceUV} from '../../src/portrait-transfer/bake.js'
import {raster} from '../../src/portrait-transfer/view.js'

// The two squares have opposite diagonals and different indices. A UV copy
// or vertex-to-vertex transfer would invert the vertical colour ramp.
const a=new Float64Array([0,0,0,.1,0,0,.1,.1,0,0,.1,0])
const source={positions:a,index:Uint32Array.of(0,1,2,0,2,3),
  texture:{uv:Float32Array.of(0,1,1,1,1,0,0,1,1,0,0,0)}}
const target={positions:a.slice(),index:Uint32Array.of(3,0,1,3,1,2),
  uv:Float32Array.of(2,1,2,0,3,0,2,1,3,0,3,1),materials:['lips','face']}
const image={width:2,height:2,data:Uint8ClampedArray.of(
  250,0,0,255,0,250,0,255,0,0,250,255,250,250,0,255)}
const px=({width,data},x,y)=>[...data.slice(4*(width*y+x),4*(width*y+x)+3)]

test('upper neck is tinted, the lower ring fades out and other UVs remain transparent',()=>{
  const neck={...target,materials:['neck','head'],neck:Uint32Array.of(0,1),
    uv:target.uv.map(v=>v>=2?(v-2)*.5+.25:v*.5+.25)}
  const out=bakeNeck(source,neck,image,128)
  const alpha=(x,y)=>out.data[4*(128*y+x)+3]
  assert.equal(alpha(64,34),255)
  assert.equal(alpha(64,93),0)
  assert(alpha(64,62)>alpha(64,79)&&alpha(64,79)>0)
  assert.equal(alpha(64,10),0)
  assert.equal(alpha(8,53),0)
  assert.equal(alpha(31,34),255)
  assert.throws(()=>bakeNeck(source,{...neck,neck:[]},image,128),/缺少颈缝/)
  const view=raster(neck,{center:[.05,.05,0],width:.1},0,128,
    {uv:new Float32Array(12).fill(NaN),decal:{uv:out.uv,image:out}})
  const rgb=(x,y)=>Array.from(view.rgba.slice(4*(y*128+x),4*(y*128+x)+3))
  assert(rgb(10,10)[0]>150)
  assert.equal(rgb(10,122)[0],rgb(10,122)[2])
})

test('bake uses closest surface in 3D, glTF top-left, DSON bottom-left and a single UDIM offset',()=>{
  const p=target.positions.slice()
  for(let i=2;i<p.length;i+=3)p[i]+=.001
  const out=bakeFace(source,{...target,positions:p},image,32)
  assert.equal(out.stats.projected,32*32)
  assert.equal(out.stats.overlap,0)
  assert.deepEqual(px(out,3,3),[250,0,0])
  assert.deepEqual(px(out,29,3),[0,250,0])
  assert.deepEqual(px(out,3,29),[0,0,250])
  assert.deepEqual(px(out,29,29),[250,250,0])
  assert.deepEqual(target.positions,a)
  const view=raster(target,{center:[.05,.05,0],width:.1},0,32,{uv:out.uv,image:out})
  assert.ok(view.rgba[4*(32*3+3)]>150)
  assert.ok(view.rgba[4*(32*29+3)+2]>150)
})

test('the two sides of a welded seam keep separate colours and head/ear/neck triangles cannot write into FaceD',()=>{
  const split={...source,texture:{uv:Float32Array.of(0,0,0,0,0,0,1,0,1,0,1,0)}}
  const base={...target,index:Uint32Array.from([...target.index,...target.index,3,1,2]),
    uv:Float32Array.from([...target.uv,...target.uv,...target.uv.slice(0,6)]),
    materials:['lips','face','head','neck','ears']}
  const out=bakeFace(split,base,image,32)
  assert.equal(out.stats.triangles,2)
  assert.deepEqual(px(out,5,5),[0,250,0])
  assert.deepEqual(px(out,27,26),[250,0,0])
  assert.ok(out.uv.slice(12).every(Number.isNaN))
  const isolated=bakeFace(source,{...target,uv:target.uv.map(x=>.125+.75*(x>=2?x-2:x))},image,32)
  assert.deepEqual(px(isolated,3,8),px(isolated,4,8))
})

test('rejects invalid UVs, duplicate coverage or a disconnected source before publishing a texture',()=>{
  assert.throws(()=>faceUV({...target,uv:null}),/缺少/)
  assert.throws(()=>faceUV({...target,materials:['head','neck']}),/Face/)
  const bad=target.uv.slice()
  bad[0]=4
  assert.throws(()=>faceUV({...target,uv:bad}),/边界/)
  assert.throws(()=>bakeFace(source,{...target,uv:new Float32Array(12)},image,16),/覆盖/)
  const overlap=target.uv.slice()
  overlap.set(overlap.slice(0,6),6)
  assert.throws(()=>bakeFace(source,{...target,uv:overlap},image,16),/重叠/)
  assert.throws(()=>bakeFace(source,{...target,positions:a.map(x=>x+1)},image,16),/对应皮肤/)
})
