import {areaCheck} from './fit-guard.js'

// Keep this closed lining separate from the surface used for landmark fitting
// and texture projection. An edge of a quad is a neighbour, its diagonal isn't.
export function nostrilPatch(polygons,rim,other){
  const adj=new Map(),index=[]
  for(const vs of polygons){
    for(let j=0;j<vs.length;j++){
      const i=vs[j]
      if(!adj.has(i))adj.set(i,new Set())
      adj.get(i).add(vs[(j+1)%vs.length]).add(vs[(j+vs.length-1)%vs.length])
    }
    for(let j=2;j<vs.length;j++)index.push(vs[0],vs[j-1],vs[j])
  }
  const inside=[...adj.keys()].filter(i=>!rim.has(i))
  // A material name alone must never unlock unrelated vertices.
  const connected=new Set(rim)
  for(const i of connected){
    if(!adj.has(i))throw Error('鼻孔边界与鼻腔不匹配。')
    for(const j of adj.get(i))connected.add(j)
  }
  if(connected.size!==adj.size||inside.some(i=>other.has(i)))
    throw Error('鼻腔顶点与其他材质重叠或存在孤立面。')
  return {inside,neighbours:inside.map(i=>[...adj.get(i)]),index:Uint32Array.from(index)}
}

// Harmonic extension of *displacement*. The skin solver has already fixed
// the rim. Averaging positions here would flatten the original cavities.
export function extendNostrils({positions,nostrils},fitted){
  if(!nostrils)return
  const {inside,neighbours}=nostrils
  for(let pass=0;pass<256;pass++){
    let change=0
    for(const [i,v] of inside.entries()){
      const ring=neighbours[i]
      for(let c=0;c<3;c++){
        let sum=0
        for(const j of ring)sum+=fitted[3*j+c]-positions[3*j+c]
        const k=3*v+c,next=positions[k]+sum/ring.length
        change=Math.max(change,Math.abs(fitted[k]-next))
        fitted[k]=next
      }
    }
    if(change<1e-11)return
  }
  throw Error('鼻腔位移未收敛，请检查网格。')
}

// Apply the continuous [0,1] slider guard to the actual float32 VMB replay.
export function checkNostrils({positions,nostrils},decoded){
  const {inside,index}=nostrils
  const {minAreaRatio,rejected}=areaCheck(positions,decoded,index)
  if(rejected)throw Error('形态变化期间鼻腔有翻转或塌陷风险，请调整鼻翼定位点。')
  return {interiorVertices:inside.length,triangles:index.length/3,minAreaRatio,rejected}
}
