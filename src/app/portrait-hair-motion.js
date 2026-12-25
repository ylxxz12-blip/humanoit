import {Vector3,Raycaster} from 'three'

// A damped chain from pinned root to free tip. Integrate in small substeps
// so camera stalls and switching tabs cannot destabilise the springs.
export function springChain(){
  const nodes=Array.from({length:6},()=>new Vector3())
  const velocity=nodes.map(()=>new Vector3())
  const tmp=new Vector3()
  function step(dt,target){
    const elapsed=Math.min(.08,dt),steps=Math.ceil(elapsed*120)
    for(let n=0;n<steps;n++){
      const h=elapsed/steps
      for(let i=1;i<nodes.length;i++){
        const t=i/(nodes.length-1)
        const force=tmp.copy(target).multiplyScalar(t*t).sub(nodes[i]).multiplyScalar(310-135*t)
        force.addScaledVector(velocity[i],-13)
        velocity[i].addScaledVector(force,h)
        velocity[i].addScaledVector(tmp.copy(nodes[i-1]).sub(nodes[i]),190*h)
        if(i+1<nodes.length)velocity[i].addScaledVector(tmp.copy(nodes[i+1]).sub(nodes[i]),190*h)
      }
      for(let i=1;i<nodes.length;i++)nodes[i].addScaledVector(velocity[i],h)
    }
    return nodes.some((p,i)=>p.lengthSq()>1e-10||velocity[i].lengthSq()>1e-8)
  }
  return {nodes,step}
}

export function hairMotion(root,head,render){
  let chain=springChain(),layers=[],drag,wind=0,frame=0,last=0,windButton
  const force=new Vector3(),delta=new Vector3()
  function stop(){
    if(!frame&&!layers.length&&!drag&&!wind)return
    if(frame)cancelAnimationFrame(frame)
    frame=0
    for(const {p,rest} of layers){p.array.set(rest);p.needsUpdate=true}
    layers=[]
    drag=null
    if(windButton)windButton.ariaPressed='false'
    wind=0
    chain=springChain()
    render()
  }
  function prepare(){
    layers=[]
    root.traverseVisible(o=>{
      if(!o.isMesh||!o.material.anisotropy||!o.material.alphaTest)return
      const g=o.geometry,p=g.attributes.position,rest=p.array.slice()
      const weights=new Float32Array(p.count),fall=o.name.startsWith('Style_')
      for(let i=0;i<p.count;i++){
        const t=g.attributes.uv.getY(i)
        let w=fall?t:Math.sin(t*Math.PI)*.28
        if(drag){
          const dx=p.getX(i)-drag.point.x,dy=p.getY(i)-drag.point.y,dz=p.getZ(i)-drag.point.z
          w*=Math.exp(-(dx*dx+dy*dy+dz*dz)/.014)
        }
        weights[i]=Math.max(0,Math.min(4.999,w*5))
      }
      layers.push({p,rest,weights})
    })
  }
  function tick(now){
    frame=0
    if(!root.visible)return stop()
    if(drag)force.copy(delta)
    else force.set(.038,.005,.016).multiplyScalar(wind*(.78+.32*Math.sin(now*.004)+.16*Math.sin(now*.009)))
    const moving=chain.step((now-last)*.001,force)
    last=now
    if(!moving&&!drag&&!wind)return stop()
    const nodes=chain.nodes
    for(const {p,rest,weights} of layers){
      for(let i=0;i<p.count;i++){
        const k=Math.floor(weights[i]),t=weights[i]-k,a=nodes[k],b=nodes[k+1]
        p.setXYZ(i,rest[3*i]+a.x+(b.x-a.x)*t,rest[3*i+1]+a.y+(b.y-a.y)*t,rest[3*i+2]+a.z+(b.z-a.z)*t)
      }
      p.needsUpdate=true
    }
    render()
    if(!drag||moving)start()
  }
  function start(){
    if(frame)return
    if(!layers.length)prepare()
    if(!last||performance.now()-last>100)last=performance.now()-16
    frame=requestAnimationFrame(tick)
  }
  function bind(canvas,camera,panel){
    const brush=panel.querySelector('[data-brush]'),fan=panel.querySelector('[data-wind]')
    windButton=fan
    const ray=new Raycaster()
    function point(e){
      const rect=canvas.getBoundingClientRect()
      return new Vector3((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2,0)
    }
    function down(e){
      if(brush.ariaPressed!=='true'||!root.visible||drag||e.button!==0)return
      const at=point(e)
      ray.setFromCamera(at,camera)
      const meshes=[]
      root.traverseVisible(o=>{if(o.isMesh&&o.material.alphaTest)meshes.push(o)})
      const hit=ray.intersectObjects(meshes,false)[0]
      if(!hit||ray.intersectObject(head,true)[0]?.distance<hit.distance)return
      e.stopImmediatePropagation()
      stop()
      fan.ariaPressed='false'
      canvas.setPointerCapture(e.pointerId)
      drag={id:e.pointerId,point:hit.point,origin:at.unproject(camera)}
      delta.setScalar(0)
      start()
    }
    function move(e){
      if(e.pointerId!==drag?.id)return
      e.stopImmediatePropagation()
      delta.copy(point(e).unproject(camera)).sub(drag.origin).clampLength(0,.075)
      start()
    }
    function up(e){
      if(e.pointerId!==drag?.id)return
      drag=null
      start()
    }
    brush.onclick=()=>{
      brush.ariaPressed=String(brush.ariaPressed!=='true')
      canvas.style.cursor=brush.ariaPressed==='true'?'grab':''
    }
    fan.onclick=()=>{
      const enable=fan.ariaPressed!=='true'
      if(enable){stop();wind=1;start()}
      else wind=0
      fan.ariaPressed=String(enable)
    }
    const events={pointerdown:down,pointermove:move,pointerup:up,pointercancel:up,lostpointercapture:up}
    for(const [name,fn] of Object.entries(events))canvas.addEventListener(name,fn,true)
    return ()=>{
      for(const [name,fn] of Object.entries(events))canvas.removeEventListener(name,fn,true)
      canvas.style.cursor=''
      stop()
    }
  }
  return {bind,stop}
}
