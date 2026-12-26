import {fitHead} from './fit.js'
import {areaCheck} from './fit-guard.js'
import {writeMorph,readMorph} from './g2.js'
import {compareViews,frameFor,raster} from './view.js'
import {extendNostrils,checkNostrils} from './nostrils.js'

export const angles=[0,45,90]

export function correspondences(base,source){
  for(const marks of [base.marks,source.marks]){
    if(!marks||marks.length<13||marks.length>18||
      !Array.from(marks.slice(0,13)).every(p=>p?.length===3&&p.every(Number.isFinite)))
      throw Error('请标完全部 13 对定位点。')
    for(const [i,j] of [[0,1],[1,2],[2,3],[7,8],[9,10]]){
      if(marks[i][0]>=marks[j][0])throw Error('请按画面从左到右核对眼角、嘴角和鼻翼顺序。')
    }
    for(const [i,j] of [[1,4],[4,5],[5,11],[11,12],[12,6]]){
      if(marks[i][1]<=marks[j][1])throw Error('请核对鼻尖、鼻底、上下唇和下巴的高度顺序。')
    }
  }
  const pairs=[]
  for(let i=0;i<18;i++){
    const a=base.marks[i],b=source.marks[i]
    if(a&&b)pairs.push({base:a,source:b})
  }
  return pairs
}

function transformed([x,y,z],m){
  return [0,1,2].map(k=>m[k]*x+m[k+4]*y+m[k+8]*z+m[k+12])
}

export function transfer({base,source,name},onProgress){
  const pairs=correspondences(base,source)
  const {positions,aligned,stats}=fitHead(base,source,pairs,{onProgress,semantic:true})
  onProgress?.('回读 Morph，检查颈缝和三角面')
  extendNostrils(base,positions)
  const {vmi,vmb}=writeMorph(base,positions,name)
  const decoded=readMorph(base,vmi,vmb)
  const nostrils=base.nostrils&&checkNostrils(base,decoded)
  let max=0
  for(let i=0;i<decoded.length;i++){
    max=Math.max(max,Math.abs(positions[i]-decoded[i]))
  }
  if(max>1e-8||areaCheck(base.positions,decoded,base.index).rejected)
    throw Error('Morph 回读后几何发生变化，请重新检查定位点。')
  const ref={index:source.index,positions:aligned}
  const target={index:base.index,positions:decoded}
  const frame=frameFor(ref)
  const marks=source.marks.slice(0,13).map(p=>transformed(p,stats.matrix))
  const views=angles.map(angle=>{
    onProgress?.('比对白模 · '+angle+'°')
    const left=raster(ref,frame,angle),right=raster(target,frame,angle)
    const {metrics,heat}=compareViews(left,right,marks)
    if(!metrics.depthMm||!metrics.contourMm)throw Error('当前视角没有可比较的面部区域。')
    return {angle,size:left.size,source:left.rgba,fitted:right.rgba,heat,metrics}
  })
  const report={
    target:'VaM 1.x · Genesis 2 Female', kind:'head skin only', unit:'model mm',
    correspondences:pairs.length,morphDeltas:(vmb.length-4)/16, maxAxisRoundtripMm:1000*max,
    fit:stats, views:views.map(v=>v.metrics),
    notes:['Same orthographic frame at each angle, evaluated after VMB decoding.',
      'Absolute common-ray depth error, brow to chin in the reference face mask. Missing pixels are counted separately.',
      'Row silhouette error on both edges at 0 degrees and the forward edge at 45 and 90 degrees.',
      'Neither a likeness score nor a test in VaM. No eye, jaw, expression or animation validation.']
  }
  if(nostrils)report.nostrils=nostrils
  return {name,views,report,vmi,vmb}
}
