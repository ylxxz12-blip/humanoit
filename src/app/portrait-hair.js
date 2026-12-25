import {hairMotion} from './portrait-hair-motion.js'
import * as T from 'three'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'

export const styles={long:'长发',short:'短发',pony:'马尾',curl:'卷发',bun:'盘发'}
export const defaults={style:'bun',color:'#54382a',volume:100,line:0,wisps:100}
const {PI,sin,cos,max,min}=Math
const V=T.Vector3
const ramp=x=>min(1,max(0,x))
const smooth=x=>ramp(x)**2*(3-2*ramp(x))
function random(seed){
  return ()=>{seed=(1664525*seed+1013904223)>>>0;return seed/4294967296}
}

// A neutral fibre map shared by the cap, the fall and the smaller locks.
// The tint is a material parameter, so export and the live preview agree.
function fibreMap(){
  const canvas=document.createElement('canvas')
  canvas.width=1024;canvas.height=256
  const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(1024,256),rand=random(97)
  const stripe=Array.from({length:1024},()=>rand()-.5)
  for(let y=0;y<256;y++)for(let x=0;x<1024;x++){
    const i=4*(1024*y+x),u=x+1.6*sin(y*.044+x*.06)+.8*sin(.078*y+.016*x)
    const g=205+stripe[Math.floor(u)&1023]*74+17*sin(u*.34)+13*sin(u*.096)+6*cos(u*1.3)
    pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=g
    pixels.data[i+3]=255
  }
  ctx.putImageData(pixels,0,0)
  const tex=new T.CanvasTexture(canvas)
  tex.colorSpace=T.SRGBColorSpace
  tex.wrapS=tex.wrapT=T.RepeatWrapping
  return tex
}

// Dense core, broken outer veil and fine loose strands share one RGBA atlas.
// U spans a card, V runs from a pinned root to tips of different lengths.
function cardAtlas(){
  const canvas=document.createElement('canvas'),rand=random(715)
  canvas.width=768;canvas.height=512
  const ctx=canvas.getContext('2d'),img=ctx.createImageData(768,512)
  for(let layer=0;layer<3;layer++){
    const fibres=Array.from({length:256},(_,j)=>({
      shade:155+rand()*100,opacity:rand(),end:.76+.24*rand()-.12*Math.abs(j/128-1)
    }))
    for(let y=0;y<512;y++)for(let x=0;x<256;x++){
      const t=1-y/511
      const u=x+4*sin(8*t+x*.033)+2*sin(13*t+x*.095)
      const f=fibres[min(255,max(0,Math.floor(u)))]
      const fade=smooth(min(x,255-x)/32)*smooth((f.end-t)*27)
      const i=(768*y+256*layer+x)*4
      const c=f.shade+15*sin(u*.31)+10*sin(u*.12+t*4)
      img.data[i]=img.data[i+1]=img.data[i+2]=c
      img.data[i+3]=255*fade*(f.opacity>[.06,.43,.82][layer]?1:0)
    }
  }
  ctx.putImageData(img,0,0)
  const tex=new T.CanvasTexture(canvas)
  tex.colorSpace=T.SRGBColorSpace
  return tex
}

// Follow the fitted swept_hair grid instead of assuming a spherical scalp.
function surfaceCards(mesh,material,cols,rows){
  const g=mesh.geometry,src=g.attributes.position
  if(src.count!==cols*rows)return
  const pos=[],uv=[],colors=[],indices=[],rand=random(920)
  const knot=cols===481
  for(let j=0;j<cols-1;j+=knot?6:4){
    const lane=rand()<.35?2:1,span=knot?12:9
    const height=(knot?.001:.0017)*(1+rand()*1.8),phase=rand()*6
    const light=.74+.62*rand()
    for(let i=0;i<rows;i++)for(let k=0;k<3;k++){
      const t=i/(rows-1),c=(j+span*k/2+2*sin(phase+7*t))%(cols-1)
      const a=i*cols+Math.floor(c+cols-1)%(cols-1)
      const p=new V().fromBufferAttribute(src,a).lerp(new V().fromBufferAttribute(src,a+1),c-Math.floor(c))
      const n=new V().fromBufferAttribute(g.attributes.normal,a)
      if(n.dot(p.clone().sub(new V(0,knot?.008:.025,knot?-.097:0)))<0)n.negate()
      p.addScaledVector(n,height*sin(PI*t)*(k===1?1:.64))
      const b=pos.length/3
      pos.push(...p.toArray());colors.push(light,light,light);uv.push((lane+.01+.49*k)/3,t)
      if(i&&k)indices.push(b-4,b-3,b,b-4,b,b-1)
    }
  }
  const cards=cardMesh(pos,uv,colors,indices,material)
  cards.name=knot?'KnotCards':'SweepCards'
  return cards
}

function cardMesh(pos,uv,colors,indices,material){
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return new T.Mesh(g,material)
}

// Parallel transport keeps the cards from flipping on tight curls.
function locks(style,material){
  const rand=random(137),pos=[],uv=[],indices=[],colors=[]
  const curl=style==='curl',short=style==='short',pony=style==='pony'
  function lock(path,axis,width,depth,end,steps=40){
    const curve=new T.CatmullRomCurve3(path.map(p=>new V(...p)))
    // Equal arc lengths keep the crown from becoming a few large facets
    // when most guide points describe the lower waves.
    const nodes=pony?curve.getPoints(steps):curve.getSpacedPoints(steps)
    if(!pony){
      for(let pass=0;pass<3;pass++){
        const old=nodes.slice()
        for(let i=1;i<steps;i++){
          if(old[i].y>48)nodes[i]=old[i].clone().multiplyScalar(.5)
            .addScaledVector(old[i-1],.25).addScaledVector(old[i+1],.25)
        }
      }
    }
    let across=new V(...axis)
    const off=rand(),light=.75+rand()*.38
    const frames=[]
    for(let i=0;i<=steps;i++){
      const t=i/steps,tangent=nodes[min(i+1,steps)].clone().sub(nodes[max(i-1,0)]).normalize()
      across.addScaledVector(tangent,-across.dot(tangent)).normalize()
      const normal=new V().crossVectors(tangent,across)
      const k=(.44+.56*smooth((1-t)/end))*(pony?.56+.44*smooth(t/.12):.08+.92*smooth(t/.085))
      frames.push([across.clone(),normal,k])
    }
    const noise=random(1+Math.floor(65535*off))
    for(let strip=0;strip<(width>5?8:4);strip++){
      const lane=strip<3?0:strip<6?1:2
      const phase=strip*2.4+off*PI,shade=light*(.86+noise()*.37)
      const offset=lane===0?.25:lane===1?.78:1.12
      const length=steps-Math.floor(noise()*.07*steps)
      const bend=noise()*.36
      for(let i=0;i<=length;i++){
        const t=i/length,[w,n,k]=frames[i],a=phase+bend*sin(6*t+phase)
        for(let j=0;j<=2;j++){
          const side=(j-1)*(lane===0?1.23:.85)
          const lift=offset+(j===1?.20:0)+.12*sin(8*t+phase)
          const q=nodes[i].clone().addScaledVector(w,width*k*(cos(a)*side-sin(a)*lift))
            .addScaledVector(n,depth*k*(sin(a)*side+cos(a)*lift))
          const b=pos.length/3
          pos.push(q.x*.001,q.y*.001,q.z*.001)
          uv.push((lane+.01+.49*j)/3,t)
          const l=shade*(.74+.26*smooth(t/.18))
          colors.push(l,l,l)
          if(i&&j)indices.push(b-4,b-3,b,b-4,b,b-1)
        }
      }
    }
  }
  if(pony){
    for(let i=0;i<33;i++){
      const a=i*2.4,k=Math.sqrt(i/33),x=k*cos(a),z=k*sin(a),len=178+50*rand()-25*k
      const tail=Array.from({length:10},(_,j)=>{
        const t=j/9,r=11+20*sin(t*PI)+10*t
        return [x*r+8*sin(5*t)+5*t,31+z*11+37*sin(t*PI)*Math.exp(-t*5)-len*t**1.62,
          -75-65*(1-Math.exp(-5*t))+z*r+14*sin(6*t)*t]
      })
      lock(tail,[1,0,0],8+rand()*5,6+rand()*3,.35)
    }
    // Two loose, face-framing tendrils on the swept-back base.
    for(const side of [-1,1])for(let j=0;j<3;j++){
      const x=side*(62+2*j)
      lock([[x,62,48],[x,57,69],[x*1.09,31,66],[x*1.11,0,51],[x*1.04,-26,53],[x*.93,-49+j*6,58]],
        [1,0,0],1.6-j*.38,.85,.53,24)
    }
  }else if(style!=='bun'){
    // A part across the crown fans out into two curtains and a nape layer.
    for(const side of [-1,1]){
      const count=curl?31:24
      for(let i=0;i<count;i++){
        const u=i/(count-1),a=.88+u*2.22,phase=rand()*PI*2
        const sinA=sin(a),cosA=cos(a)
        const split=(short?-19:curl?8:-9)+3*sin(i*1.6)
        const x=sinA*(96+rand()*6),z=cosA*100+6
        const rootZ=84-159*u
        const rootY=132-44*(rootZ/84)**2
        const topLift=(curl?8:2)+rand()*4
        const first=sinA*(89+rand()*5)
        const path=[
          [split,rootY-8,rootZ-3],
          [split+side*24,rootY+topLift+4,rootZ+cosA*8],
          [side*first*.65,108+topLift-17*cosA**2,z*.97],
          [side*first*.94,82+topLift*.55,z],
          [side*x,48,z]
        ]
        const length=short?111+28*cosA+rand()*12:curl?178+39*rand()+20*u:203+39*rand()+19*sin(PI*u)
        for(let j=1;j<=20;j++){
          const t=j/20
          const amp=smooth(t*6)
          const ang=phase+t*(10+5*randFixed(i))
          const radius=curl?(8+6*sin(PI*t))*amp:0
          const wave=short?-14*t*t:curl?9*sin(t*PI)+5*t:5*sin(7*t+u*2)*amp+3*t*t
          const dx=x+sinA*wave+radius*cos(ang)+2*sin(t*7+phase)*amp
          const dz=z+cosA*wave+radius*sin(ang)+(short?6:curl?3:22)*t*t*max(0,cosA)
          path.push([side*dx,48-t*length,dz])
        }
        lock(path,[0,0,1],curl?10+4*rand():14+4*rand(),curl?7:8,short?.13:.24,curl?72:48)
      }
      // Smaller outer locks form irregular feathered tips.
      for(let i=0;i<21;i++){
        const a=.89+rand()*2.18,phase=rand()*6,rad=103+rand()*4
        const end=short?104+29*cos(a)+rand()*13:curl?169+rand()*43:211+rand()*32
        const paths=[]
        for(let j=0;j<=25;j++){
          const t=j/25,k=smooth(t*4)
          const r=rad-20*(1-k)+(short?-12*t*t:8*t)+4*sin(t*6+phase)
          const c=curl?13*k:0
          paths.push([side*(sin(a)*r+c*cos(phase+t*16)),91-(end+40)*t,
            cos(a)*r+5+c*sin(phase+t*16)])
        }
        lock(paths,[cos(a),0,-side*sin(a)],2+rand()*3,2,.32,48)
      }
    }
    if(!short){
      for(const side of [-1,1])for(let i=0;i<7;i++){
        const j=i/7,offset=side*(67+9*j)
        lock([[-6,95,83],[side*28,101,90],[side*53,81,84],[offset,44,75],
          [offset*1.08,7,61],[offset*.98,-23,68],[offset*1.16,-60,60],
          [offset*1.22,-91-38*j,49]], [0,1,0],2+4*j,2+j,.48,42)
      }
    }
    if(short){
      for(let i=0;i<15;i++){
        const t=i/14
        lock([[-28,91,63],[-26,111,83],[-5,106,99],[27,80-22*t,107],
          [55,64-26*t,90],[71,49-28*t,64],[75,20-17*t,44]],
          [0,1,0],6.5,3.4,.32,32)
      }
    }
  }
  const mesh=cardMesh(pos,uv,colors,indices,material)
  mesh.name='Style_'+style
  return mesh
}
function randFixed(i){return .5+.5*sin(i*61.77)}

export function hairLibrary(head,base,render){
  const tex=fibreMap(),parts=[],root=new T.Group()
  const motion=hairMotion(root,head,render)
  root.name='HairLibrary'
  root.add(base)
  const atlas=cardAtlas()
  const sheen={anisotropy:.84,anisotropyRotation:PI/2,roughness:.49,specularIntensity:.56}
  const lockMat=new T.MeshPhysicalMaterial({...sheen,map:atlas,side:T.DoubleSide,vertexColors:true,
    alphaTest:.32,alphaToCoverage:true})
  lockMat.name='Locks'
  let extra,original,settings
  base.traverse(o=>{
    if(!o.isMesh)return
    const m=o.material,name=m.name
    m.map?.dispose()
    if(/Sweep|Temple|Knot/.test(name)){
      o.material=new T.MeshPhysicalMaterial({...sheen,map:tex,name,side:T.DoubleSide})
      m.dispose()
      const cards=name==='Hair.Sweep'?surfaceCards(o,lockMat,641,65):
        name==='Hair.Knot'?surfaceCards(o,lockMat,481,69):null
      if(cards){
        root.add(cards)
        parts.push({o:cards,name:cards.name,source:cards.geometry.attributes.position.array.slice()})
      }
    }else m.map=null
    o.material.needsUpdate=true
    parts.push({o,name,source:o.geometry.attributes.position.array.slice()})
  })
  function change(next){
    const s={...defaults,...next}
    if(!Object.hasOwn(styles,s.style))throw Error('未知发型')
    motion.stop()
    const previous=settings
    if(!previous||s.style!==previous.style){
      if(extra){extra.geometry.dispose();root.remove(extra);extra=null}
      if(s.style!=='bun'){
        extra=locks(s.style,lockMat)
        original=extra.geometry.attributes.position.array.slice()
        root.add(extra)
      }
    }
    const tint=new T.Color(s.color)
    lockMat.color.copy(tint)
    for(const {o,name} of parts){
      o.material.color.copy(tint).multiplyScalar(o.material.map?1:.72)
      if(name==='Hair.Knot'||name==='KnotCards')o.visible=s.style==='bun'
    }
    if(!previous||['volume','line','style','wisps'].some(k=>s[k]!==previous[k])){
      const inputs=extra?[...parts,{o:extra,name:'Locks',source:original}]:parts
      for(const {o,name,source} of inputs){
        const g=o.geometry,p=g.attributes.position
        if(/Wisps|Hairline/.test(name)){
          const total=name.endsWith('Wisps')?610:760
          const count=Math.round(total*s.wisps/100)
          o.visible=count>0
          g.setDrawRange(0,count*(g.index.count/total))
        }
        for(let i=0;i<source.length;i+=3){
          const x=source[i],y=source[i+1],z=source[i+2]
          const front=smooth((z-.015)/.064)*smooth((y-.02)/.055)
          const angle=.001*s.line*front/.095
          const lift=(s.volume/100-1)*(name==='Locks'?.17:.105)
          const ring=smooth((y+.02)/.11)
          const side=name==='Locks'?1:.12+.88*ring
          p.array[i]=x*(1+lift*side)
          p.array[i+1]=.02+((y-.02)*cos(angle)+z*sin(angle))*(1+lift*ring)
          p.array[i+2]=(z*cos(angle)-(y-.02)*sin(angle))*(1+lift*side)
          // The scan ends at the upper chest. Ease the fall over the widening
          // shoulders with a rounded clearance envelope centred behind the neck.
          if(name==='Locks'&&y<-.055){
            const reach=smooth((-y-.055)/.103)
            const x1=p.array[i],z1=p.array[i+2]+.042
            const radius=Math.hypot(x1/.14,z1/.112)
            const threshold=.51+.56*reach
            const margin=threshold-radius
            const factor=1+(margin+Math.hypot(margin,.08))*.5/Math.max(.2,radius)
            p.array[i]=x1*factor
            p.array[i+2]=z1*factor-.042
          }
        }
        p.needsUpdate=true
        g.computeBoundingSphere()
      }
    }
    settings=s
    render()
  }
  async function save(withHead){
    motion.stop()
    const scene=new T.Scene()
    if(withHead)scene.add(head.clone())
    const copy=root.clone()
    copy.visible=true
    copy.traverse(o=>{
      if(!o.isMesh)return
      o.userData={}
      const g=o.geometry,limit=g.drawRange.count
      if(limit<g.index.count){
        o.geometry=g.clone()
        o.geometry.setIndex(new T.BufferAttribute(g.index.array.slice(0,limit),1))
      }
    })
    scene.add(copy)
    scene.userData={hair:{...settings}}
    return new GLTFExporter().parseAsync(scene,{binary:true,onlyVisible:true})
  }
  change(defaults)
  return {root,change,save,motion,dispose(){motion.stop();extra?.geometry.dispose();lockMat.dispose();atlas.dispose();tex.dispose()}}
}

export function controlsForHair(container,library,angle,status){
  const panel=document.createElement('section')
  panel.className='groom-panel'
  panel.innerHTML=`<style>
.groom-panel{color:inherit;display:grid;gap:12px;padding:12px 0;font:14px system-ui;min-width:0}
.groom-panel button{min-width:0;cursor:pointer;border:1px solid #88959a66;border-radius:7px;padding:8px 10px;background:#81919e14;color:inherit;font:inherit}
.groom-panel button[aria-pressed=true],.groom-panel .groom-solid{color:#112624;background:#9ae4cf;border-color:transparent}
.groom-panel button:disabled{opacity:.55;cursor:wait}
.groom-panel .groom-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.groom-panel .groom-row button{flex:auto}
.groom-panel .groom-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
.groom-panel label{display:flex;align-items:center;gap:8px;white-space:nowrap}
.groom-panel input[type=range]{width:100%;min-width:30px;accent-color:#6cccb2}
.groom-panel input[type=color]{width:40px;height:28px;border:0;background:transparent;cursor:pointer;padding:0}
.groom-panel output{font:13px monospace;font-variant-numeric:tabular-nums;min-width:53px;text-align:right}
.groom-panel button.swatch{width:22px;height:22px;border-radius:50%;padding:0;flex:none}
</style>
<div class="groom-row" data-looks>${Object.entries(styles).map(([id,label])=>`<button type="button" data-style="${id}">${label}</button>`).join('')}</div>
<div class="groom-fields">
<div class="groom-row"><label>发色<input type="color" name="color"></label>${['#281e1c','#54382a','#a45833','#d9a963','#aea3ac'].map((c,i)=>`<button type="button" class="swatch" aria-label="${['墨黑','深栗','铜棕','蜂蜜金','银灰'][i]}" data-tint="${c}" style="background:${c}"></button>`).join('')}</div>
<label>蓬松度<input type="range" name="volume" min="65" max="145"><output></output></label>
<label>发际线<input type="range" name="line" min="-9" max="9"><output></output></label>
<label>碎发密度<input type="range" name="wisps" min="0" max="100"><output></output></label>
</div>
<div class="groom-row"><button type="button" data-angle="0">正脸</button><button type="button" data-angle="45">斜侧</button><button type="button" data-angle="90">侧脸</button><button type="button" data-angle="180">后脑</button><button type="button" data-reset>重置参数</button></div>
<div class="groom-row"><button type="button" data-brush aria-pressed="false">拨动头发</button><button type="button" data-wind aria-pressed="false">微风</button><button type="button" data-still>静止</button></div>
<small>开启拨动后拖拽发丝，松手回弹。改造型或导出时恢复静止。</small>
<div class="groom-row"><button type="button" data-file="hair">仅下载发型</button><button type="button" data-file="head" class="groom-solid">下载带发头模</button></div>`
  container.append(panel)
  const settings={...defaults}
  const all=sel=>panel.querySelectorAll(sel)
  function sync(){
    for(const item of all('[data-style]'))item.setAttribute('aria-pressed',String(settings.style===item.dataset.style))
    for(const input of all('input')){
      const v=settings[input.name]
      input.value=v
      if(input.type==='range')input.nextElementSibling.textContent=input.name==='line'?(v>0?'+':'')+v+' mm':v+'%'
    }
  }
  let frame=0
  function update(){
    sync()
    cancelAnimationFrame(frame)
    frame=requestAnimationFrame(()=>library.change(settings))
  }
  panel.oninput=e=>{
    const input=e.target
    settings[input.name]=input.type==='color'?input.value:+input.value
    update()
  }
  panel.onclick=async e=>{
    const button=e.target.closest('button')
    if(!button)return
    const data=button.dataset
    if(data.still!==undefined)return library.motion.stop()
    if(data.brush!==undefined||data.wind!==undefined)return
    if(data.angle!==undefined)return angle(+data.angle)
    if(data.file){
      const controls=all('button,input')
      controls.forEach(b=>b.disabled=true)
      const message=status.textContent
      status.textContent='正在导出当前造型…'
      try{
        library.change(settings)
        const blob=new Blob([await library.save(data.file==='head')],{type:'model/gltf-binary'})
        const a=document.createElement('a')
        a.href=URL.createObjectURL(blob)
        a.download=settings.style+'-'+data.file+'.glb'
        a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),30000)
        status.textContent=message
      }catch(error){status.textContent='导出失败 '+error.message}
      finally{controls.forEach(b=>b.disabled=false)}
      return
    }
    if(data.style)settings.style=data.style
    if(data.tint)settings.color=data.tint
    if(data.reset!==undefined)Object.assign(settings,{...defaults,style:settings.style})
    update()
  }
  sync()
  return ()=>{cancelAnimationFrame(frame);panel.remove()}
}
