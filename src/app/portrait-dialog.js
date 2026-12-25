import {attr,button,div,h,info} from './ui.js'

async function submit(path,body){
  const response=await fetch('/portrait/'+path,{method:'POST',headers:{'X-Portrait':'1'},body})
  const result=await response.json().catch(()=>null)
  if(!response.ok||!result)throw Error(result?.error||'请用 npm run dev 启动本地编辑器。')
  return result
}

export function portraitDialog(ctx,modal){
  const {main,dialog}=modal('照片建模 · GNM')
  const status=attr(info('选择一张清晰、无遮挡、表情自然的单人正面照。'),{role:'status'})
  const file=attr(h('input'),{type:'file',accept:'image/jpeg,image/png','aria-label':'正面照'})
  const frame=attr(h('iframe'),{title:'HumanReconstruct 精修',referrerpolicy:'no-referrer'})
  const actions=div('portrait-actions')
  let path,busy=false,dispose,photoURL
  let closeSalon
  async function launchSalon(url){
    const {openSalon}=await import('./portrait-salon.js')
    if(!dialog.open)return
    closeSalon?.()
    closeSalon=openSalon(dialog,url)
  }
  const run=button('生成中性头模',async()=>{
    const photo=file.files[0]
    if(!photo||photo.size>12*1024*1024){
      status.textContent='请选择 12 MB 以内的 JPG 或 PNG。'
      return
    }
    run.disabled=file.disabled=true
    status.textContent='GNM 正在建模，随后 Blender 会生成标注预览。首次下载模型可能需要几分钟。'
    try{
      const {id}=await submit('new',photo)
      path=id+'/'
      if(!dialog.open)return discard()
      dialog.style.width='min(1120px,94vw)'
      Object.assign(frame.style,{width:'100%',height:'64vh',border:'0'})
      photoURL=URL.createObjectURL(photo)
      frame.src='/portrait/'+path+'annotate.html#humanoit'
      main.replaceChildren(status,actions,frame)
      status.textContent='可直接自动拟合五官、生成贴图与眼球，或在下方手动标注 11 组点精修鼻翼。'
      output('baseline.glb','原头模')
      actions.prepend(button('五官拟合与照片贴图',detail,'ScanFace','primary'))
    }catch(error){
      run.disabled=file.disabled=false
      status.textContent=error.message
    }
  },'ScanFace','primary')
  function output(name,label){
    const url='/portrait/'+path+name
    const link=h('a','secondary','下载'+label)
    link.href=url
    link.download=name
    const fit=button('拟合到当前角色',async()=>{
      try{
        const response=await fetch(url)
        if(!response.ok)throw Error('模型已过期，请重新建模。')
        const scan=new File([await response.blob()],name,{type:'model/gltf-binary'})
        await ctx.customMesh(scan,false,'head')
      }catch(error){status.textContent=error.message}
    },'ScanLine','primary')
    const params=h('a','secondary','保存 GNM 参数')
    params.href='/portrait/'+path+'parameters.npz'
    params.download='gnm-parameters.npz'
    actions.replaceChildren(link)
    if(ctx.s.engine==='epic')actions.append(fit)
    else actions.append(info('请使用 MetaHuman 身体进行头部拟合。'))
    actions.append(params)
    Object.assign(actions.style,{display:'flex',alignItems:'center',gap:'16px',flexWrap:'wrap',marginBottom:'12px'})
  }
  async function detail(){
    if(busy)return
    busy=true
    status.textContent='HumanReconstruct 正在拟合五官、投射纹理并生成左右眼球。'
    try{
      const metrics=await submit(path+'detail')
      if(!dialog.open)return
      const url='/portrait/'+path+'portrait.glb'
      output('detail.glb','精修网格')
      actions.prepend(attr(h('a','primary','下载带贴图 GLB'),{href:url,download:'portrait.glb'}))
      const views=div('')
      const photo=attr(h('img'),{src:photoURL,alt:'参考照片'})
      Object.assign(photo.style,{width:'100%',height:'100%',objectFit:'contain'})
      Object.assign(views.style,{display:'grid',gridTemplateColumns:'1fr 1fr',height:'56vh',gridTemplateRows:'100%',background:'#20232a'})
      views.append(photo)
      frame.replaceWith(views)
      const {preview}=await import('./portrait-preview.js')
      if(!dialog.open)return
      dispose=await preview(views,url)
      if(!dialog.open)return dispose()
      let generated=false
      const panel=div('')
      views.before(panel)
      const hair=button('打开发型库',async()=>{
        if(busy)return
        busy=hair.disabled=true
        try{
          if(!generated){
            status.textContent='正在贴合发际线并加载五种发型。'
            await submit(path+'hair')
            if(!dialog.open)return
            generated=true
            views.style.height='44vh'
          }
          const visible=await dispose.toggleHair('/portrait/'+path+'hair.glb',panel,status)
          hair.textContent=visible?'隐藏发型':'显示发型'
          status.textContent='发型库支持拖动旋转和滚轮缩放。下载会保留当前设置，角色拟合只使用头部几何。'
        }catch(error){status.textContent=error.message}
        finally{busy=hair.disabled=false}
      },'ScanFace','primary')
      actions.prepend(hair,button('动态梳理室',()=>launchSalon(url),'Brush','primary'))
      status.textContent='拖动旋转，滚轮缩放。'+metrics.held_out+' 个留出点平均误差 '+metrics.held_out_before_px.toFixed(2)+' → '+metrics.held_out_after_px.toFixed(2)+' px。角色拟合仅使用几何，照片材质和眼球保存在带贴图 GLB 中。'
    }catch(error){status.textContent=error.message}
    finally{busy=false}
  }
  async function marks(event){
    if(!path||busy||event.origin!==location.origin||event.source!==frame.contentWindow||event.data?.type!=='ahmr-marks')return
    busy=true
    status.textContent='HumanReconstruct 正在精修鼻翼并检查网格，请稍候。'
    try{
      const {changed}=await submit(path+'refine',JSON.stringify(event.data.data))
      output(changed?'refined.glb':'baseline.glb',changed?'精修头模':'原头模')
      status.textContent=changed?'精修完成。请对比调整前后，再决定是否拟合到当前角色。':'没有安全的改善，已保留原头模。'
      const views=div('')
      for(const [name,label] of [['before','调整前'],['after','调整后']]){
        const image=attr(h('img'),{src:'/portrait/'+path+name+'.png',alt:label})
        image.style.width='100%'
        views.append(div('',label,image))
      }
      Object.assign(views.style,{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'12px'})
      frame.replaceWith(views)
    }catch(error){status.textContent=error.message}
    finally{busy=false}
  }
  function discard(){
    if(path)submit(path+'delete').catch(()=>{})
  }
  window.addEventListener('message',marks)
  dialog.addEventListener('close',()=>{
    closeSalon?.()
    dispose?.()
    if(photoURL)URL.revokeObjectURL(photoURL)
    window.removeEventListener('message',marks)
    discard()
  },{once:true})
  main.append(status,file,info('照片仅在运行编辑器的主机处理。关闭窗口后清理任务，最长保留一小时。首次运行需下载约 2 GB 模型。'),run,button('动态梳理室 · 导入 GLB 和 DATA',()=>launchSalon(),'Brush','secondary'))
}
