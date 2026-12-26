// Browser-only adapter, no remote loader. Format reference: yass3d/vkit
// 90f0c663, vkit_core/src/{formats/dsf,pipeline/mod,vam/vmi,vam/vmb}.rs.
// Keep Daz's global numbering even though only head skin is rendered.
import {isBaseUVPath,missingUV,readCornerUV} from './g2-uv.js'
import {nostrilPatch} from './nostrils.js'

const G2_VERTICES=21556, G2_POLYGONS=21098, HEAD_VERTICES=3841, HEAD_TRIANGLES=7536
// Vkit's formats/g2_obj.rs orders all polygon indices *before* triangulation.
const G2_TOPOLOGY='e02404744468f40f691b3eb7b188abdd6d96a74839ea53492ea88345df097f5d'
const DSF_LIMIT=128*1024**2, ZIP_LIMIT=768*1024**2
const missing='请选 Genesis 2 Female Starter Essentials 原始 ZIP 或 Genesis2Female.dsf。Genesis 8 不能用于 VaM 1.x。'
const damaged='ZIP 不完整或格式不支持。请解压后选择 Genesis2Female.dsf。'
const idPattern=/(?:^|\/)data\/daz 3d\/genesis 2\/female\/genesis2female\.dsf$/i
const skinMaterials=new Set(['face','head','ears','neck','lips'])
const text=new TextDecoder('utf-8',{fatal:true})
// Optional UV attachments need the original polylist. Don't copy this
// extra data into the fit worker or retain the input archive.
const uvTopology=new WeakMap()

function check(condition,reason){
  if(!condition)throw Error(reason)
}

async function expand(bytes,format,limit){
  // Enforce the limit on actual output, including gzip nested inside a ZIP.
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader()
  const chunks=[]
  let length=0
  while(true){
    const {value,done}=await reader.read()
    if(done)break
    length+=value.length
    if(length>limit){
      await reader.cancel()
      throw Error('解压数据超出限制。')
    }
    chunks.push(value)
  }
  const raw=new Uint8Array(length)
  let offset=0
  for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.length}
  return raw
}

function crc32(bytes){
  const table=Uint32Array.from({length:256},(_,n)=>{
    for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0)
    return n
  })
  let crc=0xffffffff
  for(const x of bytes)crc=table[(crc^x)&255]^(crc>>>8)
  return (crc^0xffffffff)>>>0
}

// Read a single member from the DIM archive. Never expand the textures, load
// other assets, or use ZIP path names as file system paths.
async function fromZip(bytes,uv=false){
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  const u16=i=>data.getUint16(i,true), u32=i=>data.getUint32(i,true)
  const fileName=(offset,n)=>new TextDecoder().decode(bytes.subarray(offset,offset+n)).replaceAll('\\','/')
  let end=bytes.length-22
  while(end>=Math.max(0,bytes.length-65557)){
    if(u32(end)===0x06054b50&&end+22+u16(end+20)===bytes.length)break
    end--
  }
  check(end>=Math.max(0,bytes.length-65557)&&!u32(end+4)&&u16(end+8)===u16(end+10),damaged)
  let cursor=u32(end+16), target
  const count=u16(end+10), bound=cursor+u32(end+12)
  check(count<65535&&bound<=end,damaged)
  for(let entry=0;entry<count;entry++){
    check(cursor+46<=bound&&u32(cursor)===0x02014b50,damaged)
    const size=u16(cursor+28), next=cursor+46+size+u16(cursor+30)+u16(cursor+32)
    check(next<=bound,damaged)
    const name=fileName(cursor+46,size)
    if(uv?isBaseUVPath(name):idPattern.test(name)){
      check(!target,uv?'ZIP 中有多个 Base Female.dsf，请单独选择 UV 文件。':'ZIP 内含多个 G2F 基模，请单独选择 Genesis2Female.dsf。')
      const local=u32(cursor+42), method=u16(cursor+10), length=u32(cursor+20), raw=u32(cursor+24)
      check(!(u16(cursor+8)&1)&&[0,8].includes(method)&&local+30<=u32(end+16)&&
        u32(local)===0x04034b50&&u16(local+8)===method&&!(u16(local+6)&1),damaged)
      const start=local+30+u16(local+26)+u16(local+28)
      check(start+length<=u32(end+16)&&raw>0&&raw<=DSF_LIMIT&&length<=DSF_LIMIT&&
        fileName(local+30,u16(local+26))===name,damaged)
      target={method,raw,crc:u32(cursor+16),bytes:bytes.subarray(start,start+length)}
    }
    cursor=next
  }
  check(cursor===bound,damaged)
  check(target,uv?missingUV:missing)
  const raw=target.method===0?target.bytes:await expand(target.bytes,'deflate-raw',target.raw).catch(()=>null)
  check(raw?.length===target.raw&&crc32(raw)===target.crc,'ZIP 中的 DSF 校验失败，请核对文件完整性。')
  return raw
}

function values(table){
  check(Array.isArray(table?.values)&&table.values.length>0&&
    (table.count===undefined||table.count===table.values.length),'DSF 数据表缺失或数量不匹配。')
  return table.values
}

function boundaryRings(index){
  const edges=new Map(), boundary=new Map()
  for(let i=0;i<index.length;i+=3)for(let j=0;j<3;j++){
    const a=index[i+j], b=index[i+(j+1)%3]
    const key=Math.min(a,b)*G2_VERTICES+Math.max(a,b)
    const count=(edges.get(key)??0)+1
    check(count<=2,'G2F 头部有非流形边。')
    edges.set(key,count)
  }
  const add=(a,b)=>{
    if(!boundary.has(a))boundary.set(a,[])
    boundary.get(a).push(b)
  }
  for(const [edge,count] of edges)if(count===1){
    const a=Math.floor(edge/G2_VERTICES), b=edge%G2_VERTICES
    add(a,b)
    add(b,a)
  }
  // Vkit uses connected components of boundary edges. Small non-ring
  // openings are not eyelid candidates and must not invalidate a neck loop.
  const rings=[]
  for(const start of boundary.keys()){
    const pending=[start], ring=[]
    let closed=true
    while(pending.length){
      const current=pending.pop(), adj=boundary.get(current)
      if(!adj)continue
      boundary.delete(current)
      if(adj.length!==2)closed=false
      pending.push(...adj)
      ring.push(current)
    }
    if(closed)rings.push(Uint32Array.from(ring))
  }
  return rings
}

async function topologyDigest(polys){
  check(globalThis.crypto?.subtle,'拓扑校验需要在 HTTPS、localhost 或浏览器本地安全环境中运行。')
  const tag=new TextEncoder().encode('vkit.g2f.topology.v1\0')
  const stream=new Uint8Array(tag.length+16+17*polys.length)
  const view=new DataView(stream.buffer)
  stream.set(tag)
  view.setBigUint64(tag.length,BigInt(G2_VERTICES),true)
  view.setBigUint64(tag.length+8,BigInt(polys.length),true)
  let cursor=tag.length+16
  for(const row of polys){
    stream[cursor++]=row.length-2
    for(let j=2;j<row.length;j++){
      view.setUint32(cursor,row[j],true)
      cursor+=4
    }
  }
  const hash=await crypto.subtle.digest('SHA-256',stream.subarray(0,cursor))
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}

async function dsf(bytes,hint){
  check(bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=DSF_LIMIT,'请选择 128 MiB 以内的 DSF。')
  if(bytes[0]===31&&bytes[1]===139){
    bytes=await expand(bytes,'gzip',DSF_LIMIT).catch(()=>null)
    check(bytes,'DSF gzip 无法解压或解压后超过 128 MiB。')
  }
  try{return JSON.parse(text.decode(bytes))}
  catch{throw Error('无法读取 DSF。'+hint)}
}

export async function attachUV(base,bytes){
  const topology=uvTopology.get(base)
  check(topology,'请先加载 G2F 基模。')
  const doc=await dsf(bytes,missingUV)
  Object.assign(base,readCornerUV(base,topology,doc,true))
  delete base.uvError
  return base
}

// Parsing alone is for diagnostics. Always use readG2 in the editor.
export async function inspectG2(bytes){
  check(bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=ZIP_LIMIT,missing)
  const zip=bytes[0]===0x50&&bytes[1]===0x4b
  const doc=await dsf(zip?await fromZip(bytes):bytes,missing)
  const id=String(doc?.asset_info?.id??'').replace(/%20/ig,' ')
  check(idPattern.test(id)&&Array.isArray(doc.geometry_library)&&doc.geometry_library.length===1,missing)
  const g=doc.geometry_library[0]
  const vertices=values(g?.vertices), polys=values(g.polylist)
  check(vertices.length===G2_VERTICES&&polys.length===G2_POLYGONS,
    '预期 G2F 基础分辨率为 21,556 点和 21,098 个多边形。')
  const groups=values(g.polygon_groups), materials=values(g.polygon_material_groups)
  check([...groups,...materials].every(s=>typeof s==='string'&&s.trim()),'DSF 分组表无效。')
  const positions=new Float64Array(3*G2_VERTICES)
  const lo=[Infinity,Infinity,Infinity], hi=lo.map(x=>-x)
  vertices.forEach((row,i)=>{
    check(Array.isArray(row)&&row.length===3&&row.every(Number.isFinite),'DSF 顶点坐标无效。')
    for(let c=0;c<3;c++){
      lo[c]=Math.min(lo[c],row[c])
      hi[c]=Math.max(hi[c],row[c])
      positions[3*i+c]=row[c]/100 // cm to m, Y up and +Z forward
    }
  })
  const [width,height,depth]=hi.map((x,i)=>x-lo[i])
  check(height>=150&&height<=220&&height>Math.max(width,depth),'基模单位或轴向异常，需使用原始厘米制 G2F。')
  const tris=[], used=new Set(), face=new Set(), lips=new Set(), ears=new Set()
  const triPolys=[],triMaterials=[]
  const lining=[],other=new Set()
  const valid=(i,count)=>Number.isInteger(i)&&i>=0&&i<count
  for(const [p,row] of polys.entries()){
    check(Array.isArray(row)&&[5,6].includes(row.length)&&valid(row[0],groups.length)&&
      valid(row[1],materials.length),'DSF 多边形或材质编号无效。')
    const corners=row.slice(2)
    check(corners.every(i=>valid(i,vertices.length))&&new Set(corners).size===corners.length,
      'DSF 面片索引无效。')
    const material=materials[row[1]].toLowerCase()
    if(material==='nostrils')lining.push(corners)
    else for(const i of corners)other.add(i)
    if(!skinMaterials.has(material))continue
    for(const i of corners){
      used.add(i)
      if(material==='face')face.add(i)
      if(material==='lips')lips.add(i)
      if(material==='ears')ears.add(i)
    }
    for(let j=2;j<corners.length;j++){
      tris.push(corners[0],corners[j-1],corners[j])
      triPolys.push(p)
      triMaterials.push(material)
    }
  }
  check(used.size===HEAD_VERTICES&&tris.length===3*HEAD_TRIANGLES&&face.size&&lips.size,
    'G2F 头部皮肤分区不符，预期 3,841 点和 7,536 个三角面。')
  const index=Uint32Array.from(tris), rings=boundaryRings(index)
  const mean=(ids,axis)=>ids.reduce((sum,i)=>sum+positions[3*i+axis],0)/ids.length
  // Vkit takes the lowest skin boundary as the 52-vertex neck seam.
  const [neck]=rings.sort((a,b)=>mean(a,1)-mean(b,1))
  check(neck?.length===52,'未识别到 G2F 的 52 点颈缝，请核对基模版本。')
  const eyes=rings.filter(r=>r.length===21).sort((a,b)=>mean(a,0)-mean(b,0))
  const locked=new Uint8Array(G2_VERTICES).fill(1)
  for(const i of used)locked[i]=0
  for(const i of neck)locked[i]=1
  const base={positions,index,locked,neck,materials:triMaterials,eyes:eyes.length===2?eyes:[],topologySHA256:await topologyDigest(polys),
    face:Uint32Array.from(face),lips:Uint32Array.from(lips),ears:Uint32Array.from(ears)}
  if(lining.length){
    const rims=rings.filter(r=>r.length===14&&r.every(i=>face.has(i)))
    check(rims.length===2&&lining.length===64,'G2F 鼻孔边界或鼻腔面数不符。')
    const patch=nostrilPatch(lining,new Set([...rims[0],...rims[1]]),other)
    check(patch.inside.length===52&&patch.index.length===128*3,'G2F 鼻腔分区不符。')
    base.nostrils=patch
    for(const i of patch.inside)locked[i]=0
  }
  const topology={polys,triPolys,reference:g.default_uv_set}
  uvTopology.set(base,topology)
  // An embedded library may contain only other layouts. If it lacks the
  // desired set, still check the fixed Base Female path in the archive.
  if(doc.uv_set_library?.length){
    try{Object.assign(base,readCornerUV(base,topology,doc,false))}
    catch(e){base.uvError=e.message}
  }
  if(!base.uv&&zip){
    try{await attachUV(base,await fromZip(bytes,true))}
    catch(e){base.uvError??=e.message}
  }
  if(!base.uv)base.uvError??=missingUV
  return base
}

export async function readG2(bytes){
  const base=await inspectG2(bytes)
  check(base.topologySHA256===G2_TOPOLOGY,
    '顶点编号、多边形顺序或绕序不符合 G2F 拓扑。请重新选择官方原始 Genesis2Female.dsf。')
  return base
}

function checkBase({positions,locked}){
  check(positions instanceof Float64Array&&locked instanceof Uint8Array&&
    locked.length>0&&locked.length*3===positions.length&&positions.every(Number.isFinite),
    'Morph 基准网格无效。')
}

export function writeMorph(base,fitted,name){
  checkBase(base)
  const {positions,locked}=base
  check(fitted instanceof Float64Array&&positions.length===fitted.length&&fitted.every(Number.isFinite),
    'Morph 顶点数量或坐标无效。')
  check(typeof name==='string'&&/^[\p{L}\p{N}_-][\p{L}\p{N}_ -]{0,63}$/u.test(name)&&name===name.trim()&&
    !/^(con|nul|aux|prn|com\d|lpt\d)$/i.test(name),'请使用 1–64 位字母、数字、空格、下划线或连字符命名。')
  const bytes=new Uint8Array(4+16*locked.length), view=new DataView(bytes.buffer)
  let count=0
  for(let i=0;i<locked.length;i++){
    const p=3*i
    if(positions[p]===fitted[p]&&positions[p+1]===fitted[p+1]&&positions[p+2]===fitted[p+2])continue
    check(!locked[i],'颈缝或头部以外的顶点发生了位移。')
    const offset=4+16*count++
    view.setUint32(offset,i,true)
    for(let c=0;c<3;c++){
      // VaM reflects X from Daz to Unity. VMB stores metres, not Daz centimetres.
      const delta=(fitted[p+c]-positions[p+c])*(c===0?-1:1)
      const value=Math.fround(delta)
      check(Number.isFinite(value)&&(value!==0||delta===0),'位移超出 VMB 单精度范围。')
      view.setFloat32(offset+4+c*4,value,true)
    }
  }
  check(count,'当前形态没有位移。')
  view.setInt32(0,count,true)
  const meta={id:name,displayName:name,group:'Humanoit',region:'Head',min:'0',max:'1',
    numDeltas:String(count),isPoseControl:'false',formulas:[]}
  return {vmi:new TextEncoder().encode(JSON.stringify(meta,null,2)+'\n'),vmb:bytes.slice(0,4+16*count)}
}

// Read a plain shape pair for verification. Formula-driven morphs need VaM.
export function readMorph(base,vmi,vmb){
  checkBase(base)
  check(vmi instanceof Uint8Array&&vmi.length<=1024**2&&vmb instanceof Uint8Array&&vmb.length>=4,
    'VMI 或 VMB 文件无效。')
  let meta
  try{meta=JSON.parse(text.decode(vmi))}
  catch{throw Error('VMI 元数据无效。')}
  const view=new DataView(vmb.buffer,vmb.byteOffset,vmb.length), count=view.getInt32(0,true)
  const {positions,locked}=base
  check(count>0&&count<=locked.length&&vmb.length===4+16*count&&
    (meta?.numDeltas===count||meta?.numDeltas===String(count)),'VMI 与 VMB 的位移数量或尺寸不符。')
  check(typeof meta.id==='string'&&meta.id.trim()&&[false,'false',undefined].includes(meta.isPoseControl)&&
    (meta.formulas===undefined||(Array.isArray(meta.formulas)&&!meta.formulas.length)),
    '只支持无联动公式的静态头部形态。')
  const fitted=positions.slice(), seen=new Set()
  for(let offset=4;offset<vmb.length;offset+=16){
    const i=view.getUint32(offset,true)
    check(i<locked.length&&!locked[i]&&!seen.has(i),'VMB 索引越界、重复或指向锁定顶点。')
    seen.add(i)
    for(let c=0;c<3;c++){
      const delta=view.getFloat32(offset+4+c*4,true)
      check(Number.isFinite(delta),'VMB 位移非有限值。')
      fitted[i*3+c]+=c===0?-delta:delta
    }
  }
  return fitted
}
