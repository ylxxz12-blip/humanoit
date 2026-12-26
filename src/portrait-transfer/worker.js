import {transfer} from './review.js'
import {transferSkin} from './skin.js'

self.onmessage=async({data})=>{
  const notify=progress=>self.postMessage({progress})
  try{
    const output=transfer(data,notify)
    output.report.skinRequested=data.skinSize>0
    try{await transferSkin(data,output,notify)}
    catch(e){output.report.skinError=e.message||'皮肤贴图烘焙失败。'}
    self.postMessage({output})
  }catch(e){
    self.postMessage({error:e.message||'拟合失败，请检查模型与定位点。'})
  }
}
