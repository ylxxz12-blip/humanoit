// Optional cross-repository smoke test. Supply one authorized, local portrait.
// Exercise the actual GNM and Blender executables without retaining the input.
import assert from 'node:assert/strict'
import {readFile,stat} from 'node:fs/promises'
import {createServer,request} from 'node:http'
import {portraitRoutes} from '../portrait.mjs'

const file=process.argv[2]
if(!file||process.argv.length!==3)throw Error('Usage: node scripts/qa/portrait-local.mjs PHOTO')
const info=await stat(file)
assert.ok(info.isFile()&&info.size>0&&info.size<=12*1024*1024,'Use a JPEG or PNG up to 12 MiB')
const server=createServer(portraitRoutes())
await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
const origin='http://127.0.0.1:'+server.address().port
const url=origin+'/portrait/'

async function post(path,body){
  // GNM weights and Cycles preparation can outlast the fetch header timeout.
  const result=await new Promise((resolve,reject)=>{
    request(url+path,{method:'POST',headers:{origin,'x-portrait':'1'}},response=>{
      const parts=[]
      response.on('data',chunk=>parts.push(chunk))
      response.on('error',reject)
      response.on('end',()=>resolve({status:response.statusCode,bytes:Buffer.concat(parts)}))
    }).on('error',reject).end(body)
  })
  const data=JSON.parse(result.bytes)
  assert.equal(result.status,200,data.error)
  return data
}

async function model(path){
  const response=await fetch(url+path)
  assert.equal(response.status,200)
  const bytes=Buffer.from(await response.arrayBuffer())
  assert.equal(bytes.toString('ascii',0,4),'glTF')
  assert.equal(bytes.readUInt32LE(4),2)
  assert.equal(bytes.readUInt32LE(8),bytes.length)
  const gltf=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)))
  const head=gltf.meshes.find(m=>m.name==='Skin')
  assert.ok(head)
  const prim=head.primitives[0]
  const positions=gltf.accessors[prim.attributes.POSITION]
  const indices=gltf.accessors[prim.indices]
  assert.ok(indices.count>0&&indices.count%3===0)
  if(path.endsWith('/skin.glb')){
    const material=gltf.materials[prim.material]
    assert.ok(material.pbrMetallicRoughness.baseColorTexture&&material.normalTexture)
  }
  return {min:positions.min,max:positions.max,corners:indices.count}
}

let id
try{
  id=(await post('new',await readFile(file))).id
  assert.ok(id)
  console.log('GNM registration ready')
  const path=id+'/refine-v18'
  const report=await post(path)
  assert.equal(report.stage,18)
  assert.deepEqual(report.stages.map(s=>s.stage),Array.from({length:11},(_,i)=>8+i))
  for(const s of report.stages.slice(-3))assert.equal(s.moved,0)
  assert.deepEqual(await model(path+'/white.glb'),await model(path+'/skin.glb'))
  assert.deepEqual(await (await fetch(url+path+'/report.json')).json(),report)
  assert.deepEqual(await post(path),report)
  console.log('V8–V18, mesh bounds, PBR textures, downloads and cache passed')
}finally{
  try{
    if(id){
      assert.deepEqual(await post(id+'/delete'),{deleted:true})
      // A discarded ID no longer identifies a valid GET route.
      assert.equal((await fetch(url+id+'/refine-v18/white.glb')).status,403)
      console.log('Deleted job inaccessible')
    }
  }finally{
    server.close()
  }
}
