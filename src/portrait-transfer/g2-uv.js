// DSON UV set and geometry definitions:
// https://docs.daz3d.com/public/dson_spec/object_definitions/uv_set/start
// The official DIM ZIP also contains Victoria 5 and many clothing UV sets.
// Only open the Base Female file, never a URL taken from the DSF.
const basePath=/(?:^|\/)data\/daz 3d\/genesis 2\/female\/uv sets\/daz 3d\/base\/base female\.dsf$/i
export const isBaseUVPath=name=>basePath.test(name.replace(/%20/ig,' ').replaceAll('\\','/'))
export const missingUV='缺少 G2F 的 Base Female UV。请选择女性主包 ZIP 或补选 Base Female.dsf。'

function check(ok,reason){
  if(!ok)throw Error(reason)
}

function rows(table){
  if(Array.isArray(table))return table
  check(Array.isArray(table?.values)&&(table.count===undefined||table.count===table.values.length),
    'UV 数据表缺失或数量不匹配。')
  return table.values
}

const decoded=s=>typeof s==='string'?s.replace(/%20/ig,' ').trim():''
function select(doc,reference,external){
  const library=doc?.uv_set_library
  check(Array.isArray(library)&&library.length,missingUV)
  const origin=decoded(doc.asset_info?.id)
  if(external&&origin)check(isBaseUVPath(origin),'请选择 Genesis 2 Female 的 Base Female.dsf。')
  const [path,fragment]=decoded(reference).split('#')
  const named=library.filter(set=>[set?.id,set?.name,set?.label].some(s=>/^base[ _-]?female$/i.test(decoded(s))))
  const byId=fragment&&((external&&isBaseUVPath(path))||(!external&&!path))
  const choices=byId?library.filter(set=>decoded(set?.id)===fragment):
    named.length?named:external&&origin?library:[]
  check(choices.length===1&&decoded(choices[0]?.id),'未能唯一确定 Base Female UV。请检查 UV 文件和默认 UV 引用。')
  check(![choices[0].id,choices[0].name,choices[0].label].some(s=>/^victoria[ _-]?5$/i.test(decoded(s))),
    '此套 UV 为 Victoria 5，请补选 Base Female.dsf。')
  return choices[0]
}

// DSON uses [original polygon ID, global mesh vertex ID, UV ID] for seams.
// A split corner can occur twice after a quad is triangulated. Leave V up
// and preserve each tile's integer offset until material-specific baking.
export function readCornerUV(base,topology,doc,external){
  const {polys,triPolys,reference}=topology
  const vertexCount=base.positions.length/3
  const set=select(doc,reference,external)
  check(set.vertex_count===vertexCount,'UV 的顶点数量与 G2F 不符。')
  const uv=rows(set.uvs)
  check(uv.length>=vertexCount&&uv.length<=vertexCount+4*polys.length&&uv.every(pair=>
    Array.isArray(pair)&&pair.length===2&&pair.every(x=>Number.isFinite(x)&&Math.abs(x)<1024)),
    'UV 坐标数量或数值无效。')
  const overrides=new Map()
  const seams=rows(set.polygon_vertex_indices??[])
  check(seams.length<=4*polys.length,'UV 接缝表过长。')
  for(const row of seams){
    check(Array.isArray(row)&&row.length===3&&row.every(Number.isInteger),'UV 接缝索引无效。')
    const [p,v,t]=row
    check(polys[p]?.includes(v,2)&&t>=0&&t<uv.length,'UV 接缝与原始面片、顶点或坐标编号不符。')
    const key=p*vertexCount+v
    check(!overrides.has(key),'UV 接缝重复指定同一面角。')
    overrides.set(key,t)
  }
  const corners=new Float32Array(base.index.length*2)
  for(let i=0;i<base.index.length;i++){
    const v=base.index[i],p=triPolys[Math.floor(i/3)]
    const t=overrides.get(p*vertexCount+v)??v
    corners.set(uv[t],2*i)
  }
  return {uv:corners,uvLabel:decoded(set.id)}
}
