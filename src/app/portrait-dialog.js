import {attr,button,div,h,info,pressed,select,toggle} from './ui.js'
import {portraitStages} from '../portrait/refinement-stages.js'
import './portrait-dialog.css'

async function submit(path,body){
  const response=await fetch('/portrait/'+path,{method:'POST',headers:{'X-Portrait':'1'},body})
  const result=await response.json().catch(()=>null)
  if(!response.ok||!result)throw Error(result?.error||'请用 npm run dev 启动本地编辑器。')
  return result
}

function expressionPanel(viewer){
  const panel=div('portrait-expression')
  const sliders=[]
  const compare=button('查看中性',()=>update(!neutral))
  const reset=button('重置表情',()=>{
    for(const {input} of sliders)input.value='0'
    update(false)
  })
  let neutral=false
  function update(showNeutral){
    neutral=showNeutral
    const weights={}
    for(const {input,output,key,opposite} of sliders){
      const value=input.valueAsNumber
      output.value=value+'%'
      weights[key]=neutral?0:Math.max(0,value)/100
      if(opposite)weights[opposite]=neutral?0:Math.max(0,-value)/100
    }
    compare.querySelector('span').textContent=neutral?'恢复预览':'查看中性'
    compare.disabled=reset.disabled=sliders.every(({input})=>input.valueAsNumber===0)
    viewer.express(weights)
  }
  for(const [label,key,opposite] of [
    ['微笑','Smile'],['唇周放松','Ease'],['视线上抬','Focus'],['左右视线','LookRight','LookLeft'],
    ['侧视','Side']
  ]){
    if(!viewer.expressions.has(key)||opposite&&!viewer.expressions.has(opposite))continue
    const amount=(viewer.defaults[key]??0)-(viewer.defaults[opposite]??0)
    const input=attr(h('input'),{type:'range',min:opposite?-100:0,max:100,
      value:Math.round(amount*100),'aria-label':label})
    const output=h('output')
    sliders.push({input,output,key,opposite})
    input.oninput=()=>{
      // Side and Focus in single-sided exports are alternate gaze poses.
      if(key==='Side'||key==='Focus'){
        const other=sliders.find(s=>s.key===(key==='Side'?'Focus':'Side'))
        if(other&&other.input.valueAsNumber+input.valueAsNumber>100)
          other.input.value=100-input.valueAsNumber
      }
      update(false)
    }
    panel.append(h('label','',label,input,output))
  }
  if(!sliders.length)return
  panel.append(div('portrait-actions',compare,reset,info('表情仅供预览，不改动模型文件。')))
  // Reflect the file's initial pose without quantizing or reapplying it.
  for(const {input,output} of sliders)output.value=input.value+'%'
  compare.disabled=reset.disabled=sliders.every(({input})=>input.valueAsNumber===0)
  return panel
}

export function portraitDialog(ctx,modal){
  const {main,dialog}=modal('照片建模 · GNM',{cls:'portrait-window'})
  const status=attr(info('选择一张清晰、无遮挡、表情自然的单人正面照。'),{role:'status'})
  const file=attr(h('input'),{type:'file',accept:'image/jpeg,image/png','aria-label':'正面照'})
  const frame=attr(h('iframe'),{title:'HumanReconstruct 精修',referrerpolicy:'no-referrer'})
  const tools=div('portrait-actions'),actions=div('portrait-actions'),workspace=div('portrait-workspace')
  const lifetime=new AbortController()
  let path,busy=false,dispose,photoURL,closeSalon,closeTransfer,closeRetouch
  let target=portraitStages.at(-1)
  const refine=button('一键精修至 V'+target.stage,()=>task(stages),'ScanFace','primary')
  const picker=select('精修目标版本',portraitStages.toReversed().map(({stage,key,skin})=>
    [key,'V'+stage+(skin?' · 白模和肤色':' · 白模')]),target.key,key=>{
    target=portraitStages.find(item=>item.key===key)
    refine.querySelector('span').textContent='一键精修至 V'+target.stage
  })
  async function task(action){
    if(busy)return
    busy=tools.inert=actions.inert=workspace.inert=true
    dialog.setAttribute('aria-busy','true')
    try{await action()}
    catch(error){status.textContent=error.message}
    finally{
      busy=tools.inert=actions.inert=workspace.inert=false
      dialog.removeAttribute('aria-busy')
    }
  }
  async function retouch(url,name){
    const {openRetouch}=await import('./portrait-retouch.js')
    if(!dialog.open)return
    closeRetouch?.()
    closeRetouch=openRetouch(dialog,url?{url,name,photo:file.files[0]}:null)
  }
  async function launchSalon(url){
    const {openSalon}=await import('./portrait-salon.js')
    if(!dialog.open)return
    closeSalon?.()
    closeSalon=openSalon(dialog,url)
  }
  async function launchTransfer(url,report,autoFit=false){
    const {openTransfer}=await import('./portrait-transfer.js')
    if(!dialog.open)return
    closeTransfer?.()
    closeTransfer=openTransfer(dialog,url,report,autoFit)
  }
  function transfer(url,report){
    return button('VaM 1.x · G2F 拟合',()=>task(()=>launchTransfer(url,report)),'ScanLine','secondary')
  }
  const run=button('生成中性头模',()=>start(false),'ScanFace','primary')
  const toVam=button('照片 → VaM 1.x 角色包',()=>start(true),'ScanLine','secondary')
  async function start(vam){
    const photo=file.files[0]
    if(!photo||photo.size>12*1024*1024){
      status.textContent='请选择 12 MB 以内的 JPG 或 PNG。'
      return
    }
    toVam.disabled=run.disabled=file.disabled=true
    status.textContent='GNM 正在建模，随后 Blender 会生成标注预览。首次下载模型可能需要几分钟。'
    try{
      const {id}=await submit('new',photo)
      path=id+'/'
      if(!dialog.open)return discard()
      dialog.style.width='min(1120px,94vw)'
      photoURL=URL.createObjectURL(photo)
      tools.append(picker,refine,button('五官拟合与照片贴图',()=>task(detail),'Palette','secondary'),
        download('baseline.glb','下载原头模'),download('parameters.npz','保存 GNM 参数','gnm-parameters.npz'))
      frame.src='/portrait/'+path+'annotate.html#humanoit'
      workspace.append(frame)
      main.replaceChildren(tools,status,actions,workspace)
      status.textContent='先精修并检查白模，再看肤色和原照盘发。下方标注仅用于手动精修鼻翼。发型库使用「五官拟合与照片贴图」。'
      output('baseline.glb')
      if(vam)await task(async()=>{
        const result=await stages()
        if(result)await launchTransfer(result.url,result.report,true)
      })
    }catch(error){
      toVam.disabled=run.disabled=file.disabled=false
      status.textContent=error.message
    }
  }
  function download(name,label,filename=name){
    return attr(h('a','secondary',label),{href:'/portrait/'+path+name,download:filename})
  }
  function output(name,label){
    const url='/portrait/'+path+name
    const fit=button('拟合到当前角色',async()=>{
      try{
        const response=await fetch(url)
        if(!response.ok)throw Error('模型已过期，请重新建模。')
        const scan=new File([await response.blob()],name,{type:'model/gltf-binary'})
        await ctx.customMesh(scan,false,'head')
      }catch(error){status.textContent=error.message}
    },'ScanLine','primary')
    actions.replaceChildren()
    if(label)actions.append(download(name,'下载'+label))
    if(ctx.s.engine==='epic')actions.append(fit)
    else actions.append(info('请使用 MetaHuman 身体进行头部拟合。'))
  }
  function replaceViews(...nodes){
    dispose?.()
    dispose=null
    workspace.replaceChildren(...nodes)
  }
  function nativeFit(viewer){
    if(ctx.s.engine!=='epic'||!viewer.fitInput())return
    let usePose=false
    const fit=button('拟合当前模型到角色',()=>task(async()=>{
      status.textContent='正在读取中性脸定位点。'
      // A corrupt local GLB must fail before requesting any character files.
      const {readNeutralHead}=await import('../portrait-transfer/source.js')
      if(!dialog.open)return
      const {head,bytes}=viewer.fitInput()
      const source=readNeutralHead(bytes)
      const {fitPortrait}=await import('./portrait-fit.js')
      if(!dialog.open)return
      await fitPortrait(ctx,{head,source},lifetime.signal,text=>status.textContent=text,usePose)
      dialog.close()
    }),'ScanFace','primary')
    const row=div('portrait-actions',fit)
    if(viewer.expressions.size)row.append(toggle('同步预览表情',false,v=>usePose=v))
    row.append(info('替换脸型和虹膜参数。带贴图时同步肤色和粗糙度。可撤销。'))
    workspace.append(row)
  }
  async function inspect(url,stage){
    const photo=photoURL&&attr(h('img'),{src:photoURL,alt:'参考照片'})
    const views=div('portrait-views',photo)
    if(!photo)views.classList.add('portrait-single')
    replaceViews(views)
    const {preview}=await import('./portrait-preview.js')
    if(!dialog.open)return
    const viewer=await preview(views,url,stage)
    if(!dialog.open)return viewer()
    dispose=viewer
    const modes=[['soft','柔光棚灯'],['soft-right','柔光棚灯 · 右主光'],['studio','轮廓棚灯'],['base','基础预览']]
    if(!photo)modes.push(['clay','白模检查'])
    actions.append(select('灯光和材质',modes,'soft',mode=>viewer.studio(mode)))
    const expressions=expressionPanel(viewer)
    if(expressions)views.after(expressions)
    nativeFit(viewer)
    return views
  }
  function cameraButtons(){
    const cameras=div('choose')
    for(const [mode,label] of [['photo','原照角度'],[0,'标准正脸'],[45,'45°'],[90,'侧脸']]){
      if(mode==='photo'&&!dispose.calibrated)continue
      cameras.append(button(label,()=>dispose.view(mode)))
    }
    return cameras
  }
  function staticBun(views,key,prefix,skin,hideLibrary){
    const viewer=dispose,folder='static-hair/'+key
    const control=button('按原照生成盘发',()=>task(toggleBun),'Brush','secondary')
    const row=div('portrait-actions portrait-bun',control,
      info('静态发型适合深色盘发正面照。单照只能估计后脑和发髻，头顶裁切处会自动补全。'))
    views.before(row)
    let generated=false,visible=false
    async function toggleBun(){
      if(!generated){
        status.textContent='正在根据原照估计发际线、头顶高度、两侧蓬松度、鬓角和发髻。'
        await submit(path+folder)
        if(!dialog.open)return
        generated=true
        row.append(div('portrait-actions',
          download(folder+'/hair.glb','下载单独盘发',prefix+'-hair.glb'),
          download(folder+'/styled.glb',skin?'下载带发肤色头模':'下载带发白模',prefix+'-styled.glb'),
          download(folder+'/hair.json','发型报告',prefix+'-hair.json')))
      }
      visible=await viewer.toggleBun('/portrait/'+path+folder+'/hair.glb')
      if(!dialog.open)return
      control.querySelector('span').textContent=visible?'隐藏盘发':'显示盘发'
      if(visible)await hideLibrary?.()
      status.textContent=visible?'可切换正脸、45° 和侧脸检查发型。静态盘发单独导出，不会写入 VaM 角色包。':'已隐藏盘发，保留当前表情和视角。'
    }
    return async()=>{if(visible)await toggleBun()}
  }
  async function stages(){
    const {stage,key,skin}=target
    const prefix='V'+stage
    status.textContent='HumanReconstruct 正在精修至 '+prefix+'，完成后先显示白模。'
    const report=await submit(path+key)
    if(!dialog.open)return
    const base='/portrait/'+path+key+'/'
    const links=div('portrait-actions')
    for(const [file,label] of [['white.glb','下载白模 GLB'],['skin.glb','下载肤色 GLB'],['report.json','精修报告']]){
      if(file==='skin.glb'&&!skin)continue
      links.append(download(key+'/'+file,label,prefix+'-'+file))
    }
    actions.replaceChildren(h('strong','',prefix),transfer(base+'white.glb',report),links)
    const views=await inspect(base+'white.glb',report)
    if(!views)return
    const switcher=div('choose')
    const note='拖动旋转，滚轮缩放。单张正面照无法验证侧脸深度。'
    let current='white'
    for(const [model,label] of [['white','白模'],['skin','肤色']]){
      if(model==='skin'&&!skin)continue
      const option=pressed(button(label,()=>task(async()=>{
        if(model===current)return
        status.textContent='正在载入'+label+'模型。'
        await dispose.switchModel(base+model+'.glb')
        if(!dialog.open)return
        current=model
        for(const child of switcher.children)pressed(child,child===option)
        status.textContent=prefix+' '+label+'。'+note
      })),model===current)
      switcher.append(option)
    }
    const cameras=cameraButtons()
    staticBun(views,key,prefix,skin)
    actions.insertBefore(button('面部精修',()=>retouch(base+current+'.glb',prefix+'-'+current),'SlidersHorizontal','primary'),links)
    actions.insertBefore(cameras,links)
    if(skin)actions.insertBefore(switcher,cameras)
    status.textContent=prefix+' 白模。先检查轮廓、五官和面部体积。'+note
    return {url:base+'white.glb',report}
  }
  async function detail(){
    status.textContent='HumanReconstruct 正在拟合五官、投射纹理并生成左右眼球。'
    const metrics=await submit(path+'detail')
    if(!dialog.open)return
    const url='/portrait/'+path+'portrait.glb'
    output('detail.glb','精修网格')
    actions.prepend(download('portrait.glb','下载带贴图 GLB'))
    const views=await inspect(url)
    if(!views)return
    let generated=false
    const panel=div('')
    panel.hidden=true
    views.before(panel)
    const cameras=cameraButtons()
    const hideBun=staticBun(views,'detail','portrait',true,async()=>{
      if(!panel.hidden)await toggleLibrary()
    })
    const hair=button('打开发型库',()=>task(toggleLibrary),'ScanFace','primary')
    async function toggleLibrary(){
      if(!generated){
        status.textContent='正在贴合发际线并加载五种发型。'
        await submit(path+'hair')
        if(!dialog.open)return
        generated=true
      }
      const visible=await dispose.toggleHair('/portrait/'+path+'hair.glb',panel,status)
      if(!dialog.open)return
      if(visible)await hideBun()
      views.style.height=visible?'44vh':''
      cameras.hidden=visible
      hair.querySelector('span').textContent=visible?'隐藏发型':'显示发型'
      status.textContent='发型库支持拖动旋转和滚轮缩放。角色拟合保留当前角色的发型。'
    }
    actions.prepend(button('面部精修',()=>retouch(url,'portrait'),'SlidersHorizontal','primary'),hair,button('动态梳理室',()=>launchSalon(url),'Brush','primary'),cameras)
    status.textContent='常规贴图预览。'+metrics.held_out+' 个留出点平均误差 '+metrics.held_out_before_px.toFixed(2)+' → '+metrics.held_out_after_px.toFixed(2)+' px。使用下方拟合按钮可同步贴图和虹膜参数。'
  }
  const local=attr(h('input'),{type:'file',accept:'.glb',hidden:'','aria-label':'本地人像 GLB'})
  const openLocal=button('预览本地人像 GLB',()=>local.click(),'Upload','secondary')
  local.onchange=()=>{
    const model=local.files[0]
    local.value=''
    if(!model)return
    task(async()=>{
      dialog.style.width='min(1120px,94vw)'
      tools.replaceChildren(openLocal,local)
      main.replaceChildren(tools,status,actions,workspace)
      actions.replaceChildren()
      status.textContent='正在浏览器中读取人像。'
      const views=await inspect(model)
      if(!views)return
      const cameras=div('choose')
      if(dispose.calibrated)cameras.append(button('原照角度',()=>dispose.view('photo')))
      for(const [angle,label] of [[0,'正面'],[-45,'左侧 45°'],[45,'右侧 45°'],[90,'侧脸']])
        cameras.append(button(label,()=>dispose.view(angle)))
      actions.prepend(cameras)
      status.textContent=model.name+' · 在本地读取。拖动旋转，滚轮缩放。切换灯光和材质可对比同一表情。'
    })
  }
  function marks(event){
    if(!path||!frame.isConnected||event.origin!==location.origin||event.source!==frame.contentWindow||event.data?.type!=='ahmr-marks')return
    task(async()=>{
      status.textContent='HumanReconstruct 正在精修鼻翼并检查网格，请稍候。'
      const {changed}=await submit(path+'refine',JSON.stringify(event.data.data))
      if(!dialog.open)return
      output(changed?'refined.glb':'baseline.glb',changed?'精修头模':null)
      status.textContent=changed?'精修完成。请对比调整前后，再决定是否拟合到当前角色。':'没有安全的改善，已保留原头模。'
      const views=div('')
      for(const [name,label] of [['before','调整前'],['after','调整后']]){
        const image=attr(h('img'),{src:'/portrait/'+path+name+'.png',alt:label})
        image.style.width='100%'
        views.append(div('',label,image))
      }
      Object.assign(views.style,{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'12px'})
      replaceViews(views)
    })
  }
  function discard(){
    if(path)submit(path+'delete').catch(()=>{})
  }
  window.addEventListener('message',marks)
  dialog.addEventListener('close',()=>{
    lifetime.abort()
    closeSalon?.()
    closeTransfer?.()
    closeRetouch?.()
    dispose?.()
    if(photoURL)URL.revokeObjectURL(photoURL)
    window.removeEventListener('message',marks)
    discard()
  },{once:true})
  main.append(status,file,info('照片仅在运行编辑器的主机处理。关闭窗口后清理任务，最长保留一小时。首次运行需下载约 2 GB 模型。'),run,toVam,info('照片转 VaM 会自动完成 GNM 建模和 V18 精修。G2F 女性基模从当前浏览器本地读取。'),transfer(),openLocal,local,
    button('面部精修 · 打开 GLB 或工程',()=>retouch(),'SlidersHorizontal','secondary'),
    button('动态梳理室 · 导入 GLB 和 DATA',()=>launchSalon(),'Brush','secondary'))
}
