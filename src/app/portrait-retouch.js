import {mountTools} from './portrait-retouch-tools.js'
import {adopt,record,difference} from '../portrait/retouch/history.js'
import {setDepth,setMirror} from '../portrait/retouch/shape.js'
import {readProject,writeProject,maxPhoto,maxUpload} from '../portrait/retouch/project.js'
import {mountPanel} from './portrait-retouch-panel.js'
import {createViewer} from './portrait-retouch-view.js'
import {zipSync} from 'fflate'
import css from './portrait-retouch.css?inline'

function download(data,name,type){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([data],{type}))
  link.download=name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
const pressed=(button,value)=>button.setAttribute('aria-pressed',String(value))
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const depth=(state,{id,pair},side)=>pair?state.values[id][side]:state.values[id]
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
function paintRange(input,amount,zero){
  input.style.setProperty('--lo',Math.min(amount,zero)+'%')
  input.style.setProperty('--hi',Math.max(amount,zero)+'%')
}
function shot(canvas){
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('无法生成 PNG。'))))
}

export function openRetouch(parent=document.body,source){
  const dialog=document.createElement('dialog')
  dialog.setAttribute('aria-label','面部精修')
  dialog.className='portrait-retouch'
  dialog.translate=false
  dialog.style.cssText='width:min(1680px,98vw);height:min(1140px,97dvh);max-width:none;max-height:none;padding:0;border:1px solid #41505c;border-radius:12px;background:#171e24;overflow:hidden;box-shadow:0 20px 90px #000b'
  const host=document.createElement('div')
  host.style.height='100%'
  const root=host.attachShadow({mode:'open'})
  const style=document.createElement('style'),app=document.createElement('div')
  style.textContent=css;app.id='app';root.append(style,app)
  dialog.append(host);parent.append(dialog)
  const {$,fields,stops}=mountPanel(app)
  let head,view,state,savedState,selected=fields[0].region,side=0,index=0,scale=1
  let linked=true,pins=false,white=true,hair=true,comparePhoto=true,busy=false,closed=false
  let photos=new Map(),urls=new Map(),dirtyPhotos=false,name,gesture,drag,markers=[]
  const undo=[],redo=[]
  function message(text,error=false){
    $('#status').textContent=text
    $('#status').dataset.error=String(error)
  }
  function prompt(title,detail,choices){
    const box=$('#ask')
    $('#ask h2').textContent=title
    $('#ask p').textContent=detail
    $('#ask div').replaceChildren(...['取消',...choices].map((text,i)=>{
      const b=document.createElement('button')
      if(i===choices.length)b.className='accent'
      b.textContent=text;b.onclick=()=>box.close(String(i))
      return b
    }))
    box.returnValue='0'
    box.showModal()
    return new Promise(resolve=>box.onclose=()=>resolve(+box.returnValue))
  }
  const advanced=mountTools({$,edit,end,redraw,message,task,
    get:()=>({head,state,view,index,side,photos,pins,scale,setSide:v=>{side=v}}),
    dragging:value=>{drag=value},
    display(mode){
      if(mode==='color'){white=false;styleView()}
      if(mode==='pins'){pins=true;pressed($('#pins'),true)}
      if(mode==='reference'){linked=comparePhoto=true;compare()}
    },
    download:(data,title)=>download(JSON.stringify(data,null,2)+'\n',name+'-'+title+'.json','application/json')
  })
  function changed(){return head&&(dirtyPhotos||difference(savedState,state).length>0)}
  async function leave(){
    return !changed()||await prompt('有未保存的修改','当前模型不会自动覆盖原文件。需要保留修改和参考图时，请先保存工程。',['放弃修改'])
  }
  async function task(title,fn){
    if(busy||closed)return
    busy=true
    const veil=$('.veil')
    $('.veil span').textContent=title
    $('progress').removeAttribute('value')
    veil.hidden=false
    $('#work').inert=$('header').inert=true
    try{await nextFrame();if(!closed)await fn()}
    catch(e){message(e.message||'操作未完成。',true)}
    finally{
      veil.hidden=true
      $('#work').inert=$('header').inert=busy=false
    }
  }
  function drawMarkers(){
    if(!view)return
    advanced.draw()
    if(!pins||$('#markers').hidden)return
    for(const {pin,b} of markers){
      const xy=view.locate(pin)
      b.hidden=!xy
      if(xy){b.style.left=xy[0]+'%';b.style.top=xy[1]+'%'}
    }
  }
  function compare(){
    const photo=index>=0&&urls.has(index)
    const visible=photo&&comparePhoto
    $('#left').hidden=!linked
    $('#photo').disabled=!photo
    $('#photos').disabled=index<0
    pressed($('#pair'),linked)
    pressed($('#photo'),visible)
    pressed($('#before'),!visible)
    $('#reference').hidden=!visible
    if(visible)$('#reference').src=urls.get(index)
    view.before.hidden=visible
    view.compare(linked&&!visible)
  }
  function angle(){
    $('#angle').textContent=index<0?'自由旋转':('0'+(index+1)+'　'+head.viewLabel(state,index))
    stops.forEach((b,i)=>pressed(b,i===index))
    $('#match').disabled=index<0||!head.calibrated||index>head.poses.length
    compare();advanced.angleChanged()
  }
  function zoom(value){
    scale=Math.min(4,Math.max(.65,value))
    $('#resetZoom').textContent=Math.round(scale*100)+'%'
    $('#reference').style.transform='scale('+scale+')'
    view.zoom(scale)
  }
  function camera(i){
    index=i
    view.switchView(i)
    angle();zoom(1)
  }
  function styleView(){
    pressed($('#white'),white);pressed($('#color'),!white)
    pressed($('#hair'),hair&&!white)
    $('#hair').disabled=white
    view.style(white,hair)
  }
  function redraw(){
    if(!head)return
    $('#name').textContent=(changed()?'●  ':'')+name
    $('#name').dataset.changed=String(changed())
    stops.forEach((b,i)=>{
      const label=head.viewLabel(state,i),caption=b.querySelector('b')
      if(caption.textContent!==label)caption.textContent=label
    })
    if(index>=0)$('#angle').textContent='0'+(index+1)+'　'+head.viewLabel(state,index)
    $('#undo').disabled=!undo.length
    $('#redo').disabled=!redo.length
    $('#lock').checked=state.lock;$('#mirror').checked=state.mirror
    $('#sides').hidden=state.mirror;pressed($('#l'),side===0);pressed($('#r'),side===1)
    for(const {region,row,slider,number,reset} of fields){
      const mm=depth(state,region,side)
      row.classList.toggle('active',region===selected)
      slider.value=mm
      number.value=mm.toFixed(2)
      reset.disabled=!mm
      paintRange(slider,50+50*mm,50)
    }
    for(const {pin,b} of markers)b.classList.toggle('active',selected===pin.region&&(state.mirror||pin.side===side))
    $('#pose').value=state.pose
    const strength=state.pose?Math.round(state.strength*100):0
    $('#strength').value=strength;$('#strength').disabled=!state.pose
    advanced.render()
    $('#percent').textContent=strength+'%'
    paintRange($('#strength'),strength,0)
  }
  function show(next){
    try{
      view.update(next)
      state=next
      redraw()
      return true
    }catch(e){
      redraw()
      message(e.message,true)
      return false
    }
  }
  // One committed history entry per drag, even with hundreds of pointer events.
  function end(author='滑块',note='',preserve=false){
    if(gesture&&!eq(gesture,state)){
      if(!preserve)state=record(gesture,state,typeof author==='string'?author:'滑块',note)
      undo.push(gesture)
      if(undo.length>100)undo.shift()
      redo.length=0
    }
    gesture=null
    redraw()
  }
  function edit(change,commit=true,author,reason){
    gesture??=state
    const next=structuredClone(state)
    change(next)
    show(next)
    if(commit)end(author,reason)
  }
  function previous(from,to){
    end()
    if(!from.length)return
    const old=state
    if(show(record(old,from.at(-1),from===undo?'撤销':'重做'))){to.push(old);from.pop();redraw()}
  }
  function select(region,direction=side){
    selected=region
    if(region.pair)side=direction
    redraw()
  }
  function begin(e,pin){
    if(e.button!==0||e.altKey||!e.isPrimary||drag)return
    if(advanced.pointer(e,pin))return
    const hit=pin??view.pick(e)
    if(!hit)return
    e.stopImmediatePropagation()
    e.preventDefault()
    const target=e.currentTarget
    target.setPointerCapture(e.pointerId)
    const {region}=hit
    select(region,hit.side)
    const start=depth(state,region,side),original=state
    const field=fields.find(f=>f.region===region)
    const box=$('#fields').parentElement
    const bounds=box.getBoundingClientRect(),row=field.row.getBoundingClientRect()
    if(row.top<bounds.top)box.scrollTop+=row.top-bounds.top
    else if(row.bottom>bounds.bottom)box.scrollTop+=row.bottom-bounds.bottom
    const label=$('#badge')
    function feedback(){
      label.hidden=false
      label.textContent=region.label+'   '+depth(state,region,side).toFixed(2)+' mm'
    }
    drag=true
    feedback()
    target.onpointermove=move=>{
      if(e.pointerId!==move.pointerId)return
      const delta=(move.clientX-e.clientX)/(e.shiftKey?400:88)
      edit(d=>setDepth(d,region,side,start+delta),false)
      feedback()
    }
    target.onpointercancel=()=>show(original)
    target.onlostpointercapture=()=>{
      drag=false;label.hidden=true
      target.onpointermove=target.onpointercancel=target.onlostpointercapture=null
      end('鼠标')
    }
  }
  function refreshPhotos(){
    for(const url of urls.values())URL.revokeObjectURL(url)
    urls.clear()
    stops.forEach((b,i)=>{
      b.querySelector('img')?.remove()
      if(!photos.has(i))return
      const {type,bytes}=photos.get(i)
      const url=URL.createObjectURL(new Blob([bytes],{type}))
      urls.set(i,url)
      const img=new Image()
      img.alt='';img.src=url
      b.append(img)
    })
  }
  async function referenceFile(file){
    const image=await createImageBitmap(file)
    try{
      if(image.width*image.height>24e6)throw Error('请用 2400 万像素以内的参考图。')
      // Keep browser-imported JPEG references portable for the Node PNG baker.
      if(file.type==='image/jpeg'){
        const c=document.createElement('canvas')
        const ratio=Math.min(1,1600/Math.max(image.width,image.height))
        c.width=Math.round(image.width*ratio);c.height=Math.round(image.height*ratio)
        c.getContext('2d').drawImage(image,0,0,c.width,c.height)
        return {type:'image/png',bytes:new Uint8Array(await (await shot(c)).arrayBuffer())}
      }
      return {type:file.type,bytes:new Uint8Array(await file.arrayBuffer())}
    }finally{image.close()}
  }
  function load(data){
    return task('正在读取网格、机位和贴图…',async()=>{
      if(data.size>maxUpload)throw Error('文件过大，请使用 280 MiB 以内的 GLB 或 ZIP。')
      const bytes=data.url?await fetch(data.url).then(r=>{
        if(!r.ok)throw Error('任务已过期，请重新建模。')
        return r.arrayBuffer()
      }):await data.arrayBuffer()
      const project=await readProject(new Uint8Array(bytes))
      if(closed)return
      const next=project.head
      if(data.photo)project.photos.set(0,await referenceFile(data.photo))
      const viewer=await createViewer(next,{
        draw:drawMarkers,
        free(){if(index>=0){index=-1;angle()}}
      })
      if(closed)return viewer.close()
      try{viewer.update(next.state)}catch(error){viewer.close();throw error}
      view?.close()
      view?.canvas.remove()
      view?.before.remove()
      head=next;view=viewer;state=savedState=head.state
      name=data.name.replace(/(?:-edit)?\.(zip|glb)$/i,'')
      undo.length=redo.length=0;gesture=null;drag=false
      selected=fields[0].region;side=0
      dirtyPhotos=false
      photos=project.photos;refreshPhotos()
      $('#empty').hidden=true
      $('#work').hidden=$('.actions').hidden=false
      $('#baseline').append(view.before)
      $('#model').prepend(view.canvas)
      $('#markers').hidden=!pins
      $('#markers').replaceChildren()
      markers=head.pins.map(pin=>{
        const b=document.createElement('button')
        b.title=pin.region.label+(pin.region.pair?(pin.side?' · 角色右侧':' · 角色左侧'):'')
        b.setAttribute('aria-label','拖动'+b.title)
        b.onpointerdown=e=>begin(e,pin)
        b.onclick=()=>select(pin.region,pin.side)
        $('#markers').append(b)
        return {pin,b}
      })
      view.canvas.addEventListener('pointerdown',e=>begin(e),true)
      view.canvas.addEventListener('wheel',e=>{
        e.preventDefault()
        zoom(scale*Math.exp(-.001*e.deltaY))
      },{passive:false})
      $('#pose').replaceChildren(...['正面原表情',...head.poses].map((label,i)=>
        new Option((i?i+'  ':'')+label,i)))
      $('.expression').hidden=!head.poses.length
      $('#match').hidden=!head.calibrated||!head.poses.length
      $('#mode').textContent=head.calibrated?'照片标定机位':'标准机位 · 角度为估计值'
      $('#counts').textContent=(head.base.length/3).toLocaleString()+' 个头模顶点　·　'+head.poses.length+' 组表情'
      linked=comparePhoto=white=hair=true
      advanced.reset();camera(0);styleView();redraw()
      message('先检查白模，再切换贴图。正面锁定约束基础网格投影，光影仍会变化。')
    })
  }
  function action(id,fn){$('#'+id).onclick=fn}
  function chooseFile(id,fn){
    const input=$('#'+id)
    input.onchange=()=>{
      const files=[...input.files]
      input.value=''
      if(files.length)fn(files)
    }
    return ()=>input.click()
  }
  async function open([file]){if(file&&await leave())load(file)}
  const browse=chooseFile('file',open)
  action('browse',browse);action('open',browse)
  app.ondragover=e=>{e.preventDefault();app.classList.add('drag')}
  app.ondragleave=()=>app.classList.remove('drag')
  app.ondrop=e=>{
    e.preventDefault()
    app.classList.remove('drag')
    if(!busy)open([...e.dataTransfer.files])
  }
  action('load',chooseFile('json',([file])=>task('正在检查参数…',async()=>{
    if(file.size>2*1024*1024)throw Error('请选择精修参数 JSON。')
    const next=adopt(state,head.check(JSON.parse(await file.text())),head.check)
    const old=state
    if(show(next)){
      gesture=old;end('导入参数','',true)
      advanced.switchTab('history')
      message('已载入参数，查看记录可核对变化。可撤销。')
    }
  })))
  action('photos',chooseFile('images',files=>task('正在读取参考图…',async()=>{
    const updates=new Map()
    for(const file of files){
      const i=files.length===1?index:Number(file.name.match(/^0([1-8])/)?.[1])-1
      if(!Number.isInteger(i)||i<0||updates.has(i))throw Error('批量导入时，请使用 01 到 08 开头的文件名，每个机位一张。')
      if(file.size>maxPhoto||!['image/jpeg','image/png'].includes(file.type))throw Error('请选择 12 MiB 以内的 PNG 或 JPEG。')
      updates.set(i,await referenceFile(file))
    }
    if(closed)return
    const previous=new Map(photos)
    for(const [i,photo] of updates)photos.set(i,photo)
    try{view.refreshTexture()}catch(error){
      photos.clear()
      for(const [i,image] of previous)photos.set(i,image)
      throw error
    }
    dirtyPhotos=true
    advanced.photosChanged(updates)
    refreshPhotos();comparePhoto=true;compare();redraw()
    message('已载入参考图。保存工程时会包含这些照片。')
  })))
  for(const {region,slider,number,row,reset} of fields){
    row.onpointerdown=()=>{if(selected!==region)select(region)}
    slider.oninput=()=>{
      selected=region
      edit(d=>setDepth(d,region,side,Number(slider.value)),false)
    }
    slider.onchange=end
    number.onchange=()=>{
      if(number.value==='')return redraw()
      edit(d=>setDepth(d,region,side,Number(number.value)))
    }
    reset.onclick=()=>edit(d=>setDepth(d,region,side,0))
  }
  action('undo',()=>previous(undo,redo));action('redo',()=>previous(redo,undo))
  action('reset',()=>edit(d=>Object.assign(d,structuredClone(head.initial)),true,'全部归零'))
  $('#mirror').onchange=e=>edit(d=>setMirror(d,e.target.checked,side),true,'对称开关')
  $('#lock').onchange=e=>{
    edit(d=>{d.lock=e.target.checked},true,'正面保护')
    message(state.lock?'沿原正面视线调整深度。已修改的五官形状仍保留。':'沿表面法线移动，眼窝和口唇整体前后移动。正面轮廓可能改变。')
  }
  action('l',()=>{side=0;redraw()});action('r',()=>{side=1;redraw()})
  stops.forEach((b,i)=>{b.onclick=()=>camera(i)})
  action('pair',()=>{linked=!linked;compare()})
  action('photo',()=>{comparePhoto=true;compare()})
  action('before',()=>{comparePhoto=false;compare()})
  action('pins',()=>{
    pins=!pins
    $('#markers').hidden=!pins
    pressed($('#pins'),pins)
    advanced.render();drawMarkers()
  })
  action('less',()=>zoom(scale/1.25));action('more',()=>zoom(scale*1.25))
  action('resetZoom',()=>camera(Math.max(0,index)))
  action('hair',()=>{hair=!hair;styleView()})
  action('color',()=>{white=false;styleView()})
  action('white',()=>{white=true;styleView()})
  action('match',()=>edit(d=>{d.pose=index;d.strength=1},true,'表情'))
  $('#pose').onchange=e=>edit(d=>{d.pose=Number(e.target.value);d.strength=1},true,'表情')
  $('#strength').oninput=e=>edit(d=>{d.strength=Number(e.target.value)/100},false)
  $('#strength').onchange=end
  action('params',()=>download(JSON.stringify(state,null,2)+'\n',name+'.json','application/json'))
  action('project',()=>task('正在保存精修工程…',()=>{
    download(writeProject(head.bake(state),photos),name+'-edit.zip','application/zip')
    dirtyPhotos=false;savedState=state;redraw()
    message('已生成可重新打开的工程，含头模、参数和 '+photos.size+' 张参考图。')
  }))
  action('export',()=>task('正在导出模型…',()=>{
    download(head.bake(state),name+'-edit.glb','model/gltf-binary')
    savedState=state;redraw()
    message('已导出模型及当前表情，保留材质、发型和机位。单独的参考图仅随工程保存。')
  }))
  action('batch',async()=>{
    const match=head.calibrated&&head.poses.length===7
    const type=await prompt('八角度渲染','按当前材质与头发显示设置，输出八张 1024 × 1024 PNG。'+(match?'可以保留当前表情，也可以为每台相机载入对应表情。':'使用固定表情。'),
      match?['匹配参考表情','固定当前表情']:['固定当前表情'])
    if(!type)return
    const paired=match&&type===1
    task('正在渲染…',async()=>{
      if(!white&&(state.paint.length||state.blend.some(Boolean)))view.refreshTexture(true)
      const files={},bar=$('progress')
      bar.max=8;bar.value=0
      for(let i=0;i<8;i++){
        const label=head.viewLabel(state,i)
        $('.veil span').textContent='渲染 0'+(i+1)+' / 08　'+label
        await nextFrame()
        if(closed)return
        const image=view.capture(i,paired?i:null)
        files['0'+(i+1)+'-'+label+'.png']=new Uint8Array(await (await shot(image)).arrayBuffer())
        bar.value=i+1
      }
      download(zipSync(files,{level:0}),name+(paired?'-matched':'-fixed')+'.zip','application/zip')
      message('已生成八个机位的 WebGL 渲染。')
    })
  })
  function warnOnLeave(e){
    if(changed()){e.preventDefault();e.returnValue=true}
  }
  function close(){
    if(closed)return
    closed=true
    window.removeEventListener('beforeunload',warnOnLeave)
    for(const url of urls.values())URL.revokeObjectURL(url)
    view?.close()
    dialog.close();dialog.remove()
  }
  async function dismiss(){if(!busy&&await leave())close()}
  action('close',dismiss)
  dialog.oncancel=e=>{e.preventDefault();dismiss()}
  dialog.onclose=close
  dialog.onkeydown=e=>{
    e.stopPropagation()
    if(!head||busy||drag||$('#ask').open||root.activeElement?.matches('input[type=number],select'))return
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
      e.preventDefault()
      $(e.shiftKey?'#redo':'#undo').click()
    }else if((e.key==='ArrowRight'||e.key==='ArrowLeft')&&!root.activeElement?.matches('input')){
      e.preventDefault()
      camera((Math.max(0,index)+(e.key==='ArrowLeft'?7:1))%8)
    }
  }
  dialog.showModal()
  window.addEventListener('beforeunload',warnOnLeave)
  message('GLB 或 ZIP　·　最大 280 MiB')
  if(source)load(source)
  return close
}
