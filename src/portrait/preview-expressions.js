// Exporters use different names for the face. Some keys belong to the
// globes only, so inspect the complete model and prefer the skin's defaults.
const controls=new Set(['Focus','Side','LookLeft','LookRight','Smile','Ease'])
export function portraitWeights(root){
  const values={}
  root.traverse(obj=>{
    if(!obj.morphTargetDictionary||!obj.morphTargetInfluences)return
    const skin=/^(skin|portrait|gnm)$/i.test(obj.name)
    for(const [key,index] of Object.entries(obj.morphTargetDictionary)){
      if(!skin&&Object.hasOwn(values,key))continue
      const value=obj.morphTargetInfluences[index]
      if(Number.isFinite(value)&&controls.has(key))values[key]=value
    }
  })
  return values
}

export function expressPortrait(root,weights){
  root.traverse(obj=>{
    if(!obj.morphTargetDictionary||!obj.morphTargetInfluences)return
    for(const [name,value] of Object.entries(weights)){
      const index=obj.morphTargetDictionary[name]
      if(Number.isInteger(index)&&Number.isFinite(value))obj.morphTargetInfluences[index]=value
    }
  })
}
