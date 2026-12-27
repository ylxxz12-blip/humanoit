import {unzlibSync} from 'fflate'
import {linearPng} from '../../platform/linear-png.js'
import {makeLens,projection} from './calibration.js'

const clamp=(x,lo=0,hi=1)=>Math.max(lo,Math.min(hi,x))
const ramp=x=>clamp(x)**2*(3-2*clamp(x))
const abs=Math.abs

// Shared PNG path avoids browser colour management or JPEG differences between
// headless baking and the interactive editor. Opaque RGB / RGBA, no interlace.
export function readPNG(bytes){
  const fail=()=>{throw Error('请使用非交错 8 位 RGB / RGBA PNG 贴图和融合参考图。')}
  if(!bytes||bytes.length<45)fail()
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  if(data.getUint32(0)!==0x89504e47||data.getUint32(4)!==0x0d0a1a0a||bytes[24]!==8||
    ![2,6].includes(bytes[25])||bytes[28]!==0)fail()
  const width=data.getUint32(16),height=data.getUint32(20),channels=bytes[25]===6?4:3
  if(!width||!height||width>8192||height>8192||width*height>24e6)fail()
  const stride=width*channels,raw=new Uint8Array(bytes.length)
  let n=0
  for(let i=8;i+12<=bytes.length;){
    const size=data.getUint32(i)
    if(i+12+size>bytes.length)fail()
    if(data.getUint32(i+4)===0x49444154){
      raw.set(bytes.subarray(i+8,i+8+size),n);n+=size
    }
    i+=size+12
  }
  const expected=height*(stride+1),rows=unzlibSync(raw.subarray(0,n),{out:new Uint8Array(expected)})
  if(rows.length!==expected)fail()
  const pixels=new Uint8Array(width*height*3)
  for(let y=0,k=0;y<height;y++){
    const i=y*(stride+1),filter=rows[i]
    if(filter>4)fail()
    for(let j=0;j<stride;j++){
      const p=i+j+1,a=j>=channels?rows[p-channels]:0,b=y?rows[p-stride-1]:0,c=y&&j>=channels?rows[p-stride-1-channels]:0
      if(filter===1)rows[p]+=a
      if(filter===2)rows[p]+=b
      if(filter===3)rows[p]+=(a+b)>>1
      if(filter===4){
        const pa=abs(b-c),pb=abs(a-c),pc=abs(a+b-2*c)
        rows[p]+=pa<=pb&&pa<=pc?a:pb<=pc?b:c
      }
      if(channels===3||j%4!==3)pixels[k++]=rows[p]
      else if(rows[p]!==255)throw Error('仅支持不透明的皮肤底色图和融合参考图。')
    }
  }
  return {pixels,width,height}
}
function pixel(image,x,y){
  return (clamp(Math.floor(y*image.height),0,image.height-1)*image.width+clamp(Math.floor(x*image.width),0,image.width-1))*3
}
function preview(im,limit){
  const ratio=Math.max(1,im.width/limit,im.height/limit)
  if(ratio===1)return im
  const width=Math.round(im.width/ratio),height=Math.round(im.height/ratio),pixels=new Uint8Array(width*height*3)
  for(let y=0,k=0;y<height;y++)for(let x=0;x<width;x++){
    const t=pixel(im,(x+.5)/width,(y+.5)/height)
    for(let c=0;c<3;c++)pixels[k++]=im.pixels[t+c]
  }
  return {pixels,width,height}
}

// Sample at pixel centres. The same triangle walker is used for visibility
// in each camera and for resampling into the one shared UV atlas.
function walk(width,height,uv,a,b,c,visit){
  const ax=uv[2*a]*width-.5,ay=uv[2*a+1]*height-.5
  const bx=uv[2*b]*width-.5,by=uv[2*b+1]*height-.5
  const cx=uv[2*c]*width-.5,cy=uv[2*c+1]*height-.5
  const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),x1=Math.min(width-1,Math.max(ax,bx,cx))
  const y0=Math.max(0,Math.ceil(Math.min(ay,by,cy))),y1=Math.min(height-1,Math.max(ay,by,cy))
  const d=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy)
  if(abs(d)<1e-10)return
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
    const u=((by-cy)*(x-cx)+(cx-bx)*(y-cy))/d
    const v=((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/d
    if(u>=-1e-7&&v>=-1e-7&&u+v<=1.0000001)visit(width*y+x,u,v,1-u-v)
  }
}
const mix=(a,b,c,u,v,w)=>a*u+b*v+c*w
function source(image,weight,view,positions,triangles){
  const m=projection(view).elements,v=makeLens(view).matrixWorldInverse.elements
  const n=positions.length/3,uv=new Float32Array(n*2),depth=new Float32Array(n)
  const size=640,zbuf=new Float32Array(size*size).fill(Infinity)
  for(let i=0;i<n;i++){
    const x=positions[i*3],y=positions[i*3+1],z=positions[i*3+2]
    const h=m[3]*x+m[7]*y+m[11]*z+m[15]
    uv[i*2]=.5+.5*(m[0]*x+m[4]*y+m[8]*z+m[12])/h
    uv[i*2+1]=.5-.5*(m[1]*x+m[5]*y+m[9]*z+m[13])/h
    depth[i]=-(v[2]*x+v[6]*y+v[10]*z+v[14])
  }
  const facing=new Float32Array(triangles.length/3)
  for(let k=0;k<triangles.length;k+=3){
    const a=triangles[k],b=triangles[k+1],c=triangles[k+2]
    walk(size,size,uv,a,b,c,(p,u,v,w)=>{
      zbuf[p]=Math.min(zbuf[p],mix(depth[a],depth[b],depth[c],u,v,w))
    })
    const i=a*3,j=b*3,l=c*3
    const x=positions[j]-positions[i],y=positions[j+1]-positions[i+1],z=positions[j+2]-positions[i+2]
    const f=positions[l]-positions[i],g=positions[l+1]-positions[i+1],h=positions[l+2]-positions[i+2]
    const nx=y*h-z*g,ny=z*f-x*h,nz=x*g-y*f
    const cos=(nx*v[2]+ny*v[6]+nz*v[10])/(Math.hypot(nx,ny,nz)||1)
    facing[k/3]=ramp((cos-.18)/.62)
  }
  return {image,weight:weight*.01,uv,depth,size,zbuf,facing}
}

function brushes(points,base,uv,im,frame){
  const result=[]
  for(const p of points){
    const t=3*p.vertex
    for(const mirror of p.pair?[false,true]:[false]){
      const x=mirror?2*frame.origin[0]-base[t]:base[t],y=base[t+1],z=base[t+2],r=p.radius*.001
      if(mirror&&abs(x-base[t])<r*.4)continue
      const color=[0,0,0]
      let sum=0
      if(p.heal)for(let i=0;i<base.length;i+=3){
        const d=Math.hypot(base[i]-x,base[i+1]-y,base[i+2]-z)/r
        if(d<.66||d>1.25)continue
        const q=pixel(im,uv[i/3*2],uv[i/3*2+1])
        for(let k=0;k<3;k++)color[k]+=im.pixels[q+k]
        sum++
      }
      if(!sum&&p.heal){
        for(let a=0;a<24;a++){
          const q=pixel(im,uv[p.vertex*2]+Math.sin(a*Math.PI/12)*.008,uv[p.vertex*2+1]+Math.cos(a*Math.PI/12)*.008)
          for(let k=0;k<3;k++)color[k]+=im.pixels[q+k]
          sum++
        }
      }
      result.push({...p,x,y,z,r,color:color.map(v=>v/(sum||1))})
    }
  }
  return result
}

export function compose(im,base,uv,triangles,frame,points,sources){
  const {width,height}=im,pixels=im.pixels.slice(),brush=brushes(points,base,uv,im,frame)
  let changed=0
  for(let k=0;k<triangles.length;k+=3){
    const a=triangles[k],b=triangles[k+1],c=triangles[k+2],i=a*3,j=b*3,l=c*3
    const near=brush.filter(p=>['x','y','z'].every((axis,d)=>
      Math.min(base[i+d],base[j+d],base[l+d])<p[axis]+p.r&&Math.max(base[i+d],base[j+d],base[l+d])>p[axis]-p.r))
    const photos=sources.filter(p=>p.facing[k/3]>0)
    if(!near.length&&!photos.length)continue
    walk(width,height,uv,a,b,c,(q,u,v,w)=>{
      const x=mix(base[i],base[j],base[l],u,v,w),y=mix(base[i+1],base[j+1],base[l+1],u,v,w),z=mix(base[i+2],base[j+2],base[l+2],u,v,w)
      const t=3*q
      let red=im.pixels[t],green=im.pixels[t+1],blue=im.pixels[t+2]
      if(photos.length){
        const X=abs(x-frame.origin[0])*frame.scale,Y=(y-frame.origin[1])*frame.scale,Z=(z-frame.origin[2])*frame.scale+81
        const skin=ramp((70-X)/13)*ramp((Z-38)/28)*ramp((Y+116)/20)*ramp((54-Y)/25)*
          ramp((Math.hypot((X-32)*.5,Y)-8)/5)*ramp((Math.hypot(X*.4,Y+68)-11)/7)
        let r=0,g=0,h=0,sum=0
        if(skin>0)for(const p of photos){
          const s=p.uv
          const px=mix(s[2*a],s[2*b],s[2*c],u,v,w),py=mix(s[2*a+1],s[2*b+1],s[2*c+1],u,v,w)
          if(px<=0||px>=1||py<=0||py>=1)continue
          const depth=mix(p.depth[a],p.depth[b],p.depth[c],u,v,w)
          const visible=p.zbuf[Math.floor(py*p.size)*p.size+Math.floor(px*p.size)]
          if(!Number.isFinite(visible)||abs(depth-visible)>.0035)continue
          const d=pixel(p.image,px,py),rgb=p.image.pixels
          const dr=rgb[d]-red,dg=rgb[d+1]-green,db=rgb[d+2]-blue
          const strength=p.facing[k/3]*p.weight*ramp((105-Math.max(abs(dr),abs(dg),abs(db)))/52)
          r+=strength*dr;g+=strength*dg;h+=strength*db;sum+=strength
        }
        const gain=skin/Math.max(1,sum)
        red+=r*gain;green+=g*gain;blue+=h*gain
      }
      for(const p of near){
        const d=((p.x-x)**2+(p.y-y)**2+(p.z-z)**2)/(p.r*p.r)
        if(d>=1)continue
        const a=(1-d)**2,gray=.299*red+.587*green+.114*blue
        const tone=(n,c)=>n+a*(p.light+p.warm*(1-c)+(n-gray)*p.saturation*.01+(p.color[c]-n)*p.heal*.01)
        red=tone(red,0);green=tone(green,1);blue=tone(blue,2)
      }
      pixels[t]=clamp(Math.round(red),0,255);pixels[t+1]=clamp(Math.round(green),0,255);pixels[t+2]=clamp(Math.round(blue),0,255)
      if(pixels[t]!==im.pixels[t]||pixels[t+1]!==im.pixels[t+1]||pixels[t+2]!==im.pixels[t+2])changed++
    })
  }
  return {width,height,pixels,changed}
}

export function textureTools({input,uv,base,triangles,photos,frame,pose,lens}){
  if(!input||!uv)return null
  const cache=new WeakMap()
  let original,small
  function get(limit=Infinity){
    original??=readPNG(input)
    if(limit===Infinity)return original
    return small??=preview(original,1024)
  }
  function render(state,fast=false){
    const sources=[]
    state.blend.forEach((weight,i)=>{
      if(!weight)return
      const img=photos.get(i)
      if(!img)throw Error('融合需要 0'+(i+1)+' 的参考图。请打开工程 ZIP 或将该权重归零。')
      if(!cache.has(img))cache.set(img,preview(readPNG(img.bytes),1600))
      sources.push(source(cache.get(img),weight,lens(state,i),pose(state,i),triangles))
    })
    return compose(get(fast?1024:Infinity),base,uv,triangles,frame,state.paint,sources)
  }
  function bake(state){
    const {pixels,width,height}=render(state)
    return linearPng(pixels,width,height,3)
  }
  return {render,bake,get}
}
