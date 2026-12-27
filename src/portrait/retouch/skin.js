// Material study on a neutral Front V3 surface. No camera, original colour,
// texture normal, AO, reference photograph or image-space landmark is an input.
import {walk} from './texture.js'

const clamp=x=>Math.min(1,Math.max(0,x))
const fade=x=>{const t=clamp(x);return t*t*(3-2*t)}
const byte=x=>Math.min(255,Math.max(0,Math.round(x)))
const mix=(a,b,t)=>a+(b-a)*t
const bell=(a,b)=>Math.exp(-.5*(a*a+b*b))
const fract=x=>x-Math.floor(x)

function random(seed){
  return ()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
}

// A small periodic lattice, spatially continuous at UV splits.
function pigment(){
  const rand=random(310),grid=Float32Array.from({length:65536},()=>rand()*2-1)
  return (x,y)=>{
    const i=Math.floor(x),j=Math.floor(y),s=fade(x-i),t=fade(y-j)
    const lo=(j&255)<<8,hi=((j+1)&255)<<8,a=i&255,b=(i+1)&255
    return mix(mix(grid[lo+a],grid[lo+b],s),mix(grid[hi+a],grid[hi+b],s),t)
  }
}

// An optional swatch supplies zero-mean microvariation only. Mirrored sampling
// avoids a colour step even when a tile's opposite edges differ.
function grain(tile){
  if(!tile)return ()=>0
  const {width:w,height:h,pixels}=tile
  if(w!==h||w<64||w>4096)throw Error('皮肤样片应为 64 至 4096 像素的正方形 PNG。')
  let mean=0
  for(let i=1;i<pixels.length;i+=3)mean+=pixels[i]
  mean/=w*h
  return (u,v)=>{
    const i=Math.round(Math.abs(fract(u/100)*2-1)*(w-1))
    const j=Math.round(Math.abs(fract(v/100)*2-1)*(h-1))
    return Math.max(-2,Math.min(2,(pixels[3*(j*w+i)+1]-mean)/9))
  }
}

// Sweep a field of tapered strands along the five mesh anchors of each brow.
// The bare diagnostic pass never sees this layer.
function eyebrow(path,seed){
  const w=1280,h=544,scale=20,alpha=new Float32Array(w*h),rand=random(seed)
  const first=Math.abs(path[0][0]),last=Math.abs(path[4][0])
  if(!(last-first>10&&last-first<60))throw Error('检查眉部定位点和头模单位。')
  const origin=first-3,bottom=path[0][1]-11
  const curve=t=>{
    const f=clamp(t)*4,i=Math.min(3,Math.floor(f)),s=f-i
    const a=path[Math.max(0,i-1)][1],b=path[i][1],c=path[i+1][1],d=path[Math.min(4,i+2)][1]
    return b+.5*s*(c-a+s*(2*a-5*b+4*c-d+s*(3*(b-c)+d-a)))
  }
  const center=p=>curve(p)-3.3*bell((p-.4)/.34,0)-.6
  const width=p=>1.08-.98*fade((p-.55)/.46)
  for(let k=0;k<1030;k++){
    const t=rand(),base=(rand()-.5)*6.2,span=(.047+rand()*.15)*(.42+fade(t*3))
    const length=(1+rand()*4.7)*(1-fade(t*1.6))+.28,opacity=.25+rand()*.45
    for(let j=0;j<=150;j++){
      const u=j/150,p=t+span*u
      if(p>1)break
      const taper=width(p)
      const x=(first+p*(last-first)-origin)*scale
      const y=(center(p)+(base+length*(2*u-u*u-.47))*taper-bottom)*scale
      const radius=(1.1+opacity)*(.45+.65*Math.sin(Math.PI*u))
      const strength=opacity*taper**.55*fade(u*10)*fade((1-u)*4)*fade(t*19)*fade((1-p)*9)
      for(let b=Math.floor(y-2);b<=y+2;b++)for(let a=Math.floor(x-2);a<=x+2;a++){
        if(a<0||a>=w||b<0||b>=h)continue
        const r=clamp(1-((a-x)**2+(b-y)**2)/(radius*radius)),id=b*w+a
        alpha[id]+=(1-alpha[id])*r*strength*.46
      }
    }
  }
  return (x,y)=>{
    const a=Math.round((x-origin)*scale),b=Math.round((y-bottom)*scale)
    if(a<0||a>=w||b<0||b>=h)return 0
    const i=b*w+a
    const p=(x-first)/(last-first)
    const fine=.5*alpha[i]+.125*((alpha[i-1]||0)+(alpha[i+1]||0)+(alpha[i-w]||0)+(alpha[i+w]||0))
    const down=.32*bell((y-center(p))/(2.7*width(p)+.32),0)*fade(p*9)*fade((1-p)*7)
    return mix(down,1,fine)
  }
}

// Grow texels into the guard band without blurring unrelated UV islands.
function pad(valid,size,planes){
  const edge=[]
  const test=i=>valid[i]===1
  function neighbors(i,fn){
    if(i%size)fn(i-1)
    if(i%size<size-1)fn(i+1)
    if(i>=size)fn(i-size)
    if(i<valid.length-size)fn(i+size)
  }
  for(let i=0;i<valid.length;i++)if(!valid[i]){
    if(test(i+1)||test(i-1)||test(i-size)||test(i+size))edge.push(i)
  }
  for(let k=1;k<=Math.max(4,size/256);k++){
    const end=edge.length
    for(let n=0;n<end;n++){
      const i=edge[n]
      if(valid[i]&&valid[i]!==255)continue
      let src=-1
      neighbors(i,j=>{if(valid[j]&&valid[j]<=k)src=j})
      if(src<0)continue
      for(const data of planes)data.copyWithin(3*i,3*src,3*src+3)
      valid[i]=k+1
      neighbors(i,j=>{if(!valid[j]){valid[j]=255;edge.push(j)}})
    }
    edge.splice(0,end)
    if(!edge.length)break
  }
}

export function skinAtlas(positions,uv,triangles,plan,tile){
  const {size,tone,masks,anchors,brows}=plan
  const n=positions.length/3,total=size*size
  if(!Number.isInteger(size)||size<32||size>4096||tone?.length!==3||
      !tone.every(v=>Number.isInteger(v)&&v>=0&&v<=255))throw Error('检查分辨率和肤色。')
  if(uv?.length!==2*n||!uv.every(t=>t>=0&&t<=1)||triangles.length!==plan.triangles.length||
      !triangles.every((v,i)=>v===plan.triangles[i]&&v<n))throw Error('需要原始 Front V3 头模拓扑及 UV。')
  const fields=['upper_lip','lower_lip','mouth_sock','eye_sockets','ears'].map(k=>masks[k])
  if(fields.some(f=>f?.length!==n||!f.every(v=>v>=0&&v<=1)))throw Error('请检查 GNM 分区。')
  const mm=Float32Array.from(positions,x=>x*1000)
  const points=anchors.map(row=>[0,1,2].map(k=>
    mm[3*row[0]+k]*row[1]+mm[3*row[2]+k]*row[3]+mm[3*row[4]+k]*row[5]))
  if(points.length!==68||!points.flat().every(Number.isFinite))throw Error('检查网格定位点。')
  const arches=brows?[eyebrow(points.slice(17,22).reverse(),145),eyebrow(points.slice(22,27),75)]:null
  const noise=pigment(),sample=grain(tile)
  const color=new Uint8Array(total*3),bare=brows?new Uint8Array(total*3):color
  const rough=new Uint8Array(total*3),normal=new Uint8Array(total*3)
  const height=new Float32Array(total),valid=new Uint8Array(total)
  for(let i=0;i<3*total;i+=3){
    color.set(tone,i)
    if(brows)bare.set(tone,i)
    rough[i]=255;rough[i+1]=142
    normal[i]=normal[i+1]=128;normal[i+2]=255
  }
  let covered=0
  for(let f=0;f<triangles.length;f+=3){
    const a=triangles[f],b=triangles[f+1],c=triangles[f+2]
    walk(size,size,uv,a,b,c,(i,s,t,u)=>{
      if(valid[i])return
      valid[i]=1;covered++
      const coord=k=>s*mm[3*a+k]+t*mm[3*b+k]+u*mm[3*c+k]
      const weight=k=>s*fields[k][a]+t*fields[k][b]+u*fields[k][c]
      const x=coord(0),y=coord(1),z=coord(2),ax=Math.abs(x),j=i*3
      const eye=points[x<0?37:44],tip=points[30]
      const face=fade((z-tip[2]+90)/38),ear=weight(4)
      const cheek=face*bell((ax-Math.abs(eye[0])-6)/17,(y-eye[1]+30)/14)
      const orbit=face*bell((ax-Math.abs(eye[0]))/16,(y-eye[1]+3)/9)
      const nose=face*bell((x-tip[0])/11,(y-tip[1])/15)
      const upper=weight(0),lip=fade(upper+weight(1))
      const wet=Math.max(weight(2),weight(3))
      // Millimetre coordinates keep pigment and pores continuous over UV seams.
      const p=x+.41*z,q=y-.34*z
      const fine=sample(p,q),pores=noise(p*4,q*4),speck=noise(p*1.4+5,q*1.4)
      const flush=2.9*noise(p*.18,q*.18)+1.7*speck+2.1*fine
      const pigment=3.4*noise(p*.066,q*.066)+1.2*pores+1.7*fine
      const warm=1.35*cheek+.65*nose+.72*ear
      const ridge=Math.sin(3.1*x+speck*.57+y*.15+1.6*noise(.34*x,.13*y))*lip
      const hair=arches&&face&&y>eye[1]+5?arches[Number(x>=0)](ax,y)*face:0
      for(let k=0;k<3;k++){
        const base=tone[k]
        const skin=base+warm*[5,-8,-6][k]+orbit*[-9,-12,-7][k]+ear*[-5,-12,-11][k]+
          pigment+flush*[.55,-.47,-.37][k]
        const vermilion=base*[.93,.53,.57][k]*(1-.07*upper)+pigment+ridge*5+flush
        const value=mix(mix(skin,vermilion,.88*lip),base*[.46,.23,.25][k],wet)
        bare[j+k]=byte(value)
        if(brows)color[j+k]=byte(mix(value,[39,24,19][k],hair*.94))
      }
      height[i]=(.069*pores+.029*fine+.022*speck)*(1-.53*lip-.35*orbit)+ridge*.041
      rough[j+1]=byte(140-20*nose-48*lip-32*wet+6*pores+4*fine+10*hair)
    })
  }
  if(!covered)throw Error('没有可用的 UV 三角形。')
  for(let i=0;i<total;i++)if(valid[i]){
    const dx=i%size&&i%size<size-1&&valid[i-1]&&valid[i+1]?(height[i-1]-height[i+1])*.5:0
    const dy=valid[i-size]&&valid[i+size]?(height[i+size]-height[i-size])*.5:0
    const length=127.5/Math.hypot(dx,dy,1)
    normal[3*i]=byte(127.5+dx*length)
    normal[3*i+1]=byte(127.5+dy*length)
    normal[3*i+2]=byte(127.5+length)
  }
  pad(valid,size,brows?[color,bare,rough,normal]:[color,rough,normal])
  return {color,bare,rough,normal,covered}
}
