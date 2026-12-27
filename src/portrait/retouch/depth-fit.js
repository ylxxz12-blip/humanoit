// One shared depth edit. Cameras and per-photo expressions stay fixed throughout.
// Measurements use the same 1200 px reference plane as camera calibration.
import {Vector3} from 'three'
import {projection} from './calibration.js'
import {regions,setDepth} from './shape.js'
import {projectSurface} from './texture.js'

const pixel=(m,p,i)=>new Vector3().fromArray(p,3*i).applyMatrix4(m).multiplyScalar(600)
const direction=lens=>new Vector3(...lens.pos).sub(new Vector3(...lens.target)).normalize()
const unit=n=>Number.isFinite(n)&&n>=0&&n<=1
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x))
const loss=d=>16*(Math.hypot(1,d/4)-1)

function observations(head,state,spec,base){
  if(!spec||spec.model!==head.model)throw Error('对应点与当前头模不匹配。')
  if(!Array.isArray(spec.views)||spec.views.length<2||spec.views.length>7)
    throw Error('联合深度需要至少两个不同的辅助机位。')
  const used=new Set(),dirs=[]
  const views=spec.views.map(item=>{
    const {view,points,pose=0,strength=1,holdout=false}=item??{}
    if(!Number.isInteger(view)||view<2||view>8||used.has(view))throw Error('辅助机位须为不重复的 02 至 08。')
    used.add(view)
    if(!Number.isInteger(pose)||pose<0||pose>head.poses.length||!unit(strength)||typeof holdout!=='boolean')
      throw Error('请检查机位的表情、强度和留出设置。')
    if(!Array.isArray(points)||points.length<4||points.length>1024)throw Error('每个机位需要 4 至 1024 对对应点。')
    const lens=head.lens(state,view-1),m=projection(lens),dir=direction(lens)
    const p=pose?head.posed(state,pose,strength):base
    const {uv,depth,size,zbuf,facing}=projectSurface(lens,p,head.triangles)
    const front=new Uint8Array(p.length/3)
    for(let f=0;f<facing.length;f++)if(facing[f]>0){
      for(let k=0;k<3;k++)front[head.triangles[3*f+k]]=1
    }
    const seen=new Set(),locations=new Set(),samples=[]
    for(const point of points){
      const {vertex,x,y,weight=1}=point??{}
      if(!Number.isInteger(vertex)||vertex<0||vertex>=front.length||seen.has(vertex)||
        !unit(x)||!unit(y)||!unit(weight)||weight===0)throw Error('请检查顶点编号、重复标记、归一化坐标和权重。')
      seen.add(vertex)
      const u=uv[vertex*2],v=uv[vertex*2+1]
      if(!front[vertex]||!(u>=0&&u<1&&v>=0&&v<1&&depth[vertex]>.005))continue
      const x0=Math.floor(u*size),y0=Math.floor(v*size)
      let z=zbuf[y0*size+x0]
      // The centre of the pixel at an open mesh edge may be background.
      if(z===Infinity){
        for(let j=Math.max(0,y0-1);j<=Math.min(size-1,y0+1);j++)
          for(let i=Math.max(0,x0-1);i<=Math.min(size-1,x0+1);i++)z=Math.min(z,zbuf[j*size+i])
      }
      if(!(Math.abs(z-depth[vertex])<.0035))continue
      const xy=pixel(m,p,vertex),dx=xy.x-1200*(x-.5),dy=xy.y-1200*(.5-y)
      if(Math.hypot(dx,dy)>50)continue
      // A split UV seam can carry multiple indices for the same 3D point.
      const location=p.subarray(vertex*3,vertex*3+3).join()
      if(locations.has(location))continue
      locations.add(location)
      samples.push({vertex,weight,xy,dx,dy})
    }
    if(samples.length<4)throw Error('机位 '+view+' 可见有效点不足 4 对，请检查遮挡和相机校准。')
    if(!holdout)dirs.push(dir)
    const sum=samples.reduce((s,a)=>s+a.weight,0)
    for(const a of samples)a.weight/=sum
    return {view,pose,strength,holdout,skipped:points.length-samples.length,m,p,samples}
  })
  const angle=(a,b)=>a.angleTo(b)*180/Math.PI
  const axis=direction(head.views[0])
  if(!dirs.some(a=>angle(a,axis)>15&&dirs.some(b=>angle(a,b)>15)))
    throw Error('请提供至少两个夹角超过 15° 的拟合机位，包含清晰的斜侧面。')
  return views
}

function controls(state,brushes=[]){
  const fields=[]
  for(const region of regions){
    for(const side of region.pair&&!state.mirror?[0,1]:[0]){
      const value=state.values[region.id]
      fields.push({start:region.pair?value[side]:value,limit:1,
        write:(draft,n)=>setDepth(draft,region,side,n)})
    }
  }
  // Optional broad depth brushes (e.g. jaw and chin). Keep all existing edits,
  // and reuse an identical brush on subsequent runs instead of stacking copies.
  if(!Array.isArray(brushes)||brushes.length>12)throw Error('最多指定 12 处深度雕刻。')
  const seen=new Set()
  for(const brush of brushes){
    const {vertex,radius}=brush??{}
    if(!Number.isInteger(vertex)||seen.has(vertex)||!Number.isFinite(radius)||radius<10||radius>50)
      throw Error('深度雕刻需使用不同的顶点和 10 至 50 毫米的半径。')
    seen.add(vertex)
    const pair=state.mirror
    let i=state.sculpt.findIndex(b=>b.vertex===vertex&&b.radius===radius&&b.pair===pair)
    if(i<0){
      i=state.sculpt.length
      state.sculpt.push({vertex,radius,pair,dx:0,dy:0,dz:0})
    }
    fields.push({start:state.sculpt[i].dz,limit:3,
      write:(draft,n)=>{draft.sculpt[i].dz=Math.round(n*100)/100}})
  }
  return fields
}

// Bounded, iteratively reweighted least squares. Equal total weight per photo,
// paired X/Y residuals, a 4 px robust scale and a prior on movement from this edit.
function solve(head,state,views,base,fields){
  const samples=views.filter(v=>!v.holdout).flatMap(v=>v.samples)
  for(const field of fields){
    const {start,write}=field
    const draft=structuredClone(state),h=start>0?-.1:.1
    write(draft,start+h)
    const step=Math.round((start+h)*100)/100-start
    const moved=head.deform(draft).positions
    // All poses use the same additive displacement. A probe through the editor
    // deformer also honours custom falloffs, seams and eye/mouth attachments.
    const col=[]
    for(const {holdout,samples,m,p} of views)if(!holdout)for(const {xy,vertex} of samples){
      const j=3*vertex
      const d=new Vector3().fromArray(p,j).add(new Vector3().fromArray(moved,j))
        .sub(new Vector3().fromArray(base,j)).applyMatrix4(m).multiplyScalar(600).sub(xy)
      col.push([d.x/step,d.y/step])
    }
    Object.assign(field,{col,delta:0})
  }
  const residual=samples.map(({dx,dy})=>[dx,dy])
  for(let iter=0;iter<40;iter++){
    const w=samples.map(({weight},i)=>weight/Math.hypot(1,residual[i][0]/4,residual[i][1]/4))
    let change=0
    for(const f of fields){
      let den=.06,num=.06*f.delta
      for(let i=0;i<samples.length;i++){
        const [x,y]=f.col[i],[u,v]=residual[i]
        den+=w[i]*(x*x+y*y)
        num+=w[i]*(x*u+y*v)
      }
      const next=clamp(f.delta-num/den,-f.limit-f.start,f.limit-f.start),step=next-f.delta
      change=Math.max(change,Math.abs(step))
      f.delta=next
      for(let i=0;i<samples.length;i++){
        residual[i][0]+=step*f.col[i][0]
        residual[i][1]+=step*f.col[i][1]
      }
    }
    if(change<.0005)break
  }
}

function errors(views,head,state){
  return views.map(({view,pose,strength,holdout,skipped,samples,m})=>{
    const p=state&&head.posed(state,pose,strength)
    let score=0,rms=0
    for(const {vertex,xy,dx,dy,weight} of samples){
      const d=p?pixel(m,p,vertex).sub(xy):{x:0,y:0}
      const r=Math.hypot(dx+d.x,dy+d.y)
      score+=weight*loss(r)
      rms+=weight*r*r
    }
    return {view,pose,strength,holdout,skipped,count:samples.length,score,rms:Math.sqrt(rms)}
  })
}

export function fitDepth(head,input,spec){
  const state=head.check(input)
  if(!head.calibrated||!state.lock)throw Error('联合深度需要标定相机并锁定正面。')
  const base=head.deform(state).positions
  const views=observations(head,state,spec,base)
  const count=state.sculpt.length
  const fields=controls(state,spec.brushes)
  head.check(state)
  const before=errors(views)
  solve(head,state,views,base,fields)
  const total=rows=>rows.reduce((sum,r)=>sum+(r.holdout?0:r.score),0)
  const front=projection(head.lens(state,0))
  for(const gain of [1,.75,.5,.25,.125]){
    const next=structuredClone(state)
    for(const {write,start,delta} of fields)if(Math.abs(gain*delta)>=.005)
      write(next,start+gain*delta)
    next.sculpt=next.sculpt.filter((p,i)=>i<count||p.dz!==0)
    let positions
    try{positions=head.deform(next).positions}catch{continue}
    let maxFrontPx=0,maxMm=0
    for(let i=0;i<base.length;i+=3){
      const d=pixel(front,positions,i/3).sub(pixel(front,base,i/3))
      maxFrontPx=Math.max(maxFrontPx,Math.hypot(d.x,d.y))
      maxMm=Math.max(maxMm,1000*Math.hypot(positions[i]-base[i],positions[i+1]-base[i+1],positions[i+2]-base[i+2]))
    }
    if(!(maxFrontPx<.1&&maxMm<4))continue
    const after=errors(views,head,next)
    if(!(total(after)<total(before)-1e-6))continue
    const metrics={maxFrontPx,maxMm,views:before.map(({score,rms,...row},i)=>({
      ...row,beforePx:rms,afterPx:after[i].rms,beforeLoss:score,afterLoss:after[i].score
    }))}
    return {state:next,metrics}
  }
  throw Error('没有找到保护正面且降低多视角误差的调整，原参数已保留。')
}
