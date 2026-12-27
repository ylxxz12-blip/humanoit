import {nativeSkin} from './native-skin.js'

self.onmessage=async({data})=>{
  try{
    const result=await nativeSkin(data,progress=>self.postMessage({progress}))
    self.postMessage({result},Object.values(result.maps).map(a=>a.buffer))
  }catch(error){self.postMessage({error:error.message})}
}
