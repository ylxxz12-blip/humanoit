// A browser can silently ignore <a download> in an embedded view. Keep the
// local result available until the user leaves this fit or switches files.
export function savePanel(panel){
  panel.innerHTML=`
    <div class="vf-row">
      <strong data-filename></strong>
      <button data-copy class="vf-main vf-end"></button>
      <button data-choose>选择保存位置</button>
      <a data-download>重新下载</a>
    </div>
    <p data-save-status aria-live="polite"></p>
    <p data-help></p>
    <img data-image hidden alt="正面、45 度和侧面的参考、Morph 回读和深度差">
    <textarea data-json hidden readonly spellcheck="false" aria-label="误差报告 JSON"></textarea>`
  const $=key=>panel.querySelector('[data-'+key+']')
  const link=$('download'),image=$('image'),json=$('json'),copy=$('copy'),choose=$('choose')
  let revision=0
  function clear(){
    revision++
    panel.hidden=true
    image.removeAttribute('src')
    image.hidden=json.hidden=true
    json.value=''
    if(link.hasAttribute('href'))URL.revokeObjectURL(link.href)
    link.removeAttribute('href')
    choose.onclick=copy.onclick=link.onclick=null
  }
  async function show(name,data,type){
    clear()
    const id=revision
    const tell=text=>{if(id===revision)$('save-status').textContent=text}
    const png=type==='image/png',text=type==='application/json'
    $('filename').textContent=name
    $('help').textContent=png?'可右键下方大图，选择「图片另存为」或「复制图片」。':
      text?'也可在下方选中全部文字，复制到本地文本文件并保存为 .json。':
      '也可右键「重新下载」选择「链接另存为」。请保留 .zip 扩展名。'
    link.hidden=copy.hidden=choose.hidden=true
    panel.hidden=false
    tell('正在准备文件…')
    panel.previousElementSibling.scrollIntoView({block:'start'})
    let blob
    try{
      blob=data instanceof Blob?data:png?await new Promise(resolve=>data.toBlob(resolve,type)):new Blob([data],{type})
      if(id!==revision)return
      if(!blob?.size)throw Error()
      link.href=URL.createObjectURL(blob)
    }catch{
      tell('文件生成失败。当前拟合结果仍在，请重试或截图。')
      return
    }
    link.download=name
    link.hidden=false
    if(png){
      image.src=link.href
      image.hidden=false
    }
    if(text){
      json.value=data
      json.hidden=false
    }
    copy.hidden=!png&&!text
    copy.textContent=png?'复制三视图':'复制报告'
    copy.onclick=async()=>{
      try{
        if(png)await navigator.clipboard.write([new ClipboardItem({[type]:blob})])
        else await navigator.clipboard.writeText(data)
        tell(png?'已复制整张三视图，可以直接粘贴。':'已复制误差报告。')
      }catch{
        if(id!==revision)return
        if(text){json.focus();json.select()}
        tell(png?'浏览器未允许复制，请右键下方图片另存或复制。':'已选中报告，请按 Ctrl+C 或 ⌘C 复制。')
      }
    }
    choose.hidden=typeof window.showSaveFilePicker!=='function'||window.self!==window.top
    choose.onclick=async()=>{
      try{
        const handle=await window.showSaveFilePicker({suggestedName:name,
          types:[{accept:{[type]:[name.slice(name.lastIndexOf('.'))]}}]})
        if(id!==revision)return
        const writer=await handle.createWritable()
        await writer.write(blob)
        await writer.close()
        tell('已写入所选文件「'+handle.name+'」。')
      }catch(e){
        tell(e.name==='AbortError'?'已取消另存，结果仍保留在本页。':'无法写入所选位置，请尝试重新下载或右键另存。')
      }
    }
    link.onclick=()=>tell('已请求浏览器下载，无法确认是否保存。请在关闭本页前检查文件。')
    link.click()
  }
  return {show,clear}
}
