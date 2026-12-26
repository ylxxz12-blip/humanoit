// Only these fixed, cumulative targets may be requested from the local editor.
export const portraitStages=Array.from({length:11},(_,i)=>{
  const stage=i+8
  return {stage,key:'refine-v'+stage,skin:stage>=15}
})
