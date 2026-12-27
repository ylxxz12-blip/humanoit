import * as T from 'three'
import {makeLens} from '../portrait/retouch/calibration.js'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'

function release(scene){
  const resources=new Set()
  scene.traverse(o=>{
    if(!o.isMesh)return
    resources.add(o.geometry)
    for(const m of [o.material].flat()){
      resources.add(m)
      for(const value of Object.values(m))if(value?.isTexture)resources.add(value)
    }
  })
  for(const r of resources){
    r.dispose()
    if(r.isTexture)r.image?.close?.()
  }
}

function makeCamera(view,canvas,onOrbit){
  const cam=makeLens(view)
  if(!canvas){cam.lookAt(...view.target);return {cam}}
  const controls=new OrbitControls(cam,canvas)
  controls.enableZoom=false
  controls.target.fromArray(view.target)
  controls.update()
  controls.addEventListener('change',onOrbit)
  return {cam,controls}
}

// Both panes render the very same object. Only the rest positions and normals
// are exchanged for the "before" pass, without changing pose or lighting.
export async function createViewer(head,events){
  const manager=new T.LoadingManager()
  manager.setURLModifier(url=>{
    if(!url.startsWith('blob:'))throw Error('请使用内嵌贴图。')
    return url
  })
  const gltf=await new GLTFLoader(manager).parseAsync(head.bytes.buffer.slice(
    head.bytes.byteOffset,head.bytes.byteOffset+head.bytes.byteLength),'')
  const scene=gltf.scene,parts=[],linked=new Map()
  let face
  scene.traverse(o=>{
    if(!o.isMesh)return
    const tag=gltf.parser.associations.get(o)
    if(tag?.meshes===head.index)face=o
    const attachment=head.parts.get(tag?.nodes)
    if(attachment)linked.set(o,attachment)
    parts.push({o,original:o.material,hair:/^Hair/.test(o.name),lashes:/^(Lash|UpperLash|LowerLash|Brow|Waterline|TearLine)/.test(o.name)})
  })
  if(!face){release(scene);throw Error('场景中找不到主脸。')}
  let renderer
  try{renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})}
  catch{release(scene);throw Error('需要支持 WebGL 2 的浏览器。')}
  renderer.setClearColor(0x43505a)
  const canvas=renderer.domElement,before=document.createElement('canvas')
  canvas.setAttribute('aria-label','拖动五官，按住 Alt 拖动旋转')
  before.setAttribute('aria-label','修改前的头模')
  const clay=new T.MeshStandardMaterial({color:0xb9b4aa,side:T.DoubleSide,roughness:.68})
  scene.add(new T.HemisphereLight(0xfff9f6,0xf9dfd7,1.45))
  for(const [color,power,x,y,z] of [[0xfff4ee,1.62,.42,.54,.7],[0xe1edff,.63,-.44,.15,.65],
    [0xffdebc,2.44,-.48,.22,-.65],[0xfff0db,1.53,.47,.48,-.64]]){
    const lamp=new T.DirectionalLight(color,power)
    lamp.position.set(x,y,z)
    scene.add(lamp)
  }
  const geo=face.geometry
  if(!geo.attributes.normal)geo.setAttribute('normal',new T.BufferAttribute(head.normal.slice(),3))
  const current={positions:head.base,normals:head.normal}
  let state,shapeKey,camera,orbit,frame=0,dirty=true,showBefore=false,closed=false
  const point=new T.Vector3(),caster=new T.Raycaster()
  function geometry({positions,normals}){
    geo.attributes.position.array.set(positions)
    geo.attributes.normal.array.set(normals)
    geo.attributes.position.needsUpdate=geo.attributes.normal.needsUpdate=true
    geo.boundingBox=geo.boundingSphere=null
  }
  const matrix=new T.Matrix4()
  const material=face.material,skinMap=material.map,emission=material.emissiveMap===skinMap
  let modified,restMap,textureKey,activeMap=skinMap,activeIndex=-1
  function mapped(image){
    const data=new Uint8Array(image.width*image.height*4)
    for(let i=0,j=0;i<image.pixels.length;i+=3){
      data[j++]=image.pixels[i];data[j++]=image.pixels[i+1];data[j++]=image.pixels[i+2];data[j++]=255
    }
    const t=new T.DataTexture(data,image.width,image.height)
    t.colorSpace=T.SRGBColorSpace
    t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter
    t.generateMipmaps=true;t.needsUpdate=true
    return t
  }
  function useMap(t){
    if(!skinMap)return
    material.map=t
    if(emission)material.emissiveMap=t
  }
  function texture(s,full=false){
    const key=head.textureKey(s)
    if(key===textureKey&&!full)return
    const painted=s.blend.some(Boolean)||s.paint.length>0
    if(!head.tex&&painted)throw Error('当前头模缺少 PNG 皮肤底色贴图。')
    if(head.tex&&head.state.paint.length+head.state.blend.filter(Boolean).length&&!restMap)
      restMap=mapped(head.tex.get())
    const baked=head.bakedOnly(s)
    const image=painted&&!baked?head.tex.render(s,!full):null
    const next=image?mapped(image):null
    modified?.dispose()
    modified=next
    activeMap=baked?skinMap:modified??restMap??skinMap
    useMap(activeMap)
    textureKey=key
  }
  function refreshTexture(full=false){
    textureKey=null
    texture(state,full)
    render(true)
  }
  function place(data){
    for(const [o,part] of linked){
      const stream=head.streams.get(gltf.parser.associations.get(o)?.nodes)
      if(stream){
        const attr=o.geometry.attributes[stream.kind==='iris'?'uv':'position']
        const values=data?stream.adjusted(data):stream.rest
        attr.array.set(values);attr.needsUpdate=true
        o.geometry.boundingBox=o.geometry.boundingSphere=null
      }
      const next=data?head.transform(data,part):part.rest
      if(next.matrix)matrix.fromArray(next.matrix).decompose(o.position,o.quaternion,o.scale)
      else{
        o.position.fromArray(next.translation??[0,0,0])
        o.scale.fromArray(next.scale??[1,1,1])
      }
    }
  }
  function pose(index,power){
    for(const {o} of parts){
      if(!o.morphTargetInfluences)continue
      o.morphTargetInfluences.fill(0)
      const i=o.morphTargetDictionary[head.poses[index-1]]
      if(index&&i!=null)o.morphTargetInfluences[i]=power
    }
  }
  function paint(){
    frame=0
    if(closed||!camera||!state)return
    if(dirty&&showBefore){
      useMap(restMap??skinMap)
      place(null)
      geometry({positions:head.base,normals:head.normal})
      renderer.render(scene,camera)
      before.getContext('2d').drawImage(canvas,0,0)
      geometry(current)
      place(state)
      useMap(activeMap)
      dirty=false
    }
    renderer.render(scene,camera)
    events.draw()
  }
  function render(both=false){
    dirty||=both
    if(!frame&&!closed)frame=requestAnimationFrame(paint)
  }
  function update(data){
    const key=JSON.stringify([data.lock,data.bindLids,data.values,data.form,data.sculpt])
    const result=key!==shapeKey?head.deform(data):null
    texture(data)
    if(key!==shapeKey){
      Object.assign(current,result)
      geometry(current)
      place(data)
      shapeKey=key
    }
    const changed=state?.pose!==data.pose||state?.strength!==data.strength
    if(changed)pose(data.pose,data.strength)
    const moved=activeIndex>=0&&JSON.stringify(state?.cameras[activeIndex])!==JSON.stringify(data.cameras[activeIndex])
    state=data
    if(moved)switchView(activeIndex,camera.zoom)
    render(changed)
  }
  function switchView(i,magnify=1){
    activeIndex=i
    orbit?.dispose()
    const {cam,controls}=makeCamera(head.lens(state,i),canvas,()=>{
      activeIndex=-1
      events.free()
      render(true)
    })
    orbit=controls;camera=cam;camera.zoom=magnify;camera.updateProjectionMatrix()
    render(true)
  }
  function zoom(value){
    camera.zoom=value
    camera.updateProjectionMatrix()
    render(true)
  }
  function style(white,hair){
    for(const {o,original,hair:isHair,lashes} of parts){
      o.visible=!(isHair&&(!hair||white)||lashes&&white)
      o.material=white?clay:original
    }
    render(true)
  }
  function locate({index}){
    face.getVertexPosition(index,point)
    const aim=point.clone().project(camera)
    if(Math.abs(aim.x)>.99||Math.abs(aim.y)>.99)return null
    caster.setFromCamera(aim,camera)
    const first=caster.intersectObject(face,false)[0]
    // Peaks on the recessed lip seam and lid rim can lie several mm behind
    // the visible surface. Hide pins occluded by the far side of the head.
    if(first&&first.distance+.008<point.distanceTo(caster.ray.origin))return null
    return [(aim.x+1)*50,(1-aim.y)*50]
  }
  function radius(index,mm){
    const height=canvas.clientHeight
    if(camera.isOrthographicCamera)return height*camera.zoom*mm*.001/(camera.top-camera.bottom)
    const distance=-face.getVertexPosition(index,point).applyMatrix4(camera.matrixWorldInverse).z
    return height*mm*.0005*camera.projectionMatrix.elements[5]/Math.max(distance,.001)
  }
  function hitVertex(event){
    const r=canvas.getBoundingClientRect()
    caster.setFromCamera({x:(event.clientX-r.left)/r.width*2-1,y:1-(event.clientY-r.top)/r.height*2},camera)
    const hit=caster.intersectObject(face,false)[0]
    if(!hit)return
    const {a,b,c}=hit.face
    let index,distance=Infinity
    for(const i of [a,b,c]){
      const d=face.getVertexPosition(i,point).distanceTo(hit.point)
      if(d<distance){index=i;distance=d}
    }
    return index
  }
  function pick(event){
    const r=canvas.getBoundingClientRect()
    caster.setFromCamera({x:(event.clientX-r.left)/r.width*2-1,y:1-(event.clientY-r.top)/r.height*2},camera)
    const hits=caster.intersectObjects([face,...linked.keys()],false)
    const first=hits.find(hit=>hit.object.visible)
    if(!first)return
    if(first.object!==face)return linked.get(first.object)
    const hit=first.face
    return [hit.a,hit.b,hit.c].map(head.pick).filter(Boolean).sort((a,b)=>b.score-a.score)[0]
  }
  function resize(){
    const size=Math.max(1,Math.min(1250,Math.round(canvas.clientWidth*Math.min(devicePixelRatio,1.6))))
    if(canvas.width===size)return
    before.width=before.height=size
    renderer.setSize(size,size,false)
    render(true)
  }
  const observer=new ResizeObserver(resize)
  observer.observe(canvas)
  // A captured view must not change the live camera, zoom, or expression.
  function capture(i,expression,size=1024){
    const width=canvas.width
    const {cam}=makeCamera(head.lens(state,i),null)
    try{
      renderer.setSize(size,size,false)
      pose(expression??state.pose,expression==null?state.strength:1)
      renderer.render(scene,cam)
      const out=document.createElement('canvas')
      out.width=out.height=size
      out.getContext('2d').drawImage(canvas,0,0)
      return out
    }finally{
      renderer.setSize(width,width,false)
      pose(state.pose,state.strength)
      render()
    }
  }
  function close(){
    closed=true
    observer.disconnect()
    cancelAnimationFrame(frame)
    orbit?.dispose()
    for(const {o,original} of parts)o.material=original
    useMap(skinMap)
    modified?.dispose();restMap?.dispose()
    clay.dispose()
    release(scene)
    renderer.dispose()
    renderer.forceContextLoss()
  }
  return {canvas,before,update,switchView,style,pick,radius,hitVertex,refreshTexture,locate,zoom,capture,close,
    compare(value){showBefore=value;render()},refresh:()=>render()}
}
