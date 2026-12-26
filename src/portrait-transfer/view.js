import {sample} from './texel.js'

// A common orthographic depth buffer for picking, white-model review and
// measurements. This also runs with no GPU, installation or external assets.
export function frameFor({positions:p,index}) {
  const lo=[Infinity,Infinity,Infinity],hi=lo.map(x=>-x)
  for(const id of index)for(let c=0;c<3;c++){
    lo[c]=Math.min(lo[c],p[3*id+c])
    hi[c]=Math.max(hi[c],p[3*id+c])
  }
  const span=hi[2]-lo[2]
  if(!(span>.065&&span<.5))throw Error('头部深度异常。请使用米制、Y 向上的 GNM 头模。')
  const width=span*1.16
  return {center:[(hi[0]+lo[0])/2,hi[1]-width*.46,(hi[2]+lo[2])/2],width}
}

function normals(p,indices){
  const n=new Float32Array(p.length)
  for(let i=0;i<indices.length;i+=3){
    const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2]
    const u=p[b]-p[a],v=p[b+1]-p[a+1],w=p[b+2]-p[a+2]
    const x=p[c]-p[a],y=p[c+1]-p[a+1],z=p[c+2]-p[a+2]
    for(const k of [a,b,c]){
      n[k]+=v*z-w*y
      n[k+1]+=w*x-u*z
      n[k+2]+=u*y-v*x
    }
  }
  for(let i=0;i<n.length;i+=3){
    const l=Math.hypot(n[i],n[i+1],n[i+2])||1
    n[i]/=l;n[i+1]/=l;n[i+2]/=l
  }
  return n
}

export function raster(mesh,frame,angle,size=640,texture=null){
  const {positions:p,index}=mesh,{width,center:[cx,cy,cz]}=frame
  const scale=size/width,mid=(size-1)/2
  const cos=Math.cos(angle*Math.PI/180),sin=-Math.sin(angle*Math.PI/180)
  const screen=([x,y,z])=>[mid+scale*((x-cx)*cos-(z-cz)*sin),mid-scale*(y-cy)]
  const d=new Float32Array(size*size).fill(-Infinity)
  const rgba=new Uint8ClampedArray(4*d.length)
  const n=normals(p,index)
  const xyz=new Float64Array(p.length)
  for(let j=0;j<p.length;j+=3){
    const x=p[j]-cx,z=p[j+2]-cz
    xyz[j]=mid+scale*(cos*x-sin*z)
    xyz[j+1]=mid-scale*(p[j+1]-cy)
    xyz[j+2]=sin*x+cos*z
  }
  for(let i=0;i<index.length;i+=3){
    const a=3*index[i],b=3*index[i+1],c=3*index[i+2]
    const layer=texture&&Number.isFinite(texture.uv[2*i])?texture:texture?.decal
    const x0=xyz[a],x1=xyz[b],x2=xyz[c],y0=xyz[a+1],y1=xyz[b+1],y2=xyz[c+1]
    const lx=Math.max(0,Math.ceil(Math.min(x0,x1,x2))),hx=Math.min(size-1,Math.floor(Math.max(x0,x1,x2)))
    const ly=Math.max(0,Math.ceil(Math.min(y0,y1,y2))),hy=Math.min(size-1,Math.floor(Math.max(y0,y1,y2)))
    const det=(x1-x0)*(y2-y0)-(x2-x0)*(y1-y0)
    // The screen Y axis is inverted. Never pick the back of the skull
    // through an open eye socket or count it as a visible landmark.
    if(det>=-1e-12)continue
    for(let y=ly;y<=hy;y++)for(let x=lx;x<=hx;x++){
      const u=((x-x0)*(y2-y0)-(x2-x0)*(y-y0))/det
      const v=((x1-x0)*(y-y0)-(x-x0)*(y1-y0))/det
      const w=1-u-v
      if(u< -1e-7||v< -1e-7||w< -1e-7)continue
      const k=y*size+x
      const depth=w*xyz[a+2]+u*xyz[b+2]+v*xyz[c+2]
      if(depth<=d[k])continue
      d[k]=depth
      const nx=w*n[a]+u*n[b]+v*n[c],ny=w*n[a+1]+u*n[b+1]+v*n[c+1],nz=w*n[a+2]+u*n[b+2]+v*n[c+2]
      const normalScale=1/(Math.hypot(nx,ny,nz)||1)
      const left=(cos*nx-sin*nz)*normalScale,up=ny*normalScale,toward=(sin*nx+cos*nz)*normalScale
      const key=Math.max(0,-.43*left+.61*up+.66*toward)
      const val=83+key*128+20*toward+35*Math.max(0,.89*left+.3*up-.35*toward)
      if(layer&&Number.isFinite(layer.uv[2*i])){
        const {uv,image}=layer,j=2*i
        sample(image,w*uv[j]+u*uv[j+2]+v*uv[j+4],w*uv[j+1]+u*uv[j+3]+v*uv[j+5],rgba,4*k,
          Math.sqrt(val/190),layer===texture?null:val)
      }else{
        rgba[4*k]=val+3;rgba[4*k+1]=val+1;rgba[4*k+2]=val;rgba[4*k+3]=255
      }
    }
  }
  function pick(x,y) {
    x=Math.round(x);y=Math.round(y)
    if(x<0||x>=size||y<0||y>=size)return null
    const u=(x-mid)/scale,t=d[y*size+x]
    if(!Number.isFinite(t))return null
    return [cx+cos*u+sin*t,cy+(mid-y)/scale,cz-sin*u+cos*t]
  }
  return {rgba,d,size,angle,scale,screen,pick}
}

function summary(mm) {
  if(!mm.length)return null
  mm.sort((a,b)=>a-b)
  return {n:mm.length,median:mm[Math.floor(mm.length/2)],p95:mm[Math.ceil(.95*mm.length)-1]}
}

// Report ray depth over common visible pixels of the front face only. Also
// count missing samples; a low error with little overlap is not a good fit.
export function compareViews(reference, fit, landmarks){
  const {size,angle,scale,screen}=reference
  const depth=[],contour=[],heat=new Uint8ClampedArray(reference.rgba.length)
  const eye=landmarks[1], nose=landmarks[4],chin=landmarks[6]
  const height=eye[1]-chin[1]
  const first=Math.max(0,Math.ceil(screen([0,eye[1]+.45*height,0])[1]))
  const last=Math.min(size-1,Math.floor(screen(chin)[1]))
  let visible=0, unmatched=0
  for(let y=first;y<=last;y++){
    let l1=size,r1=-1,l2=size,r2=-1
    for(let x=0;x<size;x++){
      const i=y*size+x
      const a=reference.d[i],b=fit.d[i]
      if(Number.isFinite(a)){l1=Math.min(l1,x);r1=x}
      if(Number.isFinite(b)){l2=Math.min(l2,x);r2=x}
      const p=reference.pick(x,y)
      if(!p||p[2]<nose[2]-height||Math.abs(p[0]-nose[0])>height*.82)continue
      visible++
      if(!Number.isFinite(b)){
        unmatched++
        heat.set([188,119,238,255],i*4)
        continue
      }
      const mm=Math.abs(a-b)*1000
      depth.push(mm)
      const h=Math.min(mm/3,1)
      heat[i*4]=32+221*h;heat[i*4+1]=178-90*h;heat[i*4+2]=173-124*h;heat[i*4+3]=255
    }
    if(r1<0||r2<0)continue
    contour.push(Math.abs(r1-r2)*1000/scale)
    if(!angle)contour.push(Math.abs(l1-l2)*1000/scale)
  }
  const metrics={angle,depthMm:summary(depth),contourMm:summary(contour),unmatched,visible,pixelMm:1000/scale}
  return {heat,metrics}
}
