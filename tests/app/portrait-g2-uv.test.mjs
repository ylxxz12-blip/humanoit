import test from 'node:test'
import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {zipSync} from 'fflate'
import {attachUV,inspectG2,readG2} from '../../src/portrait-transfer/g2.js'

const root='/data/DAZ 3D/Genesis 2/Female/'
const geometry=root+'Genesis2Female.dsf'
const base=root+'UV Sets/DAZ 3D/Base/Base Female.dsf'
const count=21556,first=count-3841
const bytes=doc=>new TextEncoder().encode(JSON.stringify(doc))
const table=values=>({count:values.length,values})

// A tube with a 52-vertex boundary and a separate strip. Place an unrelated
// body polygon first to distinguish global polygon IDs from head-only IDs.
function fixture(){
  const vertices=Array.from({length:first},(_,i)=>[i%100,Math.floor(i/100),0])
  const polys=[[0,5,0,1,101,100]]
  for(let y=0;y<73;y++)for(let x=0;x<52;x++){
    const i=vertices.length,j=i+(x===51?-51:1)
    const a=x/52*2*Math.PI
    vertices.push([Math.cos(a),150+y/2,Math.sin(a)])
    if(y<72)polys.push([0,x%5,i,j,j+52,i+52])
  }
  for(let y=0;y<3;y++)for(let x=0;x<15;x++){
    const i=vertices.length
    vertices.push([x,160+y,0])
    if(x===14||y===2)continue
    if(y||x>=8)polys.push([0,4,i,i+1,i+16])
    polys.push([0,4,i,i+16,i+15])
  }
  for(let i=0;polys.length<21098;i++)polys.push([0,5,i,i+1,i+101,i+100])
  return {asset_info:{id:encodeURI(geometry)},geometry_library:[{
    vertices:table(vertices),polylist:table(polys),default_uv_set:encodeURI(base+'#Base Female'),
    polygon_groups:table(['surface']),polygon_material_groups:table(['Neck','Head','Ears','Lips','Face','Body'])
  }]}
}

function uvFile(){
  const uvs=Array.from({length:count},(_,i)=>[i%100/100,Math.floor(i/100)/300])
  uvs.push([1.25,.75],[1.875,.125])
  return {asset_info:{id:encodeURI(base)},uv_set_library:[{
    id:'Base Female',vertex_count:count,uvs:table(uvs),polygon_vertex_indices:[[1,first,count],[1,first+53,count+1]]
  }]}
}

test('DIM archive picks Base Female, preserves V direction, tile and original polygon seams on both quad halves',async()=>{
  const other=base.replace('Base Female','Victoria 5')
  const file=uvFile()
  const geo=fixture()
  geo.uv_set_library=[{id:'Victoria 5'}]
  const packed=zipSync({
    ['Content'+geometry]:gzipSync(bytes(geo)),
    ['Content'+other]:Uint8Array.of(0),
    ['Content'+base]:gzipSync(bytes(file))
  })
  const result=await inspectG2(packed)
  assert.equal(result.uvError,undefined)
  assert.equal(result.uvLabel,'Base Female')
  assert.ok(result.uv instanceof Float32Array)
  assert.equal(result.uv.length,result.index.length*2)
  assert.equal(result.materials.length,result.index.length/3)
  assert.deepEqual(result.materials.slice(0,10),['neck','neck','head','head','ears','ears','lips','lips','face','face'])
  const raw=file.uv_set_library[0].uvs.values
  assert.deepEqual(result.uv.slice(0,14),Float32Array.from([
    ...raw[count],...raw[first+1],...raw[count+1],...raw[count],...raw[count+1],...raw[first+52],...raw[first+1]
  ]))
  assert.deepEqual(result.uv.slice(22,24),Float32Array.from(raw[first+53]))
  await assert.rejects(readG2(packed),/拓扑/)
})

test('standalone UV attachment and embedded library agree, invalid replacements keep valid UVs',async()=>{
  const input=fixture(),doc=uvFile()
  const plain=await inspectG2(bytes(input))
  assert.match(plain.uvError,/Base Female/)
  assert.equal(plain.uv,undefined)
  assert.equal(await attachUV(plain,bytes(doc)),plain)
  assert.equal(plain.uvError,undefined)
  input.geometry_library[0].default_uv_set='#Base%20Female'
  const set=doc.uv_set_library[0]
  input.uv_set_library=[{id:'other'}, {...set,uvs:set.uvs.values,polygon_vertex_indices:table(set.polygon_vertex_indices)}]
  const embedded=await inspectG2(bytes(input))
  assert.deepEqual(embedded.uv,plain.uv)
  const original=plain.uv
  for(const change of [
    d=>d.asset_info.id=encodeURI(base.replace('Base Female','Victoria 5')),
    (_,s)=>s.vertex_count--,
    (_,s)=>s.uvs.count--,
    (_,s)=>s.uvs.values[first][1]=null,
    (_,s)=>s.polygon_vertex_indices.push([1,first,0]),
    (_,s)=>s.polygon_vertex_indices[0]=[1,0,0],
    (_,s)=>s.polygon_vertex_indices[0]=[1,first,count+2],
    (_,s)=>s.polygon_vertex_indices[0]=[21098,first,0]
  ]){
    const bad=uvFile()
    change(bad,bad.uv_set_library[0])
    await assert.rejects(attachUV(plain,bytes(bad)),/UV|Base Female/)
    assert.equal(plain.uv,original)
  }
})

test('missing or damaged UV entry leaves the Morph path usable and allows local repair',async()=>{
  const raw=bytes(fixture())
  for(const members of [
    {['Content'+base.replace('Base Female','Victoria 5')]:bytes(uvFile())},
    {['Content'+base]:Uint8Array.of(31,139,0)},
    {['Content'+base]:bytes(uvFile()),['Copy'+base]:bytes(uvFile())}
  ]){
    const result=await inspectG2(zipSync({['Content'+geometry]:raw,...members},{level:0}))
    assert.equal(result.uv,undefined)
    assert.ok(result.uvError)
    assert.equal(result.index.length,7536*3)
    await attachUV(result,gzipSync(bytes(uvFile())))
    assert.equal(result.uvLabel,'Base Female')
  }
})
