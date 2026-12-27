import * as THREE from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {portraitCamera,portraitRotation,setPortraitView} from '../portrait/preview-camera.js'
import {previewLights,previewSurfaces} from '../portrait/preview-studio.js'
import {expressPortrait,portraitWeights} from '../portrait/preview-expressions.js'

// Fit both the original photo pose and upright turns. Keep this framing
// when the hair is hidden so before/after comparisons stay aligned.
function hairBounds(root,framing,rotation){
  const point=new THREE.Vector3(),upright=rotation?.clone().transpose()
  const center=framing?.centerY??.007
  let height=0,width=0
  root.updateMatrixWorld(true)
  root.traverse(mesh=>{
    if(!mesh.isMesh)return
    const positions=mesh.geometry.attributes.position
    for(let i=0;i<positions.count;i++){
      point.fromBufferAttribute(positions,i).applyMatrix4(mesh.matrixWorld)
      height=Math.max(height,Math.abs(point.y-center))
      width=Math.max(width,Math.abs(point.x))
      if(upright)point.applyMatrix3(upright)
      height=Math.max(height,Math.abs(point.y-center))
      width=Math.max(width,Math.hypot(point.x,point.z))
    }
  })
  return {height:height+.01,width:width+.01}
}

async function loadHead(url){
  if(url instanceof Blob){
    const bytes=await url.arrayBuffer()
    if(bytes.byteLength<20||new DataView(bytes).getUint32(0,true)!==0x46546c67)
      throw Error('请选择包含贴图的 GLB 文件。')
    // GLTFLoader may recover from an image request failure. Reject external
    // dependencies before parsing so the user never reviews a partial skin.
    const header=new DataView(bytes)
    const size=header.getUint32(12,true)
    if(header.getUint32(4,true)!==2||header.getUint32(16,true)!==0x4e4f534a||
       size>bytes.byteLength-20)throw Error('需要完整的 GLB 2.0 人像文件。')
    const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,size)))
    for(const resource of [...(doc.buffers??[]),...(doc.images??[])]){
      if(resource.uri!=null&&!/^data:/i.test(resource.uri))throw Error('本地预览只支持内嵌资源的 GLB。')
    }
    const manager=new THREE.LoadingManager()
    manager.setURLModifier(uri=>{
      if(!/^(blob:|data:)/i.test(uri))throw Error('本地预览只支持内嵌资源的 GLB。')
      return uri
    })
    return {head:(await new GLTFLoader(manager).parseAsync(bytes,'')).scene,bytes}
  }
  const response=await fetch(url)
  if(!response.ok)throw Error('无法读取模型，请检查任务是否已过期。')
  const bytes=await response.arrayBuffer()
  return {head:(await new GLTFLoader().parseAsync(bytes,'')).scene,bytes}
}

export async function preview(views,url,stage){
  let {head,bytes}=await loadHead(url)
  const scene=new THREE.Scene()
  scene.add(head)
  const framing=portraitCamera(stage?.portraitCamera??head.userData.portraitCamera)
  const rotation=portraitRotation(stage?.photo_rotation??framing?.photoRotation)
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true})
  renderer.setPixelRatio(THREE.MathUtils.clamp(devicePixelRatio,1.5,2))
  const canvas=renderer.domElement
  Object.assign(canvas.style,{width:'100%',height:'100%',minWidth:'0'})
  // Dark flyaways disappear against the editor's navy backdrop. Keep the
  // brighter canvas local to updos, including a reopened combined GLB.
  const hairBackdrop='#abb2bc'
  if(head.children.some(node=>/^Hair[._]?Sweep$/.test(node.name)))canvas.style.backgroundColor=hairBackdrop
  views.append(canvas)
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,.01,3)
  const controls=new OrbitControls(camera,canvas)
  setPortraitView(camera,controls.target,'photo',framing,rotation)
  controls.minZoom=.5
  controls.maxZoom=6
  controls.update()
  const lights=previewLights(renderer)
  scene.add(lights.base,lights.studio,lights.soft)
  let surfaces=previewSurfaces(head),studio='soft'
  lights.show(studio)
  surfaces.show(studio)
  // Orbit, layout and hair changes can all request the same frame.
  let frame=0
  function render(){
    if(!frame&&!closed)frame=requestAnimationFrame(()=>{
      frame=0
      renderer.render(scene,camera)
    })
  }
  controls.addEventListener('change',render)
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight
    if(!w||!h)return
    const width=stage ? .14 : .115
    const base=library?.root.visible?Math.max(.204,.18*h/w):framing?
      framing.orthoScale*.5*Math.max(1,framing.aspect*h/w):Math.max(.14,width*h/w)
    const size=bounds?Math.max(base,bounds.height,bounds.width*h/w):base
    Object.assign(camera,{left:-size*w/h,right:size*w/h,top:size,bottom:-size})
    camera.updateProjectionMatrix()
    renderer.setSize(w,h,false)
    render()
  }
  let library,removePanel,bun,bunSurfaces,bounds,closed=false
  const observer=new ResizeObserver(resize)
  observer.observe(canvas)
  function release(root){
    root.traverse(obj=>{
      if(!obj.isMesh)return
      obj.geometry.dispose()
      for(const material of [obj.material].flat()){
        for(const value of new Set(Object.values(material)))if(value?.isTexture)value.dispose()
        material.dispose()
      }
    })
  }
  function dispose(){
    if(closed)return
    closed=true
    cancelAnimationFrame(frame)
    observer.disconnect()
    controls.dispose()
    removePanel?.()
    library?.dispose()
    bunSurfaces?.dispose()
    surfaces.dispose()
    lights.dispose()
    release(scene)
    renderer.dispose()
    renderer.forceContextLoss()
  }
  // Keep the reviewed GLB and pose together, including after a white/skin
  // switch. Fitting never relies on a second fetch or a filename match.
  dispose.fitInput=()=>head.userData.portraitFit?.version===1?{head,bytes}:null
  dispose.calibrated=!!rotation
  dispose.view=mode=>{
    setPortraitView(camera,controls.target,mode,framing,rotation)
    controls.update()
    render()
  }
  dispose.studio=mode=>{
    studio=mode
    lights.show(mode)
    surfaces.show(mode)
    bunSurfaces?.show(mode)
    render()
  }
  dispose.defaults=portraitWeights(head)
  dispose.expressions=new Set(Object.keys(dispose.defaults))
  let weights=dispose.defaults
  dispose.express=values=>{
    weights=values
    expressPortrait(head,weights)
    render()
  }
  // Keep camera, zoom and expression when switching surface materials.
  dispose.switchModel=async url=>{
    const {head:next,bytes:nextBytes}=await loadHead(url)
    if(closed)return release(next)
    surfaces.dispose()
    scene.remove(head)
    release(head)
    head=next
    bytes=nextBytes
    surfaces=previewSurfaces(head)
    surfaces.show(studio)
    scene.add(head)
    dispose.express(weights)
  }
  // The reconstructed bun is in head space. Keep it outside the editable
  // head and its blend shapes, including during white/skin swaps.
  dispose.toggleBun=async url=>{
    if(!bun){
      const {head:hair}=await loadHead(url)
      if(closed)return release(hair)
      bounds=hairBounds(hair,framing,rotation)
      bun=hair
      bunSurfaces=previewSurfaces(bun)
      bunSurfaces.show(studio)
      scene.add(bun)
      resize()
    }else bun.visible=!bun.visible
    canvas.style.backgroundColor=bun.visible?hairBackdrop:''
    render()
    return bun.visible
  }
  // The preset library has its own framing and angles. Restore the photo
  // view (including user zoom and pan) when returning to the head.
  function saveView(){
    const position=camera.position.clone(),up=camera.up.clone(),zoom=camera.zoom
    const target=controls.target.clone()
    return ()=>{
      camera.position.copy(position)
      camera.up.copy(up)
      camera.zoom=zoom
      controls.target.copy(target)
      controls.update()
    }
  }
  let restoreHead,restoreLibrary
  dispose.toggleHair=async (url,panel,status)=>{
    if(!library){
      const {hairLibrary,controlsForHair}=await import('./portrait-hair.js')
      const response=await fetch(url)
      if(!response.ok)throw Error('无法读取发型。')
      const hair=(await new GLTFLoader().parseAsync(await response.arrayBuffer(),'')).scene
      if(closed)return release(hair)
      library=hairLibrary(head,hair,render)
      scene.add(library.root)
      function angle(degrees){
        const radians=THREE.MathUtils.degToRad(degrees)
        controls.target.set(0,-.024,0)
        camera.position.set(-.65*Math.sin(radians),-.024,.65*Math.cos(radians))
        controls.update()
        render()
      }
      const clear=controlsForHair(panel,library,angle,status)
      const unbind=library.motion.bind(canvas,camera,panel)
      removePanel=()=>{unbind();clear()}
      restoreHead=saveView()
      camera.zoom=1
      angle(0)
    }else if(library.root.visible){
      library.root.visible=false
      restoreLibrary=saveView()
      restoreHead()
    }else{
      library.root.visible=true
      restoreHead=saveView()
      restoreLibrary()
    }
    panel.hidden=!library.root.visible
    if(panel.hidden)library.motion.stop()
    resize()
    return library.root.visible
  }
  return dispose
}
