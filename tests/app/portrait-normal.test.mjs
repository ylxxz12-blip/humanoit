import test from 'node:test'
import assert from 'node:assert/strict'
import {normalProjector} from '../../src/portrait-transfer/native-normal.js'
import {bakeSurface} from '../../src/portrait-transfer/bake.js'

const positions=Float32Array.of(0,0,0, .1,0,0, 0,.1,0)
const index=Uint32Array.of(0,1,2)
const uv=Float32Array.of(0,0,1,0,0,1)
const source={index,positions,texture:{uv},normal:{scale:1}}
const image={data:Uint8Array.of(204,128,230,255),width:1,height:1}
function pixel(coords=uv,tex=image,dx=false,scale=1,p=positions){
  const layer=normalProjector({...source,normal:{scale}},{positions:p,index,coords},tex,8,dx)
  layer.project(0,0,0,0,0,1)
  return Array.from(layer.data.slice(0,3))
}

test('native normals follow rotations, mirrors, tangent scale and texture orientation',()=>{
  const forward=pixel(),rotated=pixel([0,0,0,1,1,0]),mirrored=pixel([1,0,0,0,1,1])
  assert.ok(forward[0]>200&&rotated[1]<55&&mirrored[0]<55)
  assert.ok(pixel(uv,image,false,.5)[0]<forward[0])
  assert.ok(pixel(uv,image,false,-1)[0]<55)
  const green={...image,data:[128,204,230,255]}
  assert.ok(pixel(uv,green)[1]<55)
  assert.ok(pixel(uv,green,true)[1]>200)
  assert.deepEqual(pixel(new Float32Array(6)),[128,128,255])
  assert.deepEqual(pixel(uv,image,false,1,[0,0,0, 0,.1,0, .1,0,0]),[128,128,255])
  assert.deepEqual(pixel(uv,image,false,1,[0,0,0, .1,0,0, 0,.08,.06]),forward)
})

test('normal padding follows the color coverage without changing albedo or collar fallback',()=>{
  const target={positions,index,coords:uv.map(t=>.25+t*.5)}
  const normal=normalProjector(source,target,image,32)
  const chart={count:1,coords:target.coords}
  const base=bakeSurface(source,target,image,32,null,chart)
  const projected=bakeSurface(source,target,image,32,null,{...chart,normal:normal.data,
    pack:(data,k,u,v,q,d,id,i)=>normal.project(k,u,v,id,i,1)})
  assert.deepEqual(projected.data,base.data)
  const at=(x,y)=>normal.data[4*(y*32+x)]
  assert.equal(at(0,0),128)
  assert.ok(at(9,9)>200)
  assert.equal(at(7,9),at(9,9))
})
