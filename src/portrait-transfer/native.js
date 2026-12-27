import {lidWeights} from './native-lids.js'
import {areaCheck,guardedStep} from './fit-guard.js'
import {selectSection} from '../conform/head-target.js'

// Limit the scan's last detail step against the fitted regional surface.
// A single multiplier per vertex keeps the skin in the scan frame and the
// neutral attachment in sync even when their joint transforms differ.
export function guardPortrait(body,fit){
  const head=fit.face.snapshot.head,n=head.length/3,index=selectSection(body.triangles,true)
  const delta=Float64Array.from(fit.vertexDeltasCm.subarray(0,head.length),v=>v*.01)
  const rest=Float64Array.from(head,(v,i)=>.01*v-delta[i])
  const limited=new Uint8Array(n),free=Uint32Array.from({length:n},(_,i)=>i)
  // A trust-region clamp inside guardedStep is not a triangle rejection.
  // Reject out-of-range detail here rather than apply two different steps.
  for(let i=0;i<delta.length;i+=3)
    if(!(Math.hypot(delta[i],delta[i+1],delta[i+2])<=.035))throw Error('头部细节位移超过 35 毫米，请检查模型。')
  const checked=guardedStep({rest,index,n,free},rest,delta,.035,limited)
  if(checked===rest)throw Error('无法保留安全的面部细节，请检查定位和脸型。')
  const neutral=head.slice(),scan=fit.reconstructedPositionsCm.slice()
  for(let i=0;i<n;i++){
    if(!limited[i])continue
    const j=i*3
    const before=Math.hypot(delta[j],delta[j+1],delta[j+2])
    if(!before)continue
    const gain=Math.hypot(checked[j]-rest[j],checked[j+1]-rest[j+1],checked[j+2]-rest[j+2])/before
    for(let k=j;k<j+3;k++){
      neutral[k]=100*checked[k]
      scan[k]=fit.fittedPositionsCm[k]+gain*(scan[k]-fit.fittedPositionsCm[k])
    }
  }
  const check=areaCheck(rest,Float64Array.from(neutral,x=>x*.01),index)
  if(check.rejected)throw Error('拟合产生了不安全的局部变形，请检查中性头模。')
  const face=fit.face
  const diagnostics={...face.diagnostics,limitedVertices:limited.reduce((sum,x)=>sum+x,0)}
  return {...fit,reconstructedPositionsCm:scan,face:{...face,diagnostics,snapshot:{...face.snapshot,head:neutral}}}
}

// The visible surface splits UV seams. The scan solver and the identity
// attachment share the welded indices, with the head at the beginning.
export function nativeChart(body,fit,curves=[]){
  const {indices,baseIndex,tileUV,uv}=body,tex=tileUV??uv
  const n=fit.face.snapshot.head.length/3
  const positions=Float32Array.from(fit.reconstructedPositionsCm.subarray(0,3*n),cm=>cm*.01)
  const scale=tileUV?2:1
  const index=[],coords=[]
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2]
    if(Math.max(baseIndex[a],baseIndex[b],baseIndex[c])>=n)continue
    for(const j of [a,b,c]){
      const u=tex[2*j]*scale,v=1-tex[2*j+1]
      if(!(u>=0&&u<=1&&v>=0&&v<=1))throw Error('当前角色的面部 UV 不适合投射。')
      index.push(baseIndex[j])
      coords.push(u,v)
    }
  }
  if(!index.length||!positions.every(Number.isFinite))throw Error('缺少拟合后的头部表面。')
  return {positions,index:Uint32Array.from(index),coords:Float32Array.from(coords),lids:lidWeights(index,n,curves)}
}

// Native controls describe the outer lid edges, beyond the exposed aperture
// measured by the 68-point model. Extrapolate along each eye separately.
export function portraitPins(lm,available){
  const width=lm[45][0]-lm[36][0],height=lm[27][1]-lm[8][1]
  if(!(width>.045&&width<.16&&height>.055&&height<.22&&lm[30][2]>lm[27][2]&&
    lm[48][0]<lm[54][0]&&lm[36][0]<lm[39][0]&&lm[39][0]<lm[42][0]&&lm[42][0]<lm[45][0]))
    throw Error('眼角、鼻尖或下巴定位不可靠，请检查头部朝向和单位。')
  const points=[]
  function pin(name,p){
    const mark=available.find(m=>m.name===name&&m.region==='head')
    if(!mark)throw Error('当前角色缺少匹配的面部定位点。')
    points.push({index:mark.index,position:p.map(x=>x*100)})
  }
  for(const [name,id] of Object.entries({P1:30,P2:27,P6:36,P8:39,P13:42,P15:45,P21:48,P22:54,P29:31,P30:35,P34:8})){
    const p=lm[id].slice()
    if(id===36||id===45){
      const dx=p[0]-lm[id===36?39:42][0]
      p[0]+=.12*dx
      p[1]+=.04*Math.abs(dx)
      p[2]-=.09*Math.abs(dx)
    }
    pin(name,p)
  }
  for(const [name,i] of [['P7',37],['P9',40],['P14',43],['P16',46]])
    pin(name,lm[i].map((v,k)=>(v+lm[i+1][k])*.5))
  return points
}

export function applyIrises(look,irises,scale){
  if(!irises)return
  const pair={}
  for(const side of ['left','right']){
    const {radiusMm,srgb}=irises[side]??{}
    if(!Number.isFinite(radiusMm)||radiusMm<3||radiusMm>8||!Array.isArray(srgb)||srgb.length!==3||
      !srgb.every(x=>Number.isInteger(x)&&x>=0&&x<=255))throw Error('虹膜参数无效。')
    // Inverse of the procedural iris radius in portrait/iris.js.
    const size=Math.round(100*(radiusMm/scale/6.04-.774)/.452)
    pair[side]={eyeIris:Math.max(0,Math.min(100,size)),eyeColor:'#'+srgb.map(v=>v.toString(16).padStart(2,'0')).join('')}
  }
  look.eyeSource='studio'
  Object.assign(look,pair.left)
  // Keep independent pupil, wetness and other artist adjustments.
  for(const side of ['left','right']){
    for(const key of ['eyeIris','eyeColor']){
      if(look.eyeSides?.[side])delete look.eyeSides[side][key]
      if(pair[side][key]!==look[key]){
        look.eyeSides??={}
        look.eyeSides[side]??={}
        look.eyeSides[side][key]=pair[side][key]
      }
    }
  }
}
