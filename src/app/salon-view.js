import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {OBJExporter} from 'three/addons/exporters/OBJExporter.js'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {loadData,simulation,pose,smooth,transform,dt} from './salon-physics.js'

// World-space skinning leaves the shoulder shelf fixed. Keep eye, brow and
// lash transforms together, including the original local eye rotations.
function rig(head){
  const skin=head.getObjectByName('Skin')
  if(!skin?.isMesh||skin.parent!==head)throw Error('请选择 GNM 精修生成的 portrait.glb。')
  const rigid=new T.Group()
  head.add(rigid)
  for(const obj of [...head.children])if(obj!==skin&&obj!==rigid)rigid.add(obj)
  const g=skin.geometry,p=g.attributes.position,n=g.attributes.normal
  const ref=p.array.slice(),normal=n.array.slice(),weights=new Float32Array(p.count)
  for(let i=0;i<p.count;i++){
    const y=p.getY(i),z=p.getZ(i)
    weights[i]=smooth((y+.124+.042*smooth((z-.025)/.045))/.087)
    if(y<-.12)weights[i]=0
  }
  const pivot=new Float32Array(3),dst=new Float32Array(3)
  return m=>{
    transform(m,0,0,0,pivot,0)
    rigid.matrixAutoUpdate=false
    rigid.matrix.set(...m.slice(0,3),pivot[0],...m.slice(3,6),pivot[1],...m.slice(6),pivot[2],0,0,0,1)
    rigid.matrixWorldNeedsUpdate=true
    for(let i=0;i<p.count;i++){
      const j=i*3,w=weights[i]
      if(!w)continue
      transform(m,ref[j],ref[j+1],ref[j+2],dst,0)
      for(let a=0;a<3;a++){
        const k=a*3
        p.array[j+a]=ref[j+a]*(1-w)+dst[a]*w
        n.array[j+a]=normal[j+a]*(1-w)+w*(m[k]*normal[j]+m[k+1]*normal[j+1]+m[k+2]*normal[j+2])
      }
    }
    p.needsUpdate=n.needsUpdate=true
  }
}

function fibres(sim){
  const geometry=new T.BufferGeometry()
  const {xyz,stride,steps,count}=sim
  const index=new Uint32Array(count*steps*2),colors=new Float32Array(xyz.length)
  let j=0
  for(let s=0;s<count;s++){
    const tint=.48+.76*((s*3727%101)/100)**2
    for(let k=0;k<=steps;k++){
      const i=s*stride+k*3
      if(k){index[j++]=i/3-1;index[j++]=i/3}
      const t=k/steps,y=xyz[i+1],x=xyz[i]
      const shine=Math.exp(-(((y-.087+.33*Math.abs(x))*45)**2))*.045
      const l=tint*(.5+.5*smooth(t*6))*(.74+.26*smooth((Math.abs(x)-.065)/.038))
      colors[i]=l*(.078+shine)
      colors[i+1]=l*(.037+shine*.77)
      colors[i+2]=l*(.023+shine*.63)
    }
  }
  geometry.setIndex(new T.BufferAttribute(index,1))
  geometry.setAttribute('position',new T.BufferAttribute(xyz,3).setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('color',new T.BufferAttribute(colors,3))
  const hair=new T.LineSegments(geometry,new T.LineBasicMaterial({vertexColors:true}))
  hair.frustumCulled=false
  return hair
}

export async function salonView(canvas,model,data,{count=3600,steps=20,record=false}={}){
  const lines=loadData(data)
  const {scene:head}=await new GLTFLoader().parseAsync(model,'')
  const skin=rig(head)
  const body=head.getObjectByName('Skin')
  body.updateWorldMatrix(true,false)
  const obj=new OBJExporter().parse(body).replace(/^usemtl .*\n/gm,'')
  const sim=simulation(lines,count,steps)
  const hair=fibres(sim)
  const scene=new T.Scene()
  const camera=new T.OrthographicCamera(-1,1,1,-1,.01,3)
  camera.position.set(0,-.026,.64)
  const controls=new OrbitControls(camera,canvas)
  controls.target.set(0,-.026,0)
  controls.minZoom=.65
  controls.maxZoom=3
  controls.enablePan=false
  controls.update()
  const renderer=new T.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:record})
  renderer.setClearColor(0x455462)
  const key=new T.DirectionalLight(0xfff6ed,1.9)
  key.position.set(-1,2,3)
  const rim=new T.DirectionalLight(0xffeedb,1.8)
  rim.position.set(2,2,-2)
  scene.add(head,hair,key,rim,new T.HemisphereLight(0xfffafa,0xd9dcf7,1.48))
  function resize(w,h){
    if(!w||!h)return
    const scale=Math.max(.211,.18*h/w)
    Object.assign(camera,{left:-scale*w/h,right:scale*w/h,top:scale,bottom:-scale})
    camera.updateProjectionMatrix()
    renderer.setSize(w,h,false)
  }
  function draw(){
    hair.geometry.attributes.position.needsUpdate=true
    renderer.render(scene,camera)
  }
  function angle(degrees){
    const a=degrees*Math.PI/180
    camera.position.set(-.64*Math.sin(a),-.026,.64*Math.cos(a))
    camera.zoom=1
    camera.updateProjectionMatrix()
    controls.update()
  }
  let time=0,m=pose(),contacts=0,refine=false
  function advance({yaw=0,pitch=0,wind=0}={}){
    time+=dt
    m=pose(yaw,pitch)
    contacts=sim.step(m,wind,time,refine).contacts
    return contacts
  }
  function refresh(){
    skin(m)
    draw()
  }
  function reset(){
    time=0
    sim.reset()
    for(let i=0;i<26;i++)advance()
  }
  function dispose(){
    controls.dispose()
    scene.traverse(o=>{
      o.geometry?.dispose()
      if(o.material){
        for(const t of Object.values(o.material))if(t?.isTexture)t.dispose()
        o.material.dispose()
      }
    })
    renderer.dispose()
  }
  reset()
  return {obj,set refine(enabled){refine=enabled},resize,controls,camera,angle,refresh,draw,advance,dispose,reset,sim,lines,get contacts(){return contacts}}
}
