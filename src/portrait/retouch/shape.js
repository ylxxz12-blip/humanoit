import {extended,forms,extraState} from './parameters.js'
import {buildForms} from './forms.js'
// Distances are millimetres in a local, eye-centred frame. Positive X is
// the subject's left. The UI and the headless exporter use this same kernel.
const controls=[
  ['noseTip','鼻尖',0,-39,126,7,7,9],
  ['bridge','鼻梁',0,-19,114,6,12,12],
  ['ala','鼻翼',14,-45,106,5,6,7],
  ['malar','苹果肌',37,-32,92,15,16,16],
  ['cheek','下颊',46,-65,79,16,19,18],
  ['chin','下巴',0,-105,106,17,12,15],
  ['brow','眉弓',25,21,98,18,9,13],
  ['underEye','眼下',32,-16,93,13,7,11],
  ['temple','太阳穴',62,10,67,12,20,18],
  ['jaw','下颌角',57,-87,44,15,14,22],
  ['eyeDepth','眼窝',31,0,92,21,11,19],
  ['mouthDepth','口唇',0,-69,105,32,16,22]
]
export const regions=controls.map(([id,label,x,...rest])=>({id,label,pair:x>0,field:[x,...rest]}))
export const angles=['正面','左 15°','左 50°','左 60°','右 15°','右 30°','右 40°','右 60°']
export const degrees=[0,-15,-50,-60,15,30,40,60]

const smooth=t=>t<=0?0:t>=1?1:t*t*(3-2*t)
const range=(val,lo,hi)=>Number.isFinite(val)&&val>=lo&&val<=hi
export function initialState(model){
  return {format:'humanoit.portrait/2',model,...extended(),bindLids:false,lock:true,mirror:true,pose:0,strength:1,
    values:Object.fromEntries(regions.map(({id,pair})=>[id,pair?[0,0]:0]))}
}

export function validateState(state,model,poses,count=500000){
  const {format,lock,mirror,pose,strength,values,bindLids=false}=state??{}
  const legacy=format==='humanoit.portrait/1'
  // Earlier v2 files have no landmark switch. Keep their original brush shape.
  const fields=legacy?7:state&&Object.hasOwn(state,'bindLids')?14:13
  if((!legacy&&format!=='humanoit.portrait/2')||Object.keys(state).length!==fields||
    !values||Object.keys(values).length!==regions.length)throw Error('需要完整的 Humanoit 面部精修参数。')
  if(state.model!==model)throw Error('参数与当前头模不匹配，请打开导出参数时使用的模型。')
  if(typeof bindLids!=='boolean'||typeof lock!=='boolean'||typeof mirror!=='boolean'||!Number.isInteger(pose)||!range(pose,0,poses)||!range(strength,0,1))throw Error('请检查锁定、对称、表情编号和强度。')
  for(const {id,label,pair} of regions){
    const v=values[id]
    if(pair?(!Array.isArray(v)||v.length!==2||!range(v[0],-1,1)||!range(v[1],-1,1)||(mirror&&v[0]!==v[1])):!range(v,-1,1)){
      throw Error(label+'参数错误。范围为 −1 至 1，开启对称时左右值须相同。')
    }
  }
  return {format:'humanoit.portrait/2',model,...extraState(state,legacy,count),bindLids,lock,mirror,pose,strength,values:structuredClone(values)}
}

export function setDepth(state,region,side,mm){
  const value=Math.round(Math.max(-1,Math.min(1,mm))*100)/100
  if(!region.pair)state.values[region.id]=value
  else if(state.mirror)state.values[region.id]=[value,value]
  else state.values[region.id][side]=value
}

export function setMirror(state,mirror,side){
  state.mirror=mirror
  if(mirror)for(const {id,pair} of forms)if(pair)state.form[id].fill(state.form[id][side])
  if(mirror)for(const {id,pair} of regions)if(pair)state.values[id].fill(state.values[id][side])
}

// Recompute the geometric *difference* in smooth normals. Keep custom detail
// and split UV seams intact, even on GLBs without an explicit NORMAL stream.
function surface(base,triangles){
  const map=new Map(),weld=new Uint32Array(base.length/3)
  for(let j=0;j<base.length;j+=3){
    const key=base[j]+','+base[j+1]+','+base[j+2]
    if(!map.has(key))map.set(key,j)
    weld[j/3]=map.get(key)
  }
  const sum=new Float32Array(base.length),face=new Float32Array(triangles.length)
  return (v,n,init=false)=>{
    sum.fill(0)
    for(let f=0;f<triangles.length;f+=3){
      const a=weld[triangles[f]],b=weld[triangles[f+1]],c=weld[triangles[f+2]]
      const x=v[b]-v[a],y=v[b+1]-v[a+1],z=v[b+2]-v[a+2]
      const u=v[c]-v[a],s=v[c+1]-v[a+1],t=v[c+2]-v[a+2]
      const i=y*t-z*s,j=z*u-x*t,k=x*s-y*u
      if(init){face[f]=i;face[f+1]=j;face[f+2]=k}
      else if(i*face[f]+j*face[f+1]+k*face[f+2]<-1e-20)throw Error('局部网格翻转，请减小调整幅度。')
      for(let l=0;l<3;l++){
        const q=weld[triangles[f+l]]
        sum[q]+=i;sum[q+1]+=j;sum[q+2]+=k
      }
    }
    for(let i=0;i<weld.length;i++){
      const j=weld[i],len=Math.hypot(sum[j],sum[j+1],sum[j+2])||1
      for(let k=0;k<3;k++)n[i*3+k]=sum[j+k]/len
    }
  }
}

export function createShape({base,normals,triangles,front,frame,weights={},landmarks}){
  const count=base.length/3
  const form=buildForms(base,frame,front,landmarks)
  const compute=surface(base,triangles),rest=new Float32Array(base.length)
  compute(base,rest,true)
  const source=normals??rest
  const ray=new Float32Array(base.length),left=new Float32Array(count)
  const fields=regions.map(()=>new Float32Array(count))
  // Move the entire eyelid / lip contact patch together with its independent
  // parts. A scale about the camera keeps their front projections coincident.
  const coupled=regions.map(({id})=>id==='eyeDepth'||id==='mouthDepth')
  const distance=new Float32Array(count)
  const pivotDistance=(id,side)=>Math.hypot(front[0]-(id==='eyeDepth'?(side?-.031:.031):0),
    front[1]+(id==='eyeDepth'?0:.069),front[2]-(id==='eyeDepth'?.092:.105))
  function motion(state,region,side){
    const v=state.values[region.id],d=(region.pair?v[side]:v)*.001
    if(!state.lock||!front)return {scale:1,offset:[0,0,d]}
    const fraction=d/pivotDistance(region.id,side)
    return {scale:1-fraction,offset:front.map(x=>x*fraction)}
  }
  const {origin,scale,cos,sin}=frame
  for(let i=0;i<count;i++){
    const j=i*3
    const dx=(base[j]-origin[0])*scale,dy=(base[j+1]-origin[1])*scale
    const x=dx*cos+dy*sin,y=dy*cos-dx*sin,z=(base[j+2]-origin[2])*scale+81
    left[i]=smooth((x+6)/12)
    const len=front?Math.hypot(front[0]-base[j],front[1]-base[j+1],front[2]-base[j+2]):1
    distance[i]=len
    if(front)for(let a=0;a<3;a++)ray[j+a]=(front[a]-base[j+a])/len
    else ray[j+2]=1
    // Fallback guards for plain Skin exports without calibrated vertex masks.
    const eye=smooth((Math.hypot((Math.abs(x)-31)*.52,y,(z-93)*.55)-5)/9)
    const lip=smooth((Math.hypot(x*.38,y+69,(z-106)*.55)-10)/10)
    for(let k=0;k<regions.length;k++){
      const {id,field:[a,b,c,u,v,w]}=regions[k]
      if(weights[id]){
        fields[k][i]=weights[id][i]
        continue
      }
      const r=((Math.abs(x)-a)/u)**2+((y-b)/v)**2+((z-c)/w)**2
      if(coupled[k]){
        const guard=id==='eyeDepth'?smooth((Math.abs(x)-5)/10):smooth((-y-46)/10)
        fields[k][i]=smooth((1.6-Math.sqrt(r))/.6)*guard
      }else fields[k][i]=Math.max(0,(Math.exp(-r/2)-.015)/.985)*eye*lip
    }
  }
  const pins=[]
  fields.forEach((field,k)=>{
    const {pair,id,field:[cx,cy,cz]}=regions[k]
    let peak=0
    for(const value of field)peak=Math.max(peak,value)
    if(peak&&!weights[id])for(let i=0;i<count;i++)field[i]/=peak
    for(let side=0;side<=(pair?1:0);side++){
      let index=-1,score=.12
      for(let i=0;i<count;i++){
        if(pair&&Number(left[i]<.5)!==side)continue
        let value=field[i]
        if(coupled[k]&&value>score){
          const j=3*i,x=(base[j]-origin[0])*scale,y=(base[j+1]-origin[1])*scale
          value-=.001*Math.hypot(Math.abs(x*cos+y*sin)-cx,y*cos-x*sin-cy,(base[j+2]-origin[2])*scale+81-cz)
        }
        if(value>score){index=i;score=value}
      }
      if(index>=0)pins.push({region:regions[k],index,side})
    }
  })
  function pick(index){
    let score=.10,region
    fields.forEach((f,k)=>{if(f[index]>score){score=f[index];region=regions[k]}})
    return region&&{region,side:Number(left[index]<.5),score}
  }
  function deform(state){
    const positions=base.slice(),out=source.slice()
    const values=regions.map(({id})=>state.values[id])
    if(!values.flat().some(Boolean)&&!Object.values(state.form).flat().some(Boolean)&&!state.sculpt.length)return {positions,normals:out}
    form.apply(state,positions)
    const linked=regions.map((region,k)=>coupled[k]&&[motion(state,region,0),motion(state,region,1)])
    for(let i=0;i<count;i++){
      let depth=0,axial=0
      for(let k=0;k<fields.length;k++){
        if(!fields[k][i])continue
        if(coupled[k]){
          const {scale,offset}=linked[k][Number(left[i]<.5)]
          if(state.lock&&front)depth+=fields[k][i]*distance[i]*(1-scale)*1000
          else axial+=fields[k][i]*offset[2]
          continue
        }
        const v=values[k]
        depth+=fields[k][i]*(typeof v==='number'?v:v[0]*left[i]+v[1]*(1-left[i]))
      }
      const j=3*i
      if(state.lock&&front&&depth&&(base[j]!==positions[j]||base[j+1]!==positions[j+1])){
        const dx=front[0]-positions[j],dy=front[1]-positions[j+1],dz=front[2]-positions[j+2]
        const t=depth*.001/Math.hypot(dx,dy,dz)
        positions[j]+=t*dx;positions[j+1]+=t*dy;positions[j+2]+=t*dz
      }else for(let k=j;k<j+3;k++)positions[k]+=depth*.001*(state.lock?ray[k]:source[k])+(k===j+2?axial:0)
    }
    compute(positions,out)
    if(normals)for(let j=0;j<out.length;j+=3){
      if(out[j]===rest[j]&&out[j+1]===rest[j+1]&&out[j+2]===rest[j+2]){
        out.set(source.subarray(j,j+3),j)
        continue
      }
      for(let a=j;a<j+3;a++)out[a]+=source[a]-rest[a]
      const len=Math.hypot(out[j],out[j+1],out[j+2])||1
      for(let a=j;a<j+3;a++)out[a]/=len
    }
    return {positions,normals:out}
  }
  return {pins,pick,deform,source,motion,form}
}
