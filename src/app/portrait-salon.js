import {Vector3} from 'three'
import {salonView} from './salon-view.js'
import {comb,saveData,demo,dt} from './salon-physics.js'

function download(buffer,name){
  const url=URL.createObjectURL(new Blob([buffer],{type:'application/octet-stream'}))
  const a=document.createElement('a')
  a.href=url
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}

export function openSalon(parent,portrait){
  const dialog=document.createElement('dialog')
  dialog.className='ds-lab'
  dialog.innerHTML='<button type="button" class="ds-close" aria-label="关闭梳理室">×</button><div class="ds-root"></div>'
  parent.append(dialog)
  dialog.showModal()
  const clean=studio(dialog.querySelector('.ds-root'),portrait)
  dialog.querySelector('.ds-close').onclick=()=>dialog.close()
  dialog.onclose=()=>{clean();dialog.remove()}
  return ()=>{if(dialog.open)dialog.close()}
}

export function studio(root,portrait,groom){
  root.innerHTML=`<style>
  dialog.ds-lab{width:min(1150px,96vw);max-width:none;max-height:96dvh;padding:0;border:0;background:#18232c;border-radius:14px;overflow:auto}
  .ds-lab::backdrop{background:#070d15bd}
  .ds-lab .ds-close{position:absolute;top:12px;right:12px;z-index:2;background:#21333f;border:0;color:white;border-radius:50%;width:36px;height:36px;font-size:23px;cursor:pointer}
  .ds-room{display:grid;grid-template-columns:minmax(0,1fr) 365px;background:#131d25;color:#e6eef3;font:14px/1.55 system-ui;min-height:620px}
  .ds-room *{box-sizing:border-box}
  .ds-room [hidden]{display:none!important}
  .ds-room main{position:relative;background:#455462;min-width:0}
  .ds-room canvas{width:100%;height:100%;position:absolute;inset:0;touch-action:none}
  .ds-room aside{padding:26px;display:grid;gap:14px;align-content:center}
  .ds-room h2{font:600 25px system-ui;margin:0;color:#fff}
  .ds-room small{display:block;color:#9fe6cd;font:12px monospace;letter-spacing:1px}
  .ds-room label{display:flex;align-items:center;gap:10px;color:inherit}
  .ds-room input{min-width:0;flex:1;accent-color:#9fe6cd}
  .ds-room input[type=file]{font:12px system-ui;max-width:218px}
  .ds-room output{font:13px monospace;width:44px;text-align:right}
  .ds-room nav{display:flex;flex-wrap:wrap;gap:7px}
  .ds-room button{flex:auto;padding:9px 8px;border-radius:6px;border:1px solid #496171;color:#e1eaf1;background:#20303c;font:14px system-ui;cursor:pointer}
  .ds-room button[aria-pressed=true],.ds-room button.ds-primary{background:#9fe6cd;color:#172e29;border-color:#9fe6cd}
  .ds-room button:disabled{opacity:.48;cursor:default}
  .ds-room fieldset{padding:0;border:none;display:grid;gap:12px;margin:0;min-width:0}
  .ds-room footer{font-size:13px;color:#b3c4cf;min-height:42px}
  .ds-room .ds-caption{position:absolute;left:16px;bottom:16px;background:#0b161ed4;color:#e3efed;font:13px system-ui;padding:8px 12px;border-radius:5px;pointer-events:none}
  @media(max-width:760px){.ds-room{grid-template-columns:1fr}.ds-room main{height:46dvh;position:sticky;top:0;z-index:1}.ds-room aside{padding:18px}}
  </style><div class="ds-room"><main><canvas aria-label="发丝预览"></canvas><div class="ds-caption">等待载入</div></main>
  <aside><small>HUMANOIT　/　DIGITAL SALON</small><h2>动态梳理室</h2>
  <div data-files><label>头模 GLB<input type="file" name="head" accept=".glb"></label>
  <label>发丝 DATA<input type="file" name="groom" accept=".data"></label></div>
  <fieldset disabled>
  <nav><button data-mode="still">静止</button><button data-mode="turn">转头</button><button data-mode="bow">低头</button><button data-mode="wind">微风</button></nav>
  <label>风力<input type="range" name="wind" min="0" max="150" value="75"><output>75%</output></label>
  <label>转头<input type="range" name="yaw" min="-44" max="44" value="0"><output>0°</output></label>
  <label>低头<input type="range" name="pitch" min="0" max="25" value="0"><output>0°</output></label>
  <nav><button data-angle="0">正脸</button><button data-angle="45">斜侧</button><button data-angle="90">侧脸</button><button data-freeze>暂停</button></nav>
  <nav><button data-brush>梳子</button><button data-undo>撤销一笔</button><button data-reset>恢复原发型</button></nav>
  <label>梳子半径<input type="range" name="size" min="18" max="85" value="54"><output>54mm</output></label>
  <label><input type="checkbox" name="refine" style="flex:none">加密肩颈碰撞检测（发段中点）</label>
  <nav><button class="ds-primary" data-export>导出梳理后的 .data</button><button data-obj>头模 OBJ</button></nav>
  </fieldset>
  <footer role="status">请选择同坐标、米制的 GNM 贴图头模和发丝文件。</footer>
  <small>CPU · 发束模拟　/　肩颈近似碰撞</small></aside></div>`
  const $=s=>root.querySelector(s),all=s=>root.querySelectorAll(s)
  const canvas=$('canvas'),caption=$('.ds-caption'),status=$('footer')
  const original=()=>view.lines.forEach((line,i)=>line.set(initial[i]))
  let view,initial,closed=false,frame=0,mode='still',frozen=false,brush=false,drag=null
  let clock=0,acc=0,prev=0,history=[],settle=0,version=0
  const manual={yaw:0,pitch:0,wind:0}
  function update(){
    for(const el of all('[data-mode]'))el.setAttribute('aria-pressed',String(el.dataset.mode===mode))
    $('[data-brush]').setAttribute('aria-pressed',String(brush))
    $('[data-undo]').disabled=!history.length
    $('[data-freeze]').disabled=mode==='still'
    $('[data-freeze]').textContent=frozen?'继续':'暂停'
    canvas.style.cursor=brush?'crosshair':'grab'
    view.controls.enabled=!brush
  }
  function resize(){
    if(!view)return
    const w=canvas.clientWidth,h=canvas.clientHeight,scale=Math.min(1,850/Math.max(w,h))
    view.resize(Math.round(w*scale),Math.round(h*scale))
    view.refresh()
  }
  const observer=new ResizeObserver(resize)
  observer.observe(canvas)
  function animate(now){
    frame=0
    if(!view||frozen||closed)return
    acc+=Math.min(.08,(now-prev)/1000)
    prev=now
    while(acc>=dt){
      clock+=dt
      const state=mode==='manual'?manual:demo(mode,clock%4)
      if(mode==='wind')state.wind*=+$('[name=wind]').value/100
      view.advance(state)
      acc-=dt
      settle--
    }
    view.refresh()
    caption.textContent='模拟 '+view.sim.count+' / '+view.lines.length+' 根　·　接触点 '+view.contacts
    if(mode!=='manual'||manual.wind||settle>0)frame=requestAnimationFrame(animate)
  }
  function run(){
    cancelAnimationFrame(frame)
    prev=performance.now()
    acc=0
    if(!frozen&&mode!=='still')frame=requestAnimationFrame(animate)
  }
  function select(next){
    mode=next
    frozen=false
    clock=0
    brush=false
    drag=null
    manual.yaw=manual.pitch=manual.wind=0
    for(const el of all('[name=yaw],[name=pitch]')){
      el.value=0
      el.nextElementSibling.textContent='0°'
    }
    view.reset()
    view.refresh()
    caption.textContent='模拟 '+view.sim.count+' / '+view.lines.length+' 根　·　接触点 '+view.contacts
    status.textContent='拖动旋转视角，滚轮缩放。开启梳子后在头发上拖动，松手保留造型。'
    update()
    run()
  }
  function pointer(e){
    const rect=canvas.getBoundingClientRect()
    return new Vector3(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height,0).unproject(view.camera)
  }
  function pick(origin,axis){
    const p=view.sim.xyz
    let best=Infinity,point=null
    for(let i=0;i<p.length;i+=3){
      const x=p[i]-origin.x,y=p[i+1]-origin.y,z=p[i+2]-origin.z
      const depth=x*axis.x+y*axis.y+z*axis.z
      const d=x*x+y*y+z*z-depth*depth
      const score=depth+Math.sqrt(Math.max(d,0))*3
      if(d<.000225&&score<best){point=[p[i],p[i+1],p[i+2]];best=score}
    }
    return point
  }
  canvas.onpointerdown=e=>{
    if(!brush||drag||e.button!==0)return
    const origin=pointer(e),axis=view.camera.getWorldDirection(new Vector3())
    const point=pick(origin,axis)
    if(!point){status.textContent='请从发束上开始拖动。';return}
    drag={origin,axis:axis.toArray(),point,id:e.pointerId,radius:+$('[name=size]').value/1000}
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return
    const delta=pointer(e).sub(drag.origin).clampLength(0,drag.radius*.57)
    drag.delta=delta.toArray()
    const lines=view.sim.indices.map(i=>view.lines[i])
    const backup=lines.map(line=>line.slice())
    comb(lines,drag)
    view.sim.reset()
    // Only the preview changes until pointerup commits the entire groom.
    for(let i=0;i<lines.length;i++)lines[i].set(backup[i])
    view.advance()
    view.refresh()
  }
  canvas.onpointerup=e=>{
    if(!drag||drag.id!==e.pointerId)return
    const stroke=drag
    drag=null
    if(!stroke.delta)return
    const touched=comb(view.lines,stroke)
    history.push(stroke)
    view.reset()
    view.refresh()
    update()
    status.textContent='本笔影响 '+touched+' 根发丝。切换动作可检查梳理效果。'
  }
  canvas.onpointercancel=()=>{drag=null;view?.reset();view?.refresh()}
  $('fieldset').onclick=e=>{
    const button=e.target.closest('button')
    if(!button||!view)return
    const d=button.dataset
    if(d.mode)return select(d.mode)
    if(d.angle!==undefined){view.angle(+d.angle);view.refresh();return}
    if(d.brush!==undefined){
      const enable=!brush
      select('still')
      brush=enable
      update()
    }
    if(d.freeze!==undefined&&mode!=='still'){
      frozen=!frozen
      run()
      update()
    }
    if(d.undo!==undefined||d.reset!==undefined){
      if(d.reset!==undefined)history=[]
      else history.pop()
      original()
      for(const stroke of history)comb(view.lines,stroke)
      select('still')
    }
    if(d.obj!==undefined)download(view.obj,'gnm.obj')
    if(d.export!==undefined)download(saveData(view.lines),'combed.data')
  }
  $('fieldset').oninput=e=>{
    const {name,value}=e.target
    if(name==='refine'){
      view.refine=e.target.checked
      if(mode==='still')select('still')
      return
    }
    e.target.nextElementSibling.textContent=value+(name==='size'?'mm':name==='wind'?'%':'°')
    if(name==='size')return
    if(mode==='wind'&&name==='wind')return
    manual[name]=+value*(name==='wind'?.01:Math.PI/180)
    brush=false
    mode='manual'
    settle=100
    frozen=false
    update()
    run()
  }
  async function load(){
    const id=++version,headFile=$('[name=head]').files[0],hairFile=$('[name=groom]').files[0]
    if(!(headFile||portrait)||!(hairFile||groom))return
    try{
      if(headFile?.size>64000000||hairFile?.size>134217728)throw Error('头模或发丝文件过大。')
      status.textContent='正在读取头模和发丝…'
      const model=headFile?await headFile.arrayBuffer():typeof portrait==='string'?await (await fetch(portrait)).arrayBuffer():portrait
      const data=hairFile?await hairFile.arrayBuffer():groom
      if(closed||id!==version)return
      cancelAnimationFrame(frame)
      view?.dispose()
      view=null
      initial=null
      $('fieldset').disabled=true
      const next=await salonView(canvas,model,data)
      if(closed||id!==version)return next.dispose()
      view=next
      view.refine=$('[name=refine]').checked
      history=[]
      initial=view.lines.map(s=>s.slice())
      $('fieldset').disabled=false
      view.controls.addEventListener('change',view.draw)
      resize()
      select('still')
    }catch(error){status.textContent='加载失败。'+error.message}
  }
  if(portrait)$('[name=head]').parentElement.hidden=true
  if(groom)$('[data-files]').hidden=true
  $('[data-files]').onchange=load
  load()
  return ()=>{closed=true;cancelAnimationFrame(frame);observer.disconnect();view?.dispose();root.replaceChildren()}
}
