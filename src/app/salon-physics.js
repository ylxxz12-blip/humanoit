// CPU adaptation of HairLoader.cpp load_data/save_data and HairSim.cu
// ExtForce, StrainLimiting, HeadCollision and cylinder selection.
// Digital Salon 4aacd4913a48d0b32012a672da2b35f27fc8f171, MIT.
// Copyright (c) 2024 Digital Salon. See public/licenses/DigitalSalon.txt.
// Coordinates throughout are portrait.glb metres, Y up. No CUDA requirement.
export function loadData(buffer){
  const v=new DataView(buffer)
  const invalid=()=>{throw Error('发丝文件损坏或格式不受支持，请使用 Digital Salon .data。')}
  if(buffer.byteLength<4||buffer.byteLength>128*1024*1024)invalid()
  const count=v.getInt32(0,true)
  if(count<1||count>250000)invalid()
  const strands=[]
  let off=4
  for(let i=0;i<count;i++){
    if(off+4>v.byteLength)invalid()
    const size=v.getInt32(off,true)
    off+=4
    if(size<2||size>4096||off+size*12>v.byteLength)invalid()
    const line=new Float32Array(buffer,off,3*size)
    for(let k=0;k<line.length;k++)if(!(Math.abs(line[k])<=10))invalid()
    strands.push(line)
    off+=size*12
  }
  if(off!==v.byteLength)invalid()
  return strands
}

export function saveData(strands){
  const buffer=new ArrayBuffer(strands.reduce((n,s)=>n+4+s.byteLength,4))
  const v=new DataView(buffer)
  v.setInt32(0,strands.length,true)
  let off=4
  for(const s of strands){
    v.setInt32(off,s.length/3,true)
    new Float32Array(buffer,off+4,s.length).set(s)
    off+=4+s.byteLength
  }
  return buffer
}

const clamp=x=>Math.max(0,Math.min(1,x))
export const smooth=x=>clamp(x)**2*(3-2*clamp(x))
export const dt=1/60
export function pose(yaw=0,pitch=0){
  const c=Math.cos(yaw),s=Math.sin(yaw),a=Math.cos(pitch),b=Math.sin(pitch)
  // Local pitch first, then yaw around the upper neck.
  return [c,s*b,s*a,0,a,-b,-s,c*b,c*a]
}
export function transform(m,x,y,z,out,i){
  y+=.045
  z+=.023
  out[i]=m[0]*x+m[1]*y+m[2]*z
  out[i+1]=m[4]*y+m[5]*z-.045
  out[i+2]=m[6]*x+m[7]*y+m[8]*z-.023
}

// Permanent comb strokes are in the neutral head frame. The cylinder
// selects the visible depth slab, softened at both ends to avoid ledges.
export function comb(strands,{point,axis,delta,radius}){
  const [a,b,c]=point,[u,v,w]=axis
  let affected=0
  for(const line of strands){
    let changed=false
    for(let i=3;i<line.length;i+=3){
      const x=line[i]-a,y=line[i+1]-b,z=line[i+2]-c
      const d=x*u+y*v+z*w
      const r2=(x*x+y*y+z*z-d*d)/(radius*radius)
      if(r2>=1||Math.abs(d)>.085)continue
      const factor=smooth(1-r2)*smooth((.085-Math.abs(d))/.045)*smooth(i/(line.length*.43))
      for(let j=0;j<3;j++)line[i+j]+=factor*delta[j]
      changed=true
    }
    if(changed)affected++
  }
  return affected
}

// Analytic contact proxies fitted to the GNM bust. Signed penetration
// is projected radially. The skull follows the head, shoulders stay fixed.
function project(p,i,a,b,c,rx,ry,rz){
  const x=p[i]-a,y=p[i+1]-b,z=p[i+2]-c
  const r=x*x/(rx*rx)+y*y/(ry*ry)+z*z/(rz*rz)
  if(r>=1)return 0
  if(r<1e-12){p[i]=a+rx;return rx}
  const k=1/Math.sqrt(r)
  p[i]=a+k*x
  p[i+1]=b+k*y
  p[i+2]=c+k*z
  return (k-1)*Math.sqrt(x*x+y*y+z*z)
}
export function bodyContact(p,i){
  if(p[i+1]>-.035)return 0
  const neck=project(p,i,0,-.097,-.023,.055,.079,.066)
  const shoulders=project(p,i,0,-.182,-.053,.148,.078,.087)
  return neck+shoulders
}

export function simulation(strands,limit=3600,steps=20){
  const count=Math.min(limit,strands.length),stride=3*(steps+1)
  const xyz=new Float32Array(count*stride),rest=xyz.slice(),prev=xyz.slice()
  const lengths=new Float32Array(xyz.length/3),target=xyz.slice(),skull=new Float32Array(3)
  const indices=Array.from({length:count},(_,j)=>Math.floor((j+.5)*strands.length/count))
  function reset(){
    for(let j=0;j<count;j++){
      const line=strands[indices[j]]
      for(let n=0;n<=steps;n++){
        const i=j*stride+n*3,f=n*(line.length/3-1)/steps,k=Math.floor(f)*3,t=f-k/3
        for(let d=0;d<3;d++)rest[i+d]=line[k+d]*(1-t)+(line[Math.min(k+3,line.length-3)+d])*t
        if(n)lengths[i/3]=Math.hypot(rest[i]-rest[i-3],rest[i+1]-rest[i-2],rest[i+2]-rest[i-1])
      }
    }
    xyz.set(rest)
    prev.set(rest)
  }
  reset()
  const mid=new Float32Array(3)
  // Extra contact samples on long segments crossing a curved boundary.
  // Share each correction with both free endpoints and never move the root.
  function refine(base,end){
    for(let i=end-3;i>=base+6;i-=3){
      if(xyz[i+1]>-.035&&xyz[i-2]>-.035)continue
      for(let d=0;d<3;d++)mid[d]=(xyz[i+d]+xyz[i+d-3])*.5
      if(bodyContact(mid,0)<.00005)continue
      for(let d=0;d<3;d++){
        const k=i+d
        const adjust=mid[d]-(xyz[k]+xyz[k-3])*.5
        xyz[k]+=adjust
        xyz[k-3]+=adjust
      }
      bodyContact(xyz,i-3)
      bodyContact(xyz,i)
    }
  }
  function step(m,wind,time,refineContacts=false){
    transform(m,0,.025,.009,skull,0)
    let contacts=0,maxCorrection=0
    const gust=wind*(1+.32*Math.sin(time*4.1)+.13*Math.sin(time*8.9))
    for(let base=0;base<xyz.length;base+=stride){
      const end=base+stride
      for(let i=base;i<end;i+=3){
        transform(m,rest[i],rest[i+1],rest[i+2],target,i)
        const t=(i-base)/(stride-3)
        const free=smooth((t-.08)/.79)*smooth((.102-rest[i+1])/.158)
        // ExtForce divided by mass. GravityPos compensates for the
        // gravitational sag already present in the authored resting groom.
        const k=1500-1360*free
        const gravityPos=target[i+1]+9.81*(1-.13*free)/k
        for(let d=0;d<3;d++){
          const j=i+d,x=xyz[j],v=(x-prev[j])*.813
          prev[j]=x
          const force=d===1?k*(gravityPos-x)-9.81:k*(target[j]-x)+free*gust*(d===0?5.4:1.1)
          xyz[j]=i===base?target[j]:x+v+force*dt*dt
        }
      }
      // StrainLimiting, root to tip, interleaved with unilateral contacts.
      for(let i=base+3;i<end;i+=3){
        const x=xyz[i]-xyz[i-3],y=xyz[i+1]-xyz[i-2],z=xyz[i+2]-xyz[i-1]
        const len=Math.sqrt(x*x+y*y+z*z),l0=lengths[i/3]
        if(len>1e-9&&Math.abs(len-l0)>.025*l0){
          const scale=l0/len
          xyz[i]=xyz[i-3]+x*scale
          xyz[i+1]=xyz[i-2]+y*scale
          xyz[i+2]=xyz[i-1]+z*scale
        }
        if(i>=base+9&&rest[i+1]<.047)project(xyz,i,skull[0],skull[1],skull[2],.076,.102,.089)
        const depth=bodyContact(xyz,i)
        if(depth>1e-7){
          contacts++
          maxCorrection=Math.max(maxCorrection,depth)
          for(let d=0;d<3;d++)prev[i+d]+=.31*(xyz[i+d]-prev[i+d])
        }
      }
      if(refineContacts)refine(base,end)
    }
    return {contacts,maxCorrection}
  }
  return {xyz,rest,target,lengths,indices,steps,stride,count,step,reset}
}

export function demo(mode,t){
  const wave=Math.sin(t*Math.PI*2/4)
  return {
    yaw:mode==='turn'?.65*wave:0,
    pitch:mode==='bow'?.36*(1-Math.cos(t*Math.PI*2/4))/2:0,
    wind:mode==='wind'?smooth(t*3)*smooth((4-t)*2):0
  }
}
