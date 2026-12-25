import * as THREE from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'

export async function preview(views,url){
  const response=await fetch(url)
  if(!response.ok)throw Error('无法读取贴图模型。')
  const {scene:head}=await new GLTFLoader().parseAsync(await response.arrayBuffer(),'')
  const scene=new THREE.Scene()
  scene.add(head)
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
    const size=library?Math.max(.204,.18*h/w):Math.max(.14,.115*h/w)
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
      obj.material.map?.dispose()
      obj.material.normalMap?.dispose()
      obj.material.roughnessMap?.dispose()
      if(obj.material.metalnessMap!==obj.material.roughnessMap)obj.material.metalnessMap?.dispose()
      obj.material.dispose()
    })
  }
  function dispose(){
    closed=true
    cancelAnimationFrame(frame)
    observer.disconnect()
    controls.dispose()
    removePanel?.()
    library?.dispose()
    release(scene)
    renderer.dispose()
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
