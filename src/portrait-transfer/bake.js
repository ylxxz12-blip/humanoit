// Like Vkit's texture_bake and vam/uv, bake in target UV space. Resolve
// each texel on the decoded Morph, then project in 3D onto the aligned head.
// Sampling the source triangle's own corners preserves discontinuous UVs.
import {BufferGeometry,BufferAttribute,Vector3,Triangle} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {sample} from './texel.js'

const faceGroups=new Set(['face','lips','nostrils'])
const decalGroups=new Set(['neck','ears','head'])

// VaM stores the head, ears and neck on a separate torso sheet.
export function faceUV({index,uv,materials},groups=faceGroups){
  if(!uv||uv.length!==index.length*2||materials?.length*3!==index.length)
    throw Error('缺少与基模三角面对应的 UV 或材质分区。')
  const coords=new Float32Array(uv.length).fill(NaN)
  let count=0
  for(let i=0;i<uv.length;i+=6){
    if(!groups.has(materials[i/6]))continue
    const x=Math.floor((uv[i]+uv[i+2]+uv[i+4])/3)
    const y=Math.floor((uv[i+1]+uv[i+3]+uv[i+5])/3)
    for(let j=i;j<i+6;j+=2){
      const u=uv[j]-x,v=uv[j+1]-y
      if(!(u>=-.002&&u<=1.002&&v>=-.002&&v<=1.002))
        throw Error('面部 UV 跨越了单张贴图的边界，请核对 Base Female UV。')
      coords[j]=u
      coords[j+1]=1-v
    }
    count++
  }
  if(!count)throw Error(groups===faceGroups?'没有可用的 Face 或 Lips 面片。':'没有可用的头颈面片。')
  return {coords,count}
}

// Grow colours into empty borders before JPEG encoding and mip filtering.
// Preserve the measured interior mask separately from the filled pixels.
function pad(data,size,coverage,radius,details){
  const queue=new Uint32Array(coverage.length)
  let head=0,tail=0
  for(let k=0;k<coverage.length;k++){
    if(coverage[k]===2&&(coverage[k-1]!==2||coverage[k+1]!==2||
      coverage[k-size]!==2||coverage[k+size]!==2))queue[tail++]=k
  }
  function copy(k,q){
    if(coverage[q]>=2)return
    coverage[q]=3
    const a=k*4,b=q*4
    data[b]=data[a];data[b+1]=data[a+1];data[b+2]=data[a+2];data[b+3]=data[a+3]
    for(const detail of details){
      detail[b]=detail[a];detail[b+1]=detail[a+1];detail[b+2]=detail[a+2]
    }
    queue[tail++]=q
  }
  for(let layer=0;layer<radius&&head<tail;layer++){
    const end=tail
    while(head<end){
      const k=queue[head++]
      if(k%size)copy(k,k-1)
      if(k%size!==size-1)copy(k,k+1)
      if(k>=size)copy(k,k-size)
      if(k+size<coverage.length)copy(k,k+size)
    }
  }
}

export function bakeFace(source,target,image,size=2048,progress){
  return bakeSurface(source,target,image,size,progress,faceUV(target))
}

// Fade in model space, not UV space. The UV islands can split at the ears
// or scalp. The 52 shared vertices at the lower neck must stay transparent.
export function bakeNeck(source,target,image,size=2048,progress){
  const {neck,positions:p,index}=target
  if(!neck?.length)throw Error('缺少颈缝，无法生成头颈过渡。')
  const distance=new Float32Array(p.length/3).fill(.04)
  for(const id of new Set(index)){
    const i=3*id
    for(const v of neck){
      const j=3*v
      distance[id]=Math.min(distance[id],Math.hypot(p[i]-p[j],p[i+1]-p[j+1],p[i+2]-p[j+2]))
    }
  }
  return bakeSurface(source,target,image,size,progress,faceUV(target,decalGroups),distance)
}

// A native chart supplies top-left UVs per triangle corner. The optional
// sampler can pack additional scalar data before padding in the same pass.
export function bakeSurface(source,target,image,size,progress,chart,distance){
  const src=source.texture?.uv
  if(!src||src.length!==source.index.length*2||image.data.length!==image.width*image.height*4)
    throw Error('源头模缺少有效的原色贴图或 UV。')
  if(!Number.isInteger(size)||size<8||size>4096)throw Error('UV 输出尺寸无效。')
  const {coords:uv,count,pack,collar,pigment}=chart,p=target.positions,ids=target.index
  // Ear position is preserved on the target even when the reference has a
  // different ear shape. Keep the stricter 12 mm limit on the face itself.
  const limit=distance ? .035 : .012
  const data=new Uint8ClampedArray(size*size*4),coverage=new Uint8Array(size*size)
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(source.positions,3))
  geometry.setIndex(new BufferAttribute(source.index,1))
  const tree=new MeshBVH(geometry,{indirect:true,maxLeafSize:5})
  const q=new Vector3(),bary=new Vector3(),hit={point:new Vector3()},tri=new Triangle()
  let cached=-1,valid=0,overlap=0,total=0,far=0,done=0,bodyFallback=0,area=0
  const sum=[0,0,0]
  for(let i=0;i<ids.length;i+=3){
    const k=2*i
    if(Number.isNaN(uv[k]))continue
    if(done++%100===0)progress?.(done/count)
    const x0=uv[k]*size-.5,y0=uv[k+1]*size-.5
    const x1=uv[k+2]*size-.5,y1=uv[k+3]*size-.5
    const x2=uv[k+4]*size-.5,y2=uv[k+5]*size-.5
    const det=(x1-x0)*(y2-y0)-(x2-x0)*(y1-y0)
    if(Math.abs(det)<1e-12)continue
    area+=Math.abs(det)*.5
    if(area>size*size*1.1)throw Error('面部 UV 存在大面积重叠。')
    const a=3*ids[i],b=3*ids[i+1],c=3*ids[i+2]
    const lx=Math.max(0,Math.ceil(Math.min(x0,x1,x2))),hx=Math.min(size-1,Math.floor(Math.max(x0,x1,x2)))
    const ly=Math.max(0,Math.ceil(Math.min(y0,y1,y2))),hy=Math.min(size-1,Math.floor(Math.max(y0,y1,y2)))
    for(let y=ly;y<=hy;y++)for(let x=lx;x<=hx;x++){
      const s=((x-x0)*(y2-y0)-(x2-x0)*(y-y0))/det
      const t=((x1-x0)*(y-y0)-(x-x0)*(y1-y0))/det
      const r=1-s-t
      if(Math.min(r,s,t)<-1e-7)continue
      const pixel=y*size+x
      if(coverage[pixel]){
        if(Math.min(r,s,t)>1e-5)overlap++
        continue
      }
      coverage[pixel]=1
      total++
      q.set(r*p[a]+s*p[b]+t*p[c],r*p[a+1]+s*p[b+1]+t*p[c+1],r*p[a+2]+s*p[b+2]+t*p[c+2])
      const neck=collar&&q.y<collar.start
      const reach=neck ? .035 : limit
      if(!tree.closestPointToPoint(q,hit,0,reach)||hit.distance>reach){
        // Some crops end above the shoulder. Fill only the lower neck with
        // the body material. Never let that exception hide a facial hole.
        if(neck&&collar.fill){
          collar.fill(data,4*pixel)
          coverage[pixel]=2
          bodyFallback++
        }
        continue
      }
      const id=3*hit.faceIndex
      if(id!==cached){
        tri.a.fromArray(source.positions,3*source.index[id])
        tri.b.fromArray(source.positions,3*source.index[id+1])
        tri.c.fromArray(source.positions,3*source.index[id+2])
        cached=id
      }
      if(!tri.getBarycoord(hit.point,bary))continue
      const j=id*2
      const u=bary.x*src[j]+bary.y*src[j+2]+bary.z*src[j+4]
      const v=bary.x*src[j+1]+bary.y*src[j+3]+bary.z*src[j+5]
      if(!(u>=-1e-6&&u<=1.000001&&v>=-1e-6&&v<=1.000001))continue
      sample(image,u,v,data,4*pixel)
      pack?.(data,4*pixel,u,v,q,hit.distance,id,i)
      pigment?.sample(data,4*pixel,q,i,r,s,t)
      if(distance){
        const d=r*distance[ids[i]]+s*distance[ids[i+1]]+t*distance[ids[i+2]]
        const f=Math.min(1,Math.max(0,(d-.009)/.028))
        data[4*pixel+3]=255*f*f*(3-2*f)
      }
      for(let d=0;d<3;d++)sum[d]+=data[pixel*4+d]
      if(hit.distance>.003)far++
      coverage[pixel]=2
      valid++
    }
  }
  const region=distance?'头颈':'面部'
  if(total<size*size*.01||overlap>total*.01)throw Error(region+' UV 覆盖不足或重叠，请核对 UV 文件。')
  if(!valid||valid<(total-bodyFallback)*.995)throw Error('超过 0.5% 的'+region+'像素未找到对应皮肤，请检查定位和脸型。')
  pigment?.finish(data)
  pad(data,size,coverage,distance?Math.max(1,size/1024):Math.max(4,size/128),[chart.normal,...(chart.extraMaps??[])].filter(Boolean))
  for(let k=0;k<coverage.length;k++){
    if(coverage[k]===1)throw Error(region+'贴图有无法填补的空洞，请检查定位。')
    if(!distance&&coverage[k]===0){
      for(let d=0;d<3;d++)data[4*k+d]=sum[d]/valid
      data[4*k+3]=255
    }
  }
  return {data,width:size,height:size,uv,stats:{size,triangles:count,texels:total,projected:valid,
    over3mm:far,overlap,paddedHoles:total-valid-bodyFallback,...(collar&&{bodyFallback})}}
}
