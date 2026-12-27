import {record} from './history.js'
import {updateFit} from './fit.js'
import {iris} from './forms.js'
import {textureTools} from './texture.js'
import {calibratedView,writeCameras} from './calibration.js'
import {chunks,writeGlb} from '../../rig/sparse.js'
import {angles,createShape,degrees,initialState,regions,validateState} from './shape.js'

const triple=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)
const valid=(ok,msg='无法读取头模数据，请使用原始 GNM GLB。')=>{if(!ok)throw Error(msg)}
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
const zero=[0,0,0]
function view(bin,json,id,Type,size,offset=0){
  const b=json.bufferViews[id]
  valid(b?.buffer===0&&!b.byteStride&&Number.isSafeInteger(offset)&&offset>=0)
  const start=b.byteOffset??0
  valid(Number.isSafeInteger(start)&&start>=0&&(start+offset)%Type.BYTES_PER_ELEMENT===0)
  valid(Number.isSafeInteger(b.byteLength)&&start+b.byteLength<=bin.length&&offset+Type.BYTES_PER_ELEMENT*size<=b.byteLength)
  return new Type(bin.buffer,bin.byteOffset+start+offset,size)
}

// Trimesh may insert an identity "world" parent when writing a Skin GLB.
function untransformed(json){
  const roots=new Set(json.scenes[json.scene??0].nodes)
  for(const i of roots){
    const node=json.nodes[i]
    if(node.mesh!=null||node.rotation||node.scale||node.translation||
      (node.matrix&&!identity.every((x,j)=>node.matrix[j]===x)))continue
    for(const child of node.children??[])roots.add(child)
  }
  return roots
}

// Keep local transforms rather than rebaking separate eyeballs, eyelashes
// and teeth. Always start from the original transform, including after reload.
function attachments(json,roots,saved){
  const parts=new Map()
  for(const i of roots){
    const node=json.nodes[i]
    if(node.mesh==null)continue
    const eye=/^(?:Eye|Lashes|UpperLashes|LowerLashes|Waterline|TearLine)\.([LR])$/.exec(node.name)
    const mouth=/^(?:LipContact|LabialMucosa|(?:Enamel|Gingiva)\.(?:Upper|Lower))$/.test(node.name)
    if(!eye&&!mouth)continue
    const region=regions.find(r=>r.id===(eye?'eyeDepth':'mouthDepth'))
    const original=saved?.nodes?.[i]??node
    const {matrix,translation,scale}=original
    valid(!matrix||(matrix.length===16&&matrix.every(Number.isFinite)))
    valid((!translation||triple(translation))&&(!scale||triple(scale)))
    const rest=matrix?{matrix}:{translation,scale}
    function placed({scale:factor,offset}){
      if(factor===1&&offset.every(v=>v===0))return rest
      if(matrix){
        const adjusted=matrix.map((x,k)=>k%4===3?x:factor*x+(k>=12?offset[k-12]:0))
        return {matrix:adjusted}
      }
      return {translation:(translation??zero).map((x,k)=>x*factor+offset[k]),
        scale:(scale??[1,1,1]).map(x=>x*factor)}
    }
    Object.assign(node,rest)
    parts.set(i,{region,side:Number(eye?.[1]==='R'),rest,placed})
  }
  return parts
}

function headFrame(json,calibrated){
  if(calibrated)return {origin:[0,0,.081],scale:1000,cos:1,sin:0}
  const eye=key=>{
    const n=json.nodes.find(n=>n.name===key)
    return n?.translation??n?.matrix?.slice(12,15)
  }
  const a=eye('Eye.R'),b=eye('Eye.L')
  valid(triple(a)&&triple(b),'单照头模需要 Skin 和左右眼球。请导入五官拟合或分阶段精修后的 GLB。')
  const dx=b[0]-a[0],dy=b[1]-a[1],width=Math.hypot(dx,dy)
  valid(dx>.03&&width<.10,'请使用米制、朝向正面的 GNM 头模。')
  return {origin:a.map((v,i)=>(v+b[i])*.5),scale:63/width,cos:dx/width,sin:dy/width}
}

function cameras(json){
  const list=json.extras?.humanoitRetouch?.views??json.extras?.referenceCameras
  if(!list||list[0]?.ortho)return degrees.map(deg=>{
    const a=deg*Math.PI/180
    return {ortho:true,pos:[-Math.sin(a),-.04,Math.cos(a)],target:[0,-.04,0],up:[0,1,0]}
  })
  valid(Array.isArray(list)&&list.length===degrees.length&&list.every(c=>
    triple(c?.pos)&&triple(c.target)&&triple(c.up)&&c.aspect>.2&&c.aspect<5&&c.fov>1&&c.fov<110&&
    Math.hypot(...c.pos)>.3&&Math.hypot(...c.pos)<20),'需要完整的八机位标定。')
  return list
}

async function fingerprint(...arrays){
  const bytes=new Uint8Array(arrays.reduce((n,v)=>n+v.byteLength,0))
  let offset=0
  for(const a of arrays){
    bytes.set(new Uint8Array(a.buffer,a.byteOffset,a.byteLength),offset)
    offset+=a.byteLength
  }
  valid(globalThis.crypto?.subtle,'请通过本机 localhost、HTTPS 或本地独立版打开编辑器。')
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}

function bounds(v){
  const min=[Infinity,Infinity,Infinity],max=min.map(x=>-x)
  for(let j=0;j<v.length;j++){
    const k=j%3
    min[k]=Math.min(min[k],v[j]);max[k]=Math.max(max[k],v[j])
  }
  return {min,max}
}

// Read-only input, including on Node where Buffer.slice() would alias storage.
export async function openHead(input,photos=new Map()){
  valid(input instanceof Uint8Array&&input.length>=28&&input.length<=160*1024*1024)
  const bytes=input.byteOffset%4?new Uint8Array(input):input
  const {json,bin}=chunks(bytes)
  valid(json.asset?.version==='2.0'&&json.buffers?.length===1&&json.buffers[0].byteLength<=bin.length)
  valid(json.buffers[0].uri==null&&!json.images?.some(im=>im.uri!=null)&&!json.extensionsRequired?.length,
    '仅支持自包含、未压缩的 GLB，请嵌入贴图和网格。')
  valid(!json.skins?.length&&!json.animations?.length,'请用未绑定骨骼的独立头模。')
  const candidates=json.meshes.filter(m=>['Portrait','Skin'].includes(m.name))
  valid(candidates.length===1,'未找到唯一的 Portrait 或 Skin 主网格，请导入 GNM 精修头模。')
  const mesh=candidates[0],index=json.meshes.indexOf(mesh),p=mesh.primitives[0]
  const roots=untransformed(json)
  const nodes=json.nodes.filter(n=>n.mesh===index),node=nodes[0]
  valid(nodes.length===1&&mesh.primitives.length===1&&(p.mode??4)===4&&
    (!node.matrix||identity.every((n,i)=>n===node.matrix[i]))&&!node.rotation&&!node.scale&&
    (!node.translation||zero.every((n,i)=>n===node.translation[i]))&&
    roots.has(json.nodes.indexOf(node)),'需要未变换的独立头部网格。')
  const pos=json.accessors[p.attributes.POSITION],normal=json.accessors[p.attributes.NORMAL],ix=json.accessors[p.indices]
  const n=pos.count
  valid(Number.isSafeInteger(n)&&n>=3&&n<=500000)
  const vector=accessor=>{
    valid(accessor.componentType===5126&&accessor.type==='VEC3'&&!accessor.sparse&&accessor.count===n)
    return view(bin,json,accessor.bufferView,Float32Array,n*3,accessor.byteOffset)
  }
  valid([5123,5125].includes(ix.componentType)&&ix.type==='SCALAR'&&!ix.sparse&&
    Number.isSafeInteger(ix.count)&&ix.count>0&&ix.count%3===0&&ix.count<=3000000)
  const triangles=view(bin,json,ix.bufferView,ix.componentType===5125?Uint32Array:Uint16Array,ix.count,ix.byteOffset)
  valid(triangles.every(i=>i<n))
  const saved=json.extras?.humanoitRetouch
  const current=vector(pos),currentNormals=normal&&vector(normal)
  const base=saved?view(bin,json,saved.position,Float32Array,n*3):current
  const normals=saved&&normal?view(bin,json,saved.normal,Float32Array,n*3):currentNormals
  valid(base.every(Number.isFinite)&&(!normals||normals.every(Number.isFinite)))
  const views=cameras(json),calibrated=!views[0].ortho,front=calibrated?views[0].pos:null
  const parts=attachments(json,roots,saved)
  const frame=headFrame(json,calibrated)
  const poses=mesh.extras?.targetNames??[]
  valid(Array.isArray(poses)&&poses.length<=32&&poses.every(s=>typeof s==='string')&&poses.length===(p.targets?.length??0),'表情形态键与名称不匹配。')
  const weights={}
  // Optional per-subject falloffs prepared by a fitter. Keep these in the
  // private model file, never in application source or browser storage.
  for(const {id} of regions){
    const slot=json.extras?.humanoitDepthFields?.[id]
    if(slot==null)continue
    weights[id]=view(bin,json,slot,Float32Array,n)
    valid(weights[id].every(x=>x>=0&&x<=1))
  }
  const model=await fingerprint(base,triangles,...Object.values(weights),
    new TextEncoder().encode(JSON.stringify([frame,front,poses,Object.keys(weights)])))
  const binding=json.scenes[json.scene??0].extras?.portraitFit
  const landmarks=binding?.version===1?(saved?.fitBase??binding).landmarksM:undefined
  const shape=createShape({base,normals,triangles,front,frame,weights,landmarks})
  const check=state=>{
    const result=validateState(state,model,poses.length,n)
    valid(!result.bindLids||shape.form.canBindLids,'需要两侧完整的中性眼睑定位点。')
    return result
  }
  const initial=initialState(model)
  let state=saved?check(saved.state):structuredClone(initial)
  valid(shape.pins.length,'未定位到五官，请检查头模朝向和单位。')
  const deform=state=>shape.deform(check(state))
  const transform=(state,part)=>{
    const m=shape.motion(state,part.region,part.side)
    if(part.globe){
      const d=state.form.eyeSpacing[part.side]*(part.side?-1:1)*.001
      m.offset[0]+=d*frame.cos;m.offset[1]+=d*frame.sin
    }
    return part.placed(m)
  }
  const streams=new Map()
  const stream=(id,size)=>{
    const a=json.accessors[id]
    valid(a?.type===(size===2?'VEC2':'VEC3')&&a.componentType===5126&&!a.sparse&&Number.isSafeInteger(a.count)&&a.count>0&&a.count<=500000)
    return view(bin,json,a.bufferView,Float32Array,a.count*size,a.byteOffset)
  }
  for(const [i,part] of parts){
    const node=json.nodes[i]
    part.globe=node.name.startsWith('Eye.')
    const kind=part.globe?'iris':['LipContact','LabialMucosa'].includes(node.name)?'lip':part.region.id==='eyeDepth'?'lash':null
    if(!kind)continue
    const attr=json.meshes[node.mesh].primitives[0].attributes
    const id=part.globe?attr.TEXCOORD_0:attr.POSITION
    if(id==null||id===p.attributes.POSITION)continue
    const live=stream(id,part.globe?2:3)
    const slot=saved?.streams?.[id]
    const rest=slot==null?live:view(bin,json,slot,Float32Array,live.length)
    function adjusted(s){
      if(part.globe)return iris(rest,s,part.side)
      const values=rest.slice()
      shape.form.apply(s,values,rest,kind)
      return values
    }
    streams.set(i,{rest,id,live,kind,adjusted})
  }
  const lens=(state,i)=>calibratedView(views[i],state.cameras[i])
  // In a calibrated job the photo order need not match the default turntable.
  const viewLabel=(state,i)=>{
    if(!calibrated)return angles[i]
    const {pos,target}=lens(state,i)
    const yaw=Math.round(Math.atan2(pos[0]-target[0],pos[2]-target[2])*180/Math.PI)
    return yaw?(yaw>0?'左 ':'右 ')+Math.abs(yaw)+'°':'正面'
  }
  function posed(state,i,strength=1){
    const v=deform(state).positions
    const id=p.targets?.[i-1]?.POSITION
    if(id!=null){
      const delta=vector(json.accessors[id])
      for(let k=0;k<v.length;k++)v[k]+=delta[k]*strength
    }
    return v
  }
  const color=json.materials?.[p.material]?.pbrMetallicRoughness?.baseColorTexture
  const imageId=json.textures?.[color?.index]?.source
  const image=json.images?.[imageId]
  // Front V3 appends a new albedo after the last retouch bake. Its pixels
  // already include every stroke and photo mix. The old truncation point
  // would remove the entire new material on export. Only rebase a tagged
  // replacement with the previous baked image still present.
  if(saved?.originalColor!=null&&Number.isSafeInteger(saved.colorOffset)&&
    json.materials?.[p.material]?.extras?.portraitOptics==='lip-scatter-cheek-specular-v1'&&
    json.bufferViews[image?.bufferView]?.byteOffset>saved.colorOffset&&
    json.images.some(i=>json.bufferViews[i.bufferView]?.byteOffset===saved.colorOffset)){
    state=check(record(state,{...state,paint:[],blend:state.blend.map(()=>0)},'Front V3',
      '分区底图已包含原有笔触和照片融合。保留几何与表情，旧笔触请在原工程中编辑。'))
    delete saved.originalColor
    delete saved.colorOffset
  }
  const original=saved?.originalColor??image?.bufferView
  const info=json.bufferViews[original]
  const tex=textureTools({input:info&&image.mimeType==='image/png'?view(bin,json,original,Uint8Array,info.byteLength):null,
    uv:p.attributes.TEXCOORD_0==null?null:stream(p.attributes.TEXCOORD_0,2),base,triangles,photos,frame,pose:posed,lens})
  function textureKey(s){
    return JSON.stringify([s.paint,s.blend,s.blend.some(Boolean)?[s.cameras,s.values,s.form,s.bindLids,s.lock,s.sculpt]:null])
  }
  function bakedOnly(s){
    return saved?.originalColor!=null&&s.blend.some((v,i)=>v&&!photos.has(i))&&
      JSON.stringify([s.paint,s.blend])===JSON.stringify([state.paint,state.blend])
  }
  // Bake into the original primitive. Preserve camera nodes, expression
  // deltas, UVs and packed images verbatim. Append rest streams once so a
  // finished GLB can be reopened, reset and exported without double baking.
  function bake(changes){
    const state=check(changes),result=shape.deform(state)
    const doc=structuredClone(json)
    const end=saved?.colorOffset??bin.length
    valid(Number.isInteger(end)&&end<=bin.length&&end>=0&&end%4===0)
    const textured=state.paint.length||state.blend.some(Boolean)
    if(textured&&!tex)throw Error('该头模没有可编辑的 PNG 皮肤贴图。')
    const baked=textured?(bakedOnly(state)?view(bin,json,image.bufferView,Uint8Array,json.bufferViews[image.bufferView].byteLength):tex.bake(state)):null
    const changed=[]
    let extra=0
    for(const part of streams.values()){
      const values=part.adjusted(state)
      const previous=saved?.streams?.[part.id]
      if(previous==null&&values.every((x,i)=>x===part.rest[i]))continue
      if(previous==null)extra+=part.rest.byteLength
      changed.push({part,values,previous})
    }
    const length=end+extra+(saved?0:base.byteLength+(normals?.byteLength??0))+(baked?Math.ceil(baked.length/4)*4:0)
    const output=new Uint8Array(length)
    output.set(bin.subarray(0,end))
    let cursor=end
    if(saved?.originalColor!=null){
      valid(image.bufferView===doc.bufferViews.length-1&&doc.bufferViews[image.bufferView].byteOffset===end)
      doc.images[imageId].bufferView=original
      doc.bufferViews.pop()
    }
    function backup(data){
      const byteOffset=cursor,byteLength=data.byteLength
      output.set(new Uint8Array(data.buffer,data.byteOffset,byteLength),cursor)
      cursor+=byteLength
      return doc.bufferViews.push({buffer:0,byteOffset,byteLength})-1
    }
    function patch(id,live,values){
      const accessor=doc.accessors[id]
      new Float32Array(output.buffer,live.byteOffset-bin.byteOffset,live.length).set(values)
      if(id===p.attributes.POSITION||accessor.min||accessor.max)Object.assign(accessor,bounds(values))
    }
    const entry={state,position:saved?saved.position:backup(base)}
    if(normals)entry.normal=saved?saved.normal:backup(normals)
    if(parts.size){
      entry.nodes={}
      for(const [i,part] of parts){
        entry.nodes[i]=part.rest
        Object.assign(doc.nodes[i],transform(state,part))
      }
    }
    doc.extras??={}
    for(const {part,values,previous} of changed){
      entry.streams??={}
      entry.streams[part.id]=previous??backup(part.rest)
      patch(part.id,part.live,values)
    }
    if(baked){
      entry.originalColor=original
      entry.colorOffset=cursor
      doc.images[imageId].bufferView=backup(baked)
    }
    updateFit(doc,entry,saved,base,triangles,result.positions,parts,streams)
    writeCameras(doc,views,state,entry,saved)
    doc.extras.humanoitRetouch=entry
    doc.buffers[0].byteLength=length
    patch(p.attributes.POSITION,current,result.positions)
    if(normals)patch(p.attributes.NORMAL,currentNormals,result.normals)
    for(const m of doc.meshes){
      if(!poses.length||!m.extras?.targetNames)continue
      m.weights=m.extras.targetNames.map(label=>state.pose&&poses[state.pose-1]===label?state.strength:0)
    }
    for(const node of doc.nodes){
      const m=doc.meshes[node.mesh]
      if(node.weights&&m?.extras?.targetNames&&poses.length)node.weights=m.weights.slice()
    }
    return writeGlb(doc,output)
  }
  return {bytes,model,state,initial,parts,transform,base,streams,tex,textureKey,bakedOnly,lens,viewLabel,posed,
    canBindLids:shape.form.canBindLids,formPins:shape.form.pins,label:shape.form.label,normal:shape.source,triangles,views,poses,index,
    pins:shape.pins,pick:shape.pick,check,deform,bake,calibrated}
}
