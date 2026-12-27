// The globe centre can lie several mm above the visible aperture. Use the
// neutral inner/outer corners and the two pairs of lid landmarks per eye.
// Coordinates are in the same upright millimetre frame as the form brushes.
export function lidProfile(landmarks,local){
  if(!Array.isArray(landmarks)||landmarks.length!==68)return
  const points=landmarks.slice(36,48)
  if(!points.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))return
  const eyes=[]
  const clamp=x=>Math.min(1,Math.max(0,x))
  const smooth=x=>clamp(x)**2*(3-2*clamp(x))
  const mix=(a,b,t)=>a+(b-a)*t
  for(const offset of [0,6]){
    const [a,b,c,d,e,f]=points.slice(offset,offset+6).map(p=>local(p,0))
    const width=d[0]-a[0]
    if(width<12||width>50||!(a[0]<b[0]&&b[0]<c[0]&&c[0]<d[0]&&
      a[0]<f[0]&&f[0]<e[0]&&e[0]<d[0])||Math.min(b[1]-f[1],c[1]-e[1])<2)return
    eyes.push({a,b,c,d,e,f,width})
  }
  if(eyes[0].d[0]>=0||eyes[1].a[0]<=0)return
  function center(id,side){
    const {b,c,e,f}=eyes[1-side]
    const pair=id==='upperLid'?[b,c]:id==='lowerLid'?[e,f]:null
    if(pair)return pair[0].map((n,k)=>(n+pair[1][k])*.5)
  }
  function shift(x,y,z,upper,lower){
    const {a,b,c,d,e,f,width}=eyes[Number(x>0)]
    if(x<=a[0]||x>=d[0])return 0
    const t=clamp((x-b[0])/(c[0]-b[0])),u=clamp((x-f[0])/(e[0]-f[0]))
    const top=mix(b[1],c[1],t),bottom=mix(f[1],e[1],u)
    const arch=smooth(Math.min(x-a[0],d[0]-x)/(.33*width))
    // Taper into the crease, leaving the other rim and deeper sockets alone.
    const height=Math.max(2,(top-bottom)*.48)
    const falloff=(dy,dz)=>Math.exp(-.5*((dy/height)**2+(dz/8)**2))
    return arch*(upper*falloff(y-top,z-mix(b[2],c[2],t))+
      lower*falloff(y-bottom,z-mix(f[2],e[2],u)))
  }
  return {center,shift}
}
