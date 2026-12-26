import * as THREE from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'

async function loadHead(url){
  const response=await fetch(url)
  if(!response.ok)throw Error('无法读取模型，请检查任务是否已过期。')
  return (await new GLTFLoader().parseAsync(await response.arrayBuffer(),'')).scene
}

export async function preview(views,url,stage){
  let head=await loadHead(url)
  const scene=new THREE.Scene()
  const orientation=new THREE.Group()
  orientation.add(head)
  scene.add(orientation)
  const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  const canvas=renderer.domElement
  Object.assign(canvas.style,{width:'100%',height:'100%',minWidth:'0'})
  views.append(canvas)
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,.01,3)
  camera.position.set(.005,.007,.65)
  const controls=new OrbitControls(camera,canvas)
  controls.target.set(.005,.007,.05)
  controls.minZoom=.5
  controls.maxZoom=6
  controls.update()
  const key=new THREE.DirectionalLight(0xfff6ed,1.9)
  key.position.set(-1,2,3)
  const rim=new THREE.DirectionalLight(0xffedd8,1.9)
  rim.position.set(2,2,-2)
  scene.add(key,rim,new THREE.HemisphereLight(0xfffafa,0xd9dcf7,1.48))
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
    const size=library?Math.max(.204,.18*h/w):Math.max(.14,width*h/w)
    Object.assign(camera,{left:-size*w/h,right:size*w/h,top:size,bottom:-size})
    camera.updateProjectionMatrix()
    renderer.setSize(w,h,false)
    render()
  }
  let library,removePanel,closed=false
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
    release(scene)
    renderer.dispose()
    renderer.forceContextLoss()
  }
  // GNM exports row vectors in the photo pose. R * v as a column
  // gives the same standard frontal coordinates as v @ R.T in Python.
  const rotation=stage?.photo_rotation
  dispose.calibrated=Array.isArray(rotation)&&rotation.length===3&&rotation.every(
    row=>Array.isArray(row)&&row.length===3&&row.every(Number.isFinite))
  dispose.view=mode=>{
    orientation.quaternion.identity()
    if(mode!=='photo'&&dispose.calibrated){
      const matrix=new THREE.Matrix4().set(...rotation[0],0,...rotation[1],0,...rotation[2],0,0,0,0,1)
      orientation.quaternion.setFromRotationMatrix(matrix).normalize()
    }
    const photo=mode==='photo'
    const radians=THREE.MathUtils.degToRad(photo?0:mode)
    controls.target.set(photo ? .005 : 0,.007,0)
    camera.position.set(controls.target.x+.65*Math.sin(radians),.007,.65*Math.cos(radians))
    camera.zoom=1
    camera.updateProjectionMatrix()
    controls.update()
    render()
  }
  // A globe, tear line or brow may carry only a subset of the skin keys.
  // Match by name on each object, never by the skin's target order.
  const dictionary=head.getObjectByName('Skin')?.morphTargetDictionary
  dispose.expressions=new Set(Object.keys(dictionary??{}))
  let weights={}
  dispose.express=values=>{
    weights=values
    head.traverse(obj=>{
      if(!obj.morphTargetDictionary)return
      for(const [name,value] of Object.entries(weights)){
        const index=obj.morphTargetDictionary[name]
        if(index!==undefined)obj.morphTargetInfluences[index]=value
      }
    })
    render()
  }
  // Keep camera, zoom and expression when switching surface materials.
  dispose.switchModel=async url=>{
    const next=await loadHead(url)
    if(closed)return release(next)
    orientation.remove(head)
    release(head)
    head=next
    orientation.add(head)
    dispose.express(weights)
  }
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
      camera.zoom=1
      resize()
      angle(0)
    }else library.root.visible=!library.root.visible
    panel.hidden=!library.root.visible
    if(panel.hidden)library.motion.stop()
    render()
    return library.root.visible
  }
  return dispose
}
