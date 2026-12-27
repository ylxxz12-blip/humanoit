import {test} from 'node:test'
import assert from 'node:assert/strict'
import {crc32,deflateSync} from 'node:zlib'
import {opticalProjector} from '../../src/portrait-transfer/native-optics.js'
import {readPNG} from '../../src/platform/read-png.js'
import {linearPng} from '../../src/platform/linear-png.js'
import {readHead,attachSkin,readNeutralHead} from '../../src/portrait-transfer/source.js'

const png=linearPng(Uint8Array.of(255,0,0,0,0,255),2,1,3)
const values=[0,0,1,0,1,1,0,1,.5,.25]
function example(change=()=>{},image=png){
  const data=new Uint8Array(Math.ceil((112+image.length)/4)*4)
  new Float32Array(data.buffer,0,15).set([0,0,0,1,0,0,1,1,0,0,1,0,0,0,0])
  new Uint16Array(data.buffer,60,6).set([0,1,2,4,2,3])
  new Float32Array(data.buffer,72,10).set(values)
  data.set(image,112)
  const material={baseColorTexture:{index:1,texCoord:1},baseColorFactor:[.5,1,.75,1]}
  const primitive={attributes:{POSITION:0,TEXCOORD_1:2},indices:1,material:1}
  const doc={
    nodes:[{name:'GNM',mesh:0}],meshes:[{primitives:[primitive]}],
    materials:[{pbrMetallicRoughness:{baseColorTexture:{index:0}}},{pbrMetallicRoughness:material}],
    textures:[{source:1},{source:0}],
    images:[{bufferView:3,mimeType:'image/png'},{uri:'ignored.png'}],
    accessors:[{componentType:5126,count:5,type:'VEC3',bufferView:0},
      {componentType:5123,count:6,type:'SCALAR',bufferView:1},
      {componentType:5126,count:5,type:'VEC2',bufferView:2}],
    buffers:[{byteLength:data.length}],
    bufferViews:[[0,60],[60,12],[72,40],[112,image.length]].map(([byteOffset,byteLength])=>({buffer:0,byteOffset,byteLength}))
  }
  change({doc,primitive,material,data})
  const raw=JSON.stringify(doc),json=raw.padEnd(Math.ceil(raw.length/4)*4)
  const glb=new ArrayBuffer(28+json.length+data.length)
  new Uint32Array(glb,0,5).set([0x46546c67,2,glb.byteLength,json.length,0x4e4f534a])
  new Uint8Array(glb,20,json.length).set(new TextEncoder().encode(json))
  new Uint32Array(glb,20+json.length,2).set([data.length,0x004e4942])
  new Uint8Array(glb,28+json.length).set(data)
  return glb
}

test('skin albedo follows the primitive material, UV set and seam splits on the welded mesh',()=>{
  const skin=readHead(example())
  const white=readHead(example(({doc,primitive,data})=>{
    doc.accessors[0].count=4
    delete primitive.material
    delete primitive.attributes.TEXCOORD_1
    new Uint16Array(data.buffer,60,6)[3]=0
  }))
  const joined=attachSkin(white,skin)
  assert.equal(white.texture,undefined)
  assert.equal(joined.positions,white.positions)
  assert.equal(joined.index,white.index)
  assert.equal(joined.marks,white.marks)
  const {mime,bytes,factor,uv}=joined.texture
  assert.equal(mime,'image/png')
  assert.deepEqual(bytes,png)
  assert.equal(bytes.buffer.byteLength,png.length)
  assert.deepEqual(factor,[.5,1,.75])
  assert.deepEqual(uv,Float32Array.of(0,0,1,0,1,1,.5,.25,1,1,0,1))
  assert.throws(()=>attachSkin(white,white),/原色/)
  skin.positions[12]=2e-6
  assert.throws(()=>attachSkin(white,skin),/不匹配/)
  skin.positions[12]=0
  skin.index.reverse()
  assert.throws(()=>attachSkin(white,skin),/不匹配/)
})

test('normalized unsigned UVs are expanded with top-left origin',()=>{
  const {texture}=readHead(example(({doc,data})=>{
    Object.assign(doc.accessors[2],{componentType:5123,normalized:true})
    new Uint16Array(data.buffer,72,10).set(values.map(x=>x*65535))
  }))
  assert.equal(texture.uv[0],0)
  assert.equal(texture.uv[5],1)
  assert.ok(Math.abs(texture.uv[7]-.25)<1/65535)
})

test('reject external albedo references, invalid UVs and large or invalid image headers',()=>{
  for(const change of [
    ({material})=>material.baseColorTexture.index=0,
    ({doc})=>doc.images[0].uri='external.png',
    ({doc})=>doc.images[0].mimeType='image/jpeg',
    ({data})=>new DataView(data.buffer).setUint32(112+16,4097),
    ({doc})=>doc.bufferViews[3].byteLength=65*1024**2,
    ({doc})=>doc.accessors[2].count=6,
    ({doc})=>doc.accessors[2].normalized=true,
    ({data})=>new DataView(data.buffer).setFloat32(72,NaN,true),
    ({material})=>material.baseColorFactor[0]=-1,
    ({material})=>material.baseColorTexture.texCoord=3,
    ({material})=>material.baseColorTexture.extensions={KHR_texture_transform:{offset:[1,1]}},
  ])assert.throws(()=>readHead(example(change)))
})

test('JPEG dimensions are checked before decoding',()=>{
  const header=[255,216,255,224,0,4,0,0,255,192,0,11,8,0,2,0,1,1,1,17,0,255,217]
  const glb=()=>example(({doc,data})=>{
    doc.images[0].mimeType='image/jpeg'
    doc.bufferViews[3].byteLength=header.length
    data.set(header,112)
  })
  assert.equal(readHead(glb()).texture.mime,'image/jpeg')
  header[13]=18
  assert.throws(()=>readHead(glb()),/尺寸/)
})

test('editable transfer binds the neutral skin, preserving posed reads for existing consumers',()=>{
  const glb=example(({doc,primitive,material})=>{
    doc.meshes[0].weights=[.5]
    primitive.targets=[{POSITION:0}]
    material.metallicRoughnessTexture={index:1,texCoord:1}
    material.roughnessFactor=.6
    doc.scenes=[{extras:{portraitFit:{version:1,landmarksM:Array(68).fill([1,0,0])},
      portraitCamera:{photoRotation:[[0,-1,0],[1,0,0],[0,0,1]]}}}]
  })
  assert.equal(readHead(glb).positions[3],1.5)
  const neutral=readNeutralHead(glb)
  assert.deepEqual([...neutral.positions.slice(3,6)],[0,1,0])
  assert.deepEqual(neutral.landmarks[2],[0,1,0])
  assert.deepEqual(neutral.roughness.bytes,png)
  assert.equal(neutral.roughness.factor,.6)
  assert.throws(()=>readNeutralHead(example()),/中性脸/)
  assert.throws(()=>readNeutralHead(example(({doc})=>{
    doc.scenes=[{extras:{portraitFit:{version:1,landmarksM:Array(68).fill([0,0,null])}}}]
  })),/中性脸/)
})

test('editable landmarks must use a proper photo rotation',()=>{
  for(const z of [-1,2])assert.throws(()=>readNeutralHead(example(({doc})=>{
    doc.scenes=[{extras:{portraitFit:{version:1,landmarksM:Array(68).fill([0,0,0])},
      portraitCamera:{photoRotation:[[1,0,0],[0,1,0],[0,0,z]]}}}]
  })))
})

test('editable transfer reads embedded normal scale and checks the same UV contract as color',()=>{
  function load(normal){
    return example(({doc})=>{
      doc.scenes=[{extras:{portraitFit:{version:1,landmarksM:Array(68).fill([1,0,0])}}}]
      doc.materials[1].normalTexture=normal
    })
  }
  const info={index:1,texCoord:1}
  assert.deepEqual(readNeutralHead(load({...info,scale:.42})).normal,{bytes:png,mime:'image/png',scale:.42})
  assert.equal(readNeutralHead(load(info)).normal.scale,1)
  assert.equal(readHead(load(info)).normal,undefined)
  assert.equal(readNeutralHead(load({...info,scale:0})).normal,undefined)
  assert.throws(()=>readNeutralHead(load({...info,texCoord:0})),/UV/)
  assert.throws(()=>readNeutralHead(load({...info,extensions:{KHR_texture_transform:{}}})),/UV/)
  assert.throws(()=>readNeutralHead(load({...info,index:0})),/内嵌/)
})

// Two synthetic pixels. Specular zero must not blacken the first pixel.
function opticalPNG(){
  function chunk(name,data){
    const bytes=Buffer.alloc(12+data.length)
    bytes.writeUInt32BE(data.length)
    bytes.write(name,4)
    bytes.set(data,8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4,-4)),8+data.length)
    return bytes
  }
  return Buffer.concat([png.subarray(0,8),
    chunk('IHDR',[0,0,0,2,0,0,0,1,8,6,0,0,0]),
    chunk('IDAT',deflateSync(Uint8Array.of(0,100,20,80,0,200,60,40,200))),
    chunk('IEND',[])])
}

test('native optical transfer keeps data alpha, interpolates before gains and fades at the collar',()=>{
  const image=opticalPNG()
  assert.throws(()=>readPNG(image),/不透明/)
  assert.throws(()=>readPNG(png,{rgba:true}),/RGBA/)
  const {project,optics,response}=opticalProjector({bytes:image,lip:.5,scatter:1.25,cheek:.5,shine:.6,fold:.5},2)
  project(0,0,.5,1,255)
  project(4,.5,.5,.2,155)
  assert.deepEqual([...optics.slice(0,8)],[50,25,40,255,75,50,30,255])
  assert.deepEqual([...response.slice(0,8)],[0,255,255,255,60,205,51,255])
})

test('regional transfer requires an explicit portrait convention, shared UV, shared image and valid gains',()=>{
  function load(change=()=>{},image=opticalPNG()){
    return example(({doc,material})=>{
      doc.scenes=[{extras:{portraitFit:{version:1,landmarksM:Array(68).fill([0,0,0])}}}]
      const tex={index:1,texCoord:1},skin=doc.materials[1]
      const coat={clearcoatTexture:{...tex},clearcoatFactor:.7}
      const spec={specularTexture:{...tex},specularFactor:.8}
      skin.extensions={KHR_materials_clearcoat:coat,KHR_materials_specular:spec}
      skin.extras={portraitOptics:'lip-scatter-cheek-specular-v1',regionCoefficients:{scatter:1.1,cheek:.52}}
      skin.occlusionTexture={...tex,strength:.4}
      material.metallicRoughnessTexture=tex
      change({skin,coat,spec})
    },image)
  }
  const {bytes,mime,...gains}=readNeutralHead(load()).optics
  assert.equal(mime,'image/png')
  assert.deepEqual(bytes,new Uint8Array(opticalPNG()))
  assert.deepEqual(gains,{lip:.7,scatter:1.1,cheek:.52,shine:.8,fold:.4})
  assert.equal(readHead(load()).optics,undefined)
  assert.equal(readNeutralHead(load(({skin})=>delete skin.extras)).optics,undefined)
  assert.equal(readNeutralHead(load(({skin})=>delete skin.extras.regionCoefficients)).optics.scatter,1)
  assert.equal(readNeutralHead(load(({skin})=>delete skin.occlusionTexture)).optics.fold,0)
  for(const change of [
    ({spec})=>spec.specularTexture.index=0,
    ({coat})=>coat.clearcoatTexture.texCoord=0,
    ({spec})=>spec.specularTexture.extensions={KHR_texture_transform:{}},
    ({coat})=>coat.clearcoatFactor=-1,
    ({skin})=>skin.extras.regionCoefficients.cheek=2.1,
    ({skin})=>delete skin.extensions.KHR_materials_specular
  ])assert.throws(()=>readNeutralHead(load(change)),/分区皮肤/)
  assert.throws(()=>readNeutralHead(load(undefined,png)),/RGBA/)
})
