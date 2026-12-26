import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {gzipSync} from 'node:zlib'
import {zipSync} from 'fflate'
import {inspectG2,readG2,readMorph,writeMorph} from '../../src/portrait-transfer/g2.js'

const bytes=obj=>new TextEncoder().encode(JSON.stringify(obj))
const path='Content/data/DAZ 3D/Genesis 2/Female/Genesis2Female.dsf'
const offset=21556-3841
const table=values=>({count:values.length,values})

// Procedural tube and a plane only. The tube has a 52-point lower rim and
// two small 21-point apertures plus a smaller cut. No real figure data.
function document(){
  const vertices=Array.from({length:offset},(_,i)=>[i%128,Math.floor(i/128),-10])
  const faces=[]
  function at(y,x){return offset+y*52+(x%(y===73?45:52))}
  for(let y=0;y<=73;y++)for(let x=0;x<(y===73?45:52);x++){
    const a=2*Math.PI*x/(y===73?45:52)
    vertices.push([8*Math.sin(a),140+y*.45,8*Math.cos(a)])
  }
  for(let y=0;y<72;y++)for(let x=0;x<52;x++){
    const a=at(y,x), b=at(y,x+1), c=at(y+1,x+1), d=at(y+1,x)
    const material=y<12?0:y>65?1:x===26?2:y===33?3:4
    const eye=y===50?Math.max(0,19-2*Math.min((x+13)%52,(x+48)%52)):0
    const mouth=y===32?Math.max(0,11-2*((x+3)%52)):0
    if(eye||mouth){
      const inside=eye?5:6
      faces.push([1,eye+mouth>1?inside:material,a,b,c])
      faces.push([1,inside,a,c,d])
    }else faces.push([1,material,a,b,c,d])
  }
  // Join rings of different lengths.
  for(let x=0;x<52;x++){
    const u=Math.floor(x*45/52), v=Math.floor((x+1)*45/52)
    const poly=[1,1,at(72,x),at(72,x+1),at(73,v)]
    if(v!==u)poly.push(at(73,u))
    faces.push(poly)
  }
  for(let i=0;faces.length<21098;i++)if(i%128!==127)faces.push([0,7,i,i+1,i+129,i+128])
  return {asset_info:{id:'/data/DAZ%203D/Genesis%202/Female/Genesis2Female.dsf'},
    geometry_library:[{id:'geometry',vertices:table(vertices),polylist:table(faces),
      polygon_groups:table(['body','head']),
      polygon_material_groups:table(['Neck','Head','Ears','Lips','Face','Sclera','InnerMouth','Body'])}]}
}

test('DSF keeps global numbering, Daz axes, seam locks and head skin only',async()=>{
  const doc=document(), raw=bytes(doc)
  const base=await inspectG2(raw)
  assert.equal(base.positions.length,21556*3)
  assert.deepEqual(base.positions.slice(offset*3,offset*3+3),Float64Array.of(0,1.4,.08))
  assert.equal(base.index.length,7536*3)
  assert.equal(Math.min(...base.index),offset)
  assert.equal(new Set(base.index).size,3841)
  assert.ok(base.locked.slice(0,offset+52).every(Boolean))
  assert.ok(base.locked.slice(offset+52).every(i=>i===0))
  assert.equal(base.neck.length,52)
  assert.equal(base.eyes.length,2)
  assert.equal(base.eyes[0].length,21)
  assert.ok(base.eyes[0].every(i=>base.positions[3*i]<0&&!base.locked[i]))
  assert.ok(base.eyes[1].every(i=>base.positions[3*i]>0&&!base.locked[i]))
  assert.ok(base.lips.length&&base.face.length)
  const compressed=gzipSync(raw)
  assert.deepEqual(await inspectG2(compressed),base)
  const packed=zipSync({'Preview/README':new Uint8Array(3),[path]:compressed})
  assert.deepEqual(await inspectG2(packed),base)
  const stored=zipSync({[path]:raw},{level:0})
  assert.deepEqual(await inspectG2(stored),base)
  stored[1024]^=1
  await assert.rejects(readG2(stored),/校验/)
  await assert.rejects(readG2(packed.slice(0,-10)),/ZIP/)
})

test('exact topology identity includes complete body polygon order and winding, not just counts',async()=>{
  const doc=document(), g=doc.geometry_library[0]
  const expected=createHash('sha256').update('vkit.g2f.topology.v1\0')
  const u64=Buffer.alloc(8)
  for(const count of [g.vertices.count,g.polylist.count]){
    u64.writeBigUInt64LE(BigInt(count))
    expected.update(u64)
  }
  for(const [,,...polygon] of g.polylist.values){
    const record=Buffer.alloc(1+4*polygon.length)
    record.writeUInt8(polygon.length)
    polygon.forEach((v,i)=>record.writeUInt32LE(v,1+4*i))
    expected.update(record)
  }
  const digest=expected.digest('hex')
  assert.equal((await inspectG2(bytes(doc))).topologySHA256,digest)
  await assert.rejects(readG2(bytes(doc)),/拓扑/)
  const poly=g.polylist.values.at(-1)
  ;[poly[2],poly[4]]=[poly[4],poly[2]]
  assert.notEqual((await inspectG2(bytes(doc))).topologySHA256,digest)
  await assert.rejects(readG2(bytes(doc)),/拓扑/)
})

test('DSF rejects other generations, unavailable input, malformed geometry and incompatible groups',async()=>{
  const doc=document(), g=doc.geometry_library[0]
  await assert.rejects(readG2(Uint8Array.of(0x1f,0x8b,0)),/gzip/)
  await assert.rejects(readG2(Uint8Array.of(0x50,0x4b)),/ZIP/)
  await assert.rejects(readG2(bytes({asset_info:{id:'Genesis8Female.dsf'}})),/Genesis 8/)
  await assert.rejects(readG2(zipSync({'Content/Genesis8Female.dsf':bytes({})})),/Genesis 8/)
  await assert.rejects(readG2(zipSync({[path]:bytes({}),['Copy/'+path]:bytes({})})),/多个/)
  g.vertices.count--
  await assert.rejects(readG2(bytes(doc)),/数量/)
  g.vertices.count++
  g.polylist.values[0][2]=21556
  await assert.rejects(readG2(bytes(doc)),/索引/)
  g.polylist.values[0][2]=offset
  g.polygon_material_groups.values[4]='EyeReflection'
  await assert.rejects(readG2(bytes(doc)),/头部/)
  g.polygon_material_groups.values[4]='Face'
  g.polylist.values[0][1]=-1
  await assert.rejects(readG2(bytes(doc)),/编号/)
  g.polylist.values[0][1]=0
  g.vertices.values.pop()
  g.vertices.count--
  await assert.rejects(readG2(bytes(doc)),/21,556/)
})

test('shape pair uses global skin IDs and can replay the fitted surface on the DSF',async()=>{
  const base=await inspectG2(bytes(document()))
  const fitted=base.positions.slice(), i=base.face[0]
  fitted[i*3]+=.001
  fitted[i*3+1]-=.002
  fitted[i*3+2]+=.004
  const {vmi,vmb}=writeMorph(base,fitted,'MyHead')
  assert.equal(vmb.length,20)
  assert.equal(new DataView(vmb.buffer).getUint32(4,true),i)
  const restored=readMorph(base,vmi,vmb)
  assert.ok(restored.every((x,k)=>Math.abs(x-fitted[k])<1e-9))
  assert.notEqual(base.positions[i*3],restored[i*3])
  fitted[base.neck[0]*3]+=.001
  assert.throws(()=>writeMorph(base,fitted,'MyHead'),/颈缝/)
})

const small={positions:new Float64Array(12),locked:Uint8Array.of(1,0,0,0)}

test('VMB bytes match independent little endian float32 reference in metres, X reflected once',()=>{
  const fitted=small.positions.slice()
  fitted.set([.25,.125,-.5],9)
  const {vmi,vmb}=writeMorph(small,fitted,'Sample')
  assert.deepEqual(JSON.parse(new TextDecoder().decode(vmi)),{
    id:'Sample',displayName:'Sample',group:'Humanoit',region:'Head',min:'0',max:'1',
    numDeltas:'1',isPoseControl:'false',formulas:[]})
  assert.deepEqual([...vmb],[1,0,0,0,3,0,0,0,0,0,128,190,0,0,0,62,0,0,0,191])
  const subview=new Uint8Array([0,...vmb,0]).subarray(1,-1)
  assert.deepEqual(readMorph(small,vmi,subview),fitted)
})

test('rejects invalid shapes, unsafe names, duplicate rows, locked vertices, broken or unpaired files',()=>{
  const fitted=small.positions.slice()
  fitted[4]=1
  fitted[7]=2
  assert.throws(()=>writeMorph(small,fitted,'../Test'),/命名/)
  assert.throws(()=>writeMorph(small,fitted.slice(3),'Test'),/数量/)
  assert.throws(()=>writeMorph(small,small.positions,'Test'),/没有位移/)
  const {vmi,vmb}=writeMorph(small,fitted,'Test')
  assert.throws(()=>readMorph(small,vmi,vmb.slice(0,-1)),/数量/)
  assert.throws(()=>readMorph(small,bytes({numDeltas:'1'}),vmb),/数量/)
  const data=new DataView(vmb.buffer)
  for(const i of [0,1,4]){
    data.setUint32(20,i,true)
    assert.throws(()=>readMorph(small,vmi,vmb),/索引/)
  }
  data.setUint32(20,2,true)
  data.setFloat32(24,Infinity,true)
  assert.throws(()=>readMorph(small,vmi,vmb),/非有限/)
  fitted[4]=NaN
  assert.throws(()=>writeMorph(small,fitted,'Test'),/坐标/)
})
