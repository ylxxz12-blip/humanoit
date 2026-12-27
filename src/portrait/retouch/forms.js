import {lidProfile} from './lids.js'
import {forms} from './parameters.js'

const clamp=t=>Math.max(0,Math.min(1,t))
const ease=t=>clamp(t)**2*(3-2*clamp(t))
const gauss=t=>Math.exp(-t*t*.5)
const falloff=t=>t<1?(1-t*t)**2:0
export function buildForms(base,frame,front,landmarks){
  const {origin,scale,cos,sin}=frame
  function local(points,j){
    const a=(points[j]-origin[0])*scale,b=(points[j+1]-origin[1])*scale
    return [a*cos+b*sin,b*cos-a*sin,(points[j+2]-origin[2])*scale+81]
  }
  const profile=lidProfile(landmarks,local)
  const xyz=Array.from({length:base.length/3},(_,i)=>local(base,i*3))
  function closest([x,y,z]){
    let best=22**2,index
    xyz.forEach(([a,b,c],i)=>{
      const ds=(a-x)**2+(b-y)**2+(c-z)**2
      if(ds<best){index=i;best=ds}
    })
    return index
  }
  const pins=[]
  for(const region of forms){
    for(let side=0;side<=(region.pair?1:0);side++){
      const [x,y,z]=region.at
      const at=profile?.center(region.id,side)
      const lidIndex=at&&closest(at)
      const index=closest([side?-x:x,y,z])??lidIndex
      if(index!=null)pins.push({index,side,region,lidIndex})
    }
  }
  function label(i){
    const pos=xyz[i]
    if(!pos)return ''
    const [x,y,z]=pos
    const side=x>5?'左':x< -5?'右':''
    if(z<0)return '后侧'
    if(y< -120)return '颈部'
    if(y>25)return side+'额头'
    if(Math.abs(x)>70)return side+'耳侧'
    if(y> -18&&Math.abs(x)>14)return side+'眉眼'
    if(Math.abs(x)<19&&y> -54)return side+'鼻部'
    if(Math.abs(x)<29&&y> -86)return side+'口周'
    if(y< -84)return side+'下颌'
    return side+'脸颊'
  }
  function apply(state,out,source=base,kind='face'){
    const f=state.form,face=kind==='face',eyelid=kind==='lash'
    const shaped=Object.values(f).flat().some(Boolean)
    if(!shaped&&!state.sculpt.length)return
    const points=state.sculpt.map(p=>({...p,at:xyz[p.vertex],r:p.radius*scale*.001}))
    for(let j=0;j<source.length;j+=3){
      const [x,y,z]=face?xyz[j/3]:local(source,j)
      const a=Math.abs(x),sign=x<0?-1:1
      const l=ease((x+5)/10)
      const val=id=>f[id][0]*l+f[id][1]*(1-l)
      let dx=0,dy=0,dz=0
      if(shaped){
        const side=sign*ease(a/12)
        const chin=gauss((y+106)/16)*gauss((z-98)/23)
        if(face){
          dx+=side*(val('faceWidth')*gauss((a-59)/21)*gauss((y+40)/44)*gauss((z-69)/45)
            +val('chinWidth')*chin*gauss((a-20)/14)
            +val('noseWidth')*gauss((a-15)/6)*gauss((y+45)/7)*gauss((z-108)/13))
          dy-=f.chinLength*chin*gauss(x/23)
        }
        if((eyelid||face)&&y> -37&&y<39){
          const t=a-32,mid=y+.5
          const socket=ease((a-3)/14)*ease((33-Math.abs(t))/14)*ease((32-Math.abs(mid))/18)*ease((z-57)/22)
          const arch=gauss(t/7.5)
          dx+=side*socket*(val('eyeSpacing')+t*.01*val('eyeSize'))
          dy+=socket*mid*.01*val('eyeSize')
          dx+=side*socket*(val('innerX')*gauss((a-18)/5)+val('outerX')*gauss((a-46)/6))*gauss(mid/7)
          const lids=state.bindLids?profile.shift(x,y,z,val('upperLid'),val('lowerLid')):
            socket*arch*(val('upperLid')*gauss((y-5)/4)+val('lowerLid')*gauss((y+6)/4))
          dy+=lids+socket*gauss(mid/6)*(val('innerY')*gauss((a-18)/5)+val('outerY')*gauss((a-46)/6))
        }
        if(!eyelid&&y< -43){
          const gate=gauss((z-105)/15)*ease((-y-43)/13)
          dy+=gate*(gauss(x/15)*(f.upperLip*gauss((y+63)/4)-f.lowerLip*gauss((y+76)/5))
            +val('cupid')*gauss((a-7)/4)*gauss((y+62)/4)
            +val('smile')*gauss((a-25)/8)*gauss((y+69)/8))
        }
      }
      for(const {at:[cx,cy,cz],pair,r,dx:u,dy:v,dz:w} of points){
        const reflect=pair&&x*cx<0
        const weight=falloff(Math.sqrt((x-(reflect?-cx:cx))**2+(y-cy)**2+(z-cz)**2)/r)
        dx+=weight*u*(reflect?-1:1);dy+=weight*v;dz+=weight*w
      }
      if(dx||dy){
        out[j]+=(dx*cos-dy*sin)*.001
        out[j+1]+=(dx*sin+dy*cos)*.001
      }
      if(dz){
        if(state.lock&&front){
          const v=front[0]-out[j],w=front[1]-out[j+1],h=front[2]-out[j+2]
          const step=dz*.001/Math.hypot(v,w,h)
          out[j]+=v*step;out[j+1]+=w*step;out[j+2]+=h*step
        }else out[j+2]+=dz*.001
      }
    }
  }
  return {apply,pins,label,canBindLids:!!profile}
}

// V7 and GNM corneas use a centred, front-facing UV disk. Resample inside
// the disk, keeping its outer rim fixed. The eyeball radius stays unchanged.
export function iris(uv,state,side){
  const f=state.form,scale=1+f.irisSize[side]*.01
  const u=.47*Math.sin(f.gazeX[side]*Math.PI/180)
  const v=-.47*Math.sin(f.gazeY[side]*Math.PI/180)
  if(!u&&!v&&scale===1)return uv
  const out=uv.slice()
  for(let i=0;i<uv.length;i+=2){
    const x=uv[i]-.5,y=uv[i+1]-.5
    const k=ease((.475-Math.hypot(x,y))/.19)
    out[i]+=((x-u)/scale-x)*k
    out[i+1]+=((y-v)/scale-y)*k
  }
  return out
}
