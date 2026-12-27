import {Matrix4,Vector3,PerspectiveCamera,OrthographicCamera} from 'three'
import {optics} from './parameters.js'

const rad=Math.PI/180
const v=xyz=>new Vector3(...xyz)
export function calibratedView(base,offset){
  if(!Object.values(offset).some(Boolean))return base
  const target=v(base.target),arm=v(base.pos).sub(target)
  const axis=arm.clone().normalize()
  const right=v(base.up).cross(axis).normalize(),up=axis.clone().cross(right)
  const yaw=offset.yaw*rad,pitch=offset.pitch*rad
  right.applyAxisAngle(up,yaw)
  arm.applyAxisAngle(up,yaw).applyAxisAngle(right,-pitch)
  up.applyAxisAngle(right,-pitch).applyAxisAngle(arm.clone().normalize(),offset.roll*rad)
  target.addScaledVector(right,offset.pan*.001).addScaledVector(up,offset.lift*.001)
  arm.setLength(Math.max(.12,arm.length()+offset.dolly*.001))
  const magnify=1+offset.zoom*.01
  const projection=base.ortho?{half:.145/magnify}:{fov:2*Math.atan(Math.tan(base.fov*rad*.5)/magnify)/rad}
  return {...base,pos:arm.add(target).toArray(),target:target.toArray(),up:up.toArray(),...projection}
}
export function makeLens(view){
  const h=view.half??.145
  const cam=view.ortho?new OrthographicCamera(-h,h,h,-h,.005,30):
    new PerspectiveCamera(view.fov,view.aspect,.005,30)
  cam.position.fromArray(view.pos)
  cam.up.fromArray(view.up)
  cam.lookAt(...view.target)
  cam.updateMatrixWorld()
  return cam
}
export function projection(view){
  const cam=makeLens(view)
  return new Matrix4().multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse)
}
export function writeCameras(doc,base,state,entry,saved){
  const edited=state.cameras.some(offset=>Object.values(offset).some(Boolean))
  if(!edited&&!saved?.cameraRest)return
  const used=new Set()
  const rest=saved?.cameraRest??base.map(view=>{
    const id=doc.cameras?.findIndex((c,j)=>c.name===view.name&&!used.has(j))??-1
    if(id<0)return null
    used.add(id)
    const index=doc.nodes.findIndex(n=>n.camera===id)
    return index<0?null:{index,id,camera:doc.cameras[id],node:doc.nodes[index]}
  })
  // Do not let serialized rest data overwrite arbitrary nodes.
  const views=base.map((b,i)=>calibratedView(b,state.cameras[i]))
  entry.views=base
  entry.cameraRest=structuredClone(rest)
  if(!base[0].ortho)doc.extras.referenceCameras=views
  rest.forEach((r,i)=>{
    if(!r||!doc.cameras?.[r.id]||doc.nodes[r.index]?.camera!==r.id)return
    const camera=doc.cameras[r.id],node=doc.nodes[r.index]
    if(!Object.values(state.cameras[i]).some(Boolean)){
      node.translation=r.node.translation;node.rotation=r.node.rotation
      if(camera.perspective)camera.perspective.yfov=r.camera.perspective.yfov
      return
    }
    const cam=makeLens(views[i])
    node.translation=cam.position.toArray()
    node.rotation=cam.quaternion.toArray()
    if(camera.perspective)camera.perspective.yfov=views[i].fov*rad
  })
}

function solve(a,b){
  const m=b.map((x,i)=>[...a[i],x])
  for(let i=0;i<m.length;i++){
    let p=i
    for(let j=i+1;j<m.length;j++)if(Math.abs(m[j][i])>Math.abs(m[p][i]))p=j
    ;[m[p],m[i]]=[m[i],m[p]]
    const t=m[i][i]
    if(Math.abs(t)<1e-12)throw Error('请选取分散的标记点。')
    m[i]=m[i].map(x=>x/t)
    for(let j=0;j<m.length;j++){
      if(i===j)continue
      const f=m[j][i]
      m[j]=m[j].map((x,k)=>x-f*m[i][k])
    }
  }
  return m.map(row=>row.at(-1))
}

// Damped least squares on 2D–3D pairs. Fix dolly to disambiguate focal length.
export function calibrate(base,initial,points){
  if(!Array.isArray(points)||points.length<4||points.length>40||
    points.some(p=>!Array.isArray(p.xyz)||p.xyz.length!==3||!p.xyz.every(Number.isFinite)||
      ![p.x,p.y].every(n=>Number.isFinite(n)&&n>=0&&n<=1))||
    new Set(points.map(p=>p.xyz.join())).size<4)throw Error('请在照片和模型上标出至少 4 对分散的对应点。')
  const vars=optics.slice(0,6)
  function residual(offset){
    const m=projection(calibratedView(base,offset))
    return points.flatMap(({xyz,x,y})=>{
      const q=v(xyz).applyMatrix4(m)
      return [(q.x+1-2*x)*600,(1-q.y-2*y)*600]
    })
  }
  const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0)
  const rms=r=>Math.sqrt(dot(r,r)/points.length)
  let s={...initial},r=residual(s),lambda=.01
  const before=rms(r)
  for(let i=0;i<28;i++){
    const cols=vars.map(({id})=>residual({...s,[id]:s[id]+.001}).map((x,k)=>(x-r[k])*1000))
    const step=solve(cols.map((c,j)=>cols.map((d,k)=>dot(c,d)+(j===k?lambda:0))),cols.map(c=>-dot(c,r)))
    const next={...s}
    vars.forEach(({id,max},j)=>next[id]=Math.min(max,Math.max(-max,s[id]+step[j])))
    const test=residual(next)
    if(rms(test)<rms(r)){s=next;r=test;lambda*=.5}
    else lambda*=4
    if(Math.hypot(...step)<.0001)break
  }
  for(const {id} of vars)s[id]=Math.round(s[id]*100)/100
  return {offset:s,before,after:rms(residual(s))}
}
