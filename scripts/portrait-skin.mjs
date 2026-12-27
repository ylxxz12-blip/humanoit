// Invoked by front.sh skin-study. Bindings are generated from the local GNM install.
import {mkdir,readFile,stat,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {chunks,writeGlb} from '../src/rig/sparse.js'
import {linearPng} from '../src/platform/linear-png.js'
import {readProject,writeProject,maxUpload} from '../src/portrait/retouch/project.js'
import {readPNG} from '../src/portrait/retouch/texture.js'
import {skinAtlas} from '../src/portrait/retouch/skin.js'

const digest=data=>createHash('sha256').update(data).digest('hex')
async function limited(file,limit){
  if((await stat(file)).size>limit)throw Error('输入文件过大。')
  return readFile(file)
}

// Replace the three original skin streams, keeping all non-skin buffers and
// every bufferView index, including Humanoit's rest-state backups, intact.
function replace(json,bin,slots,maps){
  const blocks=[],views=json.bufferViews
  let offset=0
  for(const [i,v] of views.entries()){
    if(v.buffer!==0||(v.byteOffset??0)+v.byteLength>bin.length)throw Error('无效的 GLB 数据。')
    const k=slots.indexOf(i),at=v.byteOffset??0
    const data=k<0?bin.subarray(at,at+v.byteLength):maps[k]
    const pad=new Uint8Array((-data.length)&3)
    blocks.push(data,pad)
    v.byteOffset=offset;v.byteLength=data.length
    offset+=data.length+pad.length
  }
  json.buffers[0].byteLength=offset
  return writeGlb(json,Buffer.concat(blocks))
}

async function main(){
  const [file,spec,output,swatch]=process.argv.slice(2)
  const plan=JSON.parse(await limited(spec,8*1024*1024))
  const {head,photos}=await readProject(await limited(file,maxUpload))
  const {json,bin}=chunks(head.bytes)
  if(head.state.paint.length||head.state.blend.some(Boolean)||json.extras?.humanoitRetouch?.originalColor!=null)
    throw Error('请先在工程副本中清空修色与参考图融合并另存，避免重新引入照片。')
  const p=json.meshes[head.index].primitives[0]
  const mat=json.materials[p.material],pbr=mat.pbrMetallicRoughness
  const slots=[pbr.baseColorTexture,pbr.metallicRoughnessTexture,mat.normalTexture].map(ref=>{
    const image=json.images[json.textures[ref?.index]?.source]
    if(image?.mimeType!=='image/png'||!Number.isInteger(image.bufferView))throw Error('需要独立的底色、粗糙度、法线 PNG。')
    return image.bufferView
  })
  if(new Set(slots).size!==3||json.accessors.some(a=>slots.includes(a.bufferView)))
    throw Error('皮肤贴图不能与其他数据共享存储。')
  const attr=json.accessors[p.attributes.TEXCOORD_0]
  if(!head.tex||!attr)throw Error('需要原始 UV。')
  const uv=new Float32Array(bin.buffer,bin.byteOffset+(json.bufferViews[attr.bufferView].byteOffset??0)+
    (attr.byteOffset??0),attr.count*2)
  const sample=swatch?await limited(swatch,24*1024*1024):null
  const {size,tone,brows}=plan
  const {color,bare,normal,rough,covered}=skinAtlas(head.deform(head.state).positions,uv,head.triangles,
    plan,sample&&readPNG(sample))
  const maps=[color,rough,normal].map(pixels=>linearPng(pixels,size,size,3))
  const names=['BaseColor','Roughness','Normal']
  const report={version:1,method:'surface pigment',author:'AI',tone,size,brows,covered,
    photoProjection:false,swatch:sample&&digest(sample),model:head.model,
    maps:Object.fromEntries(names.map((n,i)=>[n,digest(maps[i])]))}
  json.extras??={}
  json.extras.generatedSkin=report
  const glb=replace(json,bin,slots,maps)
  const check=await readProject(glb)
  if(check.head.model!==head.model||JSON.stringify(check.head.state)!==JSON.stringify(head.state))
    throw Error('头模或精修参数发生变化。')
  await mkdir(output,{mode:0o700})
  const save=(name,b)=>writeFile(join(output,name),b,{flag:'wx',mode:0o600})
  await save('Portrait.glb',glb)
  if(photos.size)await save('Portrait.zip',writeProject(glb,photos))
  for(const [i,name] of names.entries())await save(name+'.png',maps[i])
  if(brows)await save('Bare.png',linearPng(bare,size,size,3))
  await save('skin.json',JSON.stringify(report,null,2)+'\n')
  console.log('Generated skin',size,'px •',covered,'covered UV texels')
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
