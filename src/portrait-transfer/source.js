// A filename and a vertex count can both be shared by unrelated portraits.
// Reuse a report only on an exact content match, and never send the hash.
export async function glbId(bytes) {
  if(!globalThis.crypto?.subtle)return null
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
}

// Reject oversized images before handing their compressed bytes to the
// browser's decoder. The V18 studio and automatic maps are 4K and 2K.
function checkImage(bytes,mime){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  function dimensions(w,h){
    if(!w||!h||w>4096||h>4096)throw Error('皮肤原色贴图尺寸无效或超过 4096 × 4096。')
  }
  if(mime==='image/png'&&bytes.length>=33&&view.getUint32(0)===0x89504e47&&
    view.getUint32(4)===0x0d0a1a0a&&view.getUint32(8)===13&&view.getUint32(12)===0x49484452)
    return dimensions(view.getUint32(16),view.getUint32(20))
  if(mime==='image/jpeg'&&bytes.length>=4&&view.getUint16(0)===0xffd8){
    let p=2
    while(p+3<bytes.length&&bytes[p]===0xff){
      while(bytes[p]===0xff)p++
      const marker=bytes[p++]
      if(p+2>bytes.length||marker===0xda||marker===0xd9)break
      const size=view.getUint16(p)
      if(size<2||p+size>bytes.length)break
      if(marker>=0xc0&&marker<=0xc2&&size>=8)
        return dimensions(view.getUint16(p+5),view.getUint16(p+3))
      p+=size
    }
  }
  throw Error('皮肤原色贴图需要内嵌的 PNG 或 JPEG。')
}

// Read just the unrigged GNM surface and its optional embedded albedo.
// V18 artist exports contain active sparse relative shape keys.
export function readHead(buffer, report = {}) {
  return readSurface(buffer,report,false)
}

// The editable rig has its own expression controls. Read the neutral skin
// even when the GLB starts in a smile or the preview sliders have moved.
export function readNeutralHead(buffer) {
  return readSurface(buffer,{},true)
}

function readSurface(buffer,report,neutral) {
  const view = new DataView(buffer)
  const require = ok => { if (!ok) throw Error('需要 GNM 原始导出的单一 Skin 或 GNM 头部 GLB。') }
  require(buffer.byteLength >= 28 && view.getUint32(0,true) === 0x46546c67 &&
    view.getUint32(4,true) === 2 && view.getUint32(8,true) === buffer.byteLength &&
    view.getUint32(16,true) === 0x4e4f534a)
  const end = 20 + view.getUint32(12,true)
  require(end + 8 <= buffer.byteLength && end < 16*1024*1024 && view.getUint32(end+4,true) === 0x004e4942)
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,end-20)))
  const length = view.getUint32(end,true)
  require(length+end+8 === buffer.byteLength && doc.buffers.length === 1 && !doc.buffers[0].uri)
  const names=neutral?/^(Skin|GNM|Portrait)$/i:/^(Skin|GNM)$/i
  const candidates = doc.nodes.filter(n => n.mesh != null && names.test(n.name || doc.meshes[n.mesh].name))
  require(candidates.length === 1)
  const [node] = candidates
  require(node.skin == null && !node.matrix && !node.translation && !node.scale && !node.rotation &&
    !doc.nodes.some(n => n.children?.includes(doc.nodes.indexOf(node))))
  const mesh = doc.meshes[node.mesh]
  const [part] = mesh.primitives
  require(mesh.primitives.length === 1 && (part.mode ?? 4) === 4)
  function array(desc, Type, size) {
    const b = doc.bufferViews[desc.bufferView], offset = desc.byteOffset ?? 0
    const start = b.byteOffset ?? 0, bytes = Type.BYTES_PER_ELEMENT * size
    require(b.buffer === 0 && !b.byteStride && !b.extensions &&
      [start,offset,b.byteLength].every(v => Number.isSafeInteger(v) && v >= 0) &&
      offset+bytes <= b.byteLength && start+b.byteLength <= length)
    return new Type(buffer,end+8+start+offset,size)
  }
  function ids(desc, count, component) {
    const Type = {5121:Uint8Array,5123:Uint16Array,5125:Uint32Array}[component]
    require(Type)
    return array(desc,Type,count)
  }
  const position = doc.accessors[part.attributes.POSITION]
  const n = position.count
  require(Number.isInteger(n) && n >= 3 && n <= 500000)
  const positions = new Float64Array(3*n)
  function add(key, weight) {
    require(key.count === n && key.type === 'VEC3' && key.componentType === 5126 && Number.isFinite(weight))
    if (key.bufferView != null) {
      const data = array(key,Float32Array,3*n)
      for (let i=0;i<data.length;i++) positions[i] += weight*data[i]
    }
    if (key.sparse) {
      const {indices,values,count} = key.sparse
      require(key.bufferView == null && Number.isInteger(count) && count>0 && count<=n)
      const subset = ids(indices,count,indices.componentType), data = array(values,Float32Array,3*count)
      for (let i=0;i<count;i++) {
        require(subset[i]<n && (!i || subset[i]>subset[i-1]))
        for(let k=0;k<3;k++) positions[3*subset[i]+k] += weight*data[3*i+k]
      }
    } else require(key.bufferView != null)
  }
  add(position,1)
  const targets = part.targets || []
  require(targets.length<=100)
  const weights = node.weights || mesh.weights || []
  targets.forEach(({POSITION},i) => {
    if (!neutral && POSITION != null && weights[i]) add(doc.accessors[POSITION],weights[i])
  })
  const a = doc.accessors[part.indices]
  require(a && a.type==='SCALAR' && !a.sparse && Number.isInteger(a.count) && a.count>=3 &&
    a.count<=3000000 && a.count%3===0)
  const index = new Uint32Array(ids(a,a.count,a.componentType))
  require(index.every(i=>i<n) && positions.every(x=>Number.isFinite(x) && Math.abs(x)<5))
  const extras=doc.scenes?.[doc.scene??0]?.extras
  const rotation = neutral?extras?.portraitCamera?.photoRotation:report.photo_rotation
  const turn = v => rotation ? rotation.map(row=>row[0]*v[0]+row[1]*v[1]+row[2]*v[2]) : v
  if (rotation) {
    require(Array.isArray(rotation)&&rotation.length===3&&
      rotation.every(row=>Array.isArray(row)&&row.length===3&&row.every(Number.isFinite)))
    if(neutral){
      const [a,b,c]=rotation
      const cross=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
      require(rotation.every(row=>Math.abs(Math.hypot(...row)-1)<1e-4)&&
        Math.abs(a[0]*b[0]+a[1]*b[1]+a[2]*b[2])<1e-4&&cross.every((v,i)=>Math.abs(v-c[i])<1e-4))
    }
    for(let i=0;i<positions.length;i+=3) positions.set(turn(positions.subarray(i,i+3)),i)
  }
  const marks = report.transfer_marks_m || []
  require(Array.isArray(marks) && marks.length<=18 && marks.every(p=>p.length===3 && p.every(Number.isFinite)))
  const result={positions,index,marks:marks.map(turn)}
  if(neutral){
    const fit=extras?.portraitFit
    if(fit?.version!==1||!Array.isArray(fit.landmarksM)||fit.landmarksM.length!==68||
      !fit.landmarksM.every(p=>Array.isArray(p)&&p.length===3&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<5)))
      throw Error('未找到中性脸定位点，请用新版 HumanReconstruct 重新导出 GLB。')
    result.landmarks=fit.landmarksM.map(turn)
    result.irises=fit.irises
  }
  const material=doc.materials?.[part.material]?.pbrMetallicRoughness
  const info=material?.baseColorTexture
  if(!info)return result
  function embedded(texture){
    const image=doc.images?.[doc.textures?.[texture.index]?.source]
    const size=doc.bufferViews[image?.bufferView]?.byteLength
    if(!image||image.uri!=null||!Number.isInteger(size)||size<=0||size>64*1024**2)
      throw Error('请使用 GLB 内嵌的皮肤贴图，不能读取外部文件或超过 64 MiB。')
    const bytes=array(image,Uint8Array,size)
    checkImage(bytes,image.mimeType)
    return {bytes:bytes.slice(),mime:image.mimeType}
  }
  const factor=material.baseColorFactor??[1,1,1,1]
  require(Array.isArray(factor)&&factor.length===4&&factor.every(v=>Number.isFinite(v)&&v>=0&&v<=1))
  const coord=info.texCoord??0
  const t=doc.accessors[part.attributes['TEXCOORD_'+coord]]
  const Type={5121:Uint8Array,5123:Uint16Array,5126:Float32Array}[t?.componentType]
  if(!Number.isInteger(coord)||coord<0||info.extensions?.KHR_texture_transform||
    !Type||t.count!==n||t.type!=='VEC2'||t.sparse||!!t.normalized!==(Type!==Float32Array))
    throw Error('皮肤原色贴图的 UV 缺失或不支持。')
  const coords=array(t,Type,n*2)
  const scale=Type===Float32Array?1:Type===Uint8Array?255:65535
  require(coords.every(v=>Number.isFinite(v)&&v>=0&&v<=scale))
  // Expand to triangle corners so splits at UV seams survive transfer to
  // the welded white mesh. glTF uses a top-left origin like ImageData.
  const uv=new Float32Array(index.length*2)
  for(let i=0;i<index.length;i++){
    uv[2*i]=coords[2*index[i]]/scale
    uv[2*i+1]=coords[2*index[i]+1]/scale
  }
  // Copy just this image. Sending a subarray to a worker would clone all
  // unrelated materials and geometry from the original GLB as well.
  result.texture={uv,...embedded(info),factor:factor.slice(0,3)}
  const packed=material.metallicRoughnessTexture
  if(neutral&&packed){
    const factor=material.roughnessFactor??1
    require((packed.texCoord??0)===coord&&!packed.extensions?.KHR_texture_transform&&
      Number.isFinite(factor)&&factor>=0&&factor<=1)
    result.roughness={...embedded(packed),factor}
  }
  const skin=doc.materials[part.material]
  if(neutral&&skin.extras?.portraitOptics==='lip-scatter-cheek-specular-v1'){
    const coat=skin.extensions?.KHR_materials_clearcoat
    const spec=skin.extensions?.KHR_materials_specular
    const a=coat?.clearcoatTexture,b=spec?.specularTexture
    const aligned=t=>Number.isInteger(t?.index)&&(t.texCoord??0)===coord&&!t.extensions?.KHR_texture_transform
    if(!aligned(a)||!aligned(b)||a.index!==b.index)
      throw Error('分区皮肤需要共用原色 UV 和同一张光学贴图。')
    const gains=skin.extras.regionCoefficients??{scatter:1,cheek:1}
    const lip=coat.clearcoatFactor??0,shine=spec.specularFactor??1
    const ao=skin.occlusionTexture
    const fold=aligned(ao)&&ao.index===packed?.index?(ao.strength??1):0
    const within=(x,max)=>Number.isFinite(x)&&x>=0&&x<=max
    if(![lip,shine,fold].every(x=>within(x,1))||![gains.scatter,gains.cheek].every(x=>within(x,2)))
      throw Error('分区皮肤的反射或散射系数无效。')
    const image=embedded(a)
    if(image.mime!=='image/png'||image.bytes[25]!==6)throw Error('分区皮肤需要 RGBA PNG 光学贴图。')
    result.optics={...image,lip,scatter:gains.scatter,cheek:gains.cheek,shine,fold}
  }
  const normal=skin.normalTexture
  if(neutral&&normal){
    const scale=normal.scale??1
    if((normal.texCoord??0)!==coord||normal.extensions?.KHR_texture_transform||!Number.isFinite(scale))
      throw Error('皮肤法线贴图需要与原色相同的 UV 和有效的强度。')
    if(scale!==0)result.normal={...embedded(normal),scale}
  }
  return result
}

// The two exports have different vertex counts but identical ordered
// triangle corners. Check the actual rotated, morphed positions in metres.
export function attachSkin(white,skin){
  if(!skin?.texture||skin.texture.uv.length!==skin.index.length*2)
    throw Error('精修模型缺少皮肤原色或 UV。')
  if(white.index.length!==skin.index.length||!white.index.every((id,i)=>{
    const a=3*id,b=3*skin.index[i]
    for(let k=0;k<3;k++)if(!(Math.abs(white.positions[a+k]-skin.positions[b+k])<=1e-6))return false
    return true
  }))throw Error('皮肤与白模的三角面不匹配，请使用同一次精修的文件。')
  return {...white,texture:skin.texture}
}

export const labels = [
  '左外眼角','左内眼角','右内眼角','右外眼角','鼻尖','鼻底中央','下巴前端',
  '左嘴角','右嘴角','左鼻翼','右鼻翼','上唇上缘中央','下唇下缘中央',
  '鼻根','鼻梁上段','鼻梁下段','左眉弓中部','右眉弓中部'
]

// Initial landmarks from geometric extrema. Keep all estimates editable.
export function seedMarks({positions,eyes,lips,face}) {
  const marks = Array(labels.length).fill(null)
  const xyz = i => Array.from(positions.subarray(3*i,3*i+3))
  function extreme(ids,k,sign) {
    return ids?.length ? xyz(ids.reduce((a,b)=>sign*positions[3*a+k]>sign*positions[3*b+k]?a:b)) : null
  }
  if (eyes?.length===2) {
    const spans = eyes.map(loop=>[extreme(loop,0,-1),extreme(loop,0,1)]).sort((a,b)=>a[0][0]-b[0][0])
    marks.splice(0,4,...spans.flat())
  }
  marks[4]=extreme(face,2,1)
  marks[7]=extreme(lips,0,-1)
  marks[8]=extreme(lips,0,1)
  if (lips?.length) {
    const mid=(marks[7][0]+marks[8][0])/2
    const central=lips.filter(i=>Math.abs(positions[i*3]-mid)<.0035)
    marks[11]=extreme(central,1,1)
    marks[12]=extreme(central,1,-1)
  }
  return marks
}

// Project rough proportions onto the visible surface of the neutral, front
// facing base. Never use these guesses on an arbitrary, possibly posed GLB.
export function suggestBaseMarks(marks,view){
  if(![1,2,4,7,8,11,12].every(i=>marks[i]))return
  const tip=marks[4],mouth=(marks[7][0]+marks[8][0])/2
  const span=marks[2][0]-marks[1][0],drop=tip[1]-marks[11][1]
  if(span<.018||span>.05||drop<.01||drop>.035||Math.abs(tip[0]-mouth)>.005||
     marks[12][1]>=marks[11][1])return
  function place(i,x,y){
    if(marks[i])return
    const [u,v]=view.screen([x,y,0]),p=view.pick(u,v)
    if(!p||p[2]>tip[2]-.002||p[2]<tip[2]-.043)return
    // Reject the neck and steep jumps into nostrils or other openings.
    if(i===6&&p[2]<marks[12][2]-.018)return
    const r=Math.max(1,Math.round(view.scale*.00075))
    for(const [a,b] of [[r,0],[-r,0],[0,r],[0,-r]]){
      const q=view.pick(u+a,v+b)
      if(!q||Math.abs(p[2]-q[2])>.004)return
    }
    marks[i]=p
  }
  place(5,mouth,tip[1]-.55*drop)
  place(6,mouth,marks[12][1]-.73*span)
  place(9,mouth-.48*span,tip[1]-.32*drop)
  place(10,mouth+.48*span,tip[1]-.32*drop)
}
