import * as THREE from 'three'

// Match the directions of the Front V3 softboxes in Y-up, +Z forward space.
// Reflected cards supply the frontal catch lights.
export function previewLights(renderer){
  const base=new THREE.Group(),studio=new THREE.Group(),soft=new THREE.Group()
  function light(group,color,power,x,y,z){
    const lamp=new THREE.DirectionalLight(color,power)
    lamp.position.set(x,y,z)
    group.add(lamp)
    return lamp
  }
  light(base,0xfff6ed,1.9,-1,2,3)
  light(base,0xffedd8,1.9,2,2,-2)
  base.add(new THREE.HemisphereLight(0xfffafa,0xd9dcf7,1.48))

  const key=light(studio,0xfff7f4,1.65,.36,.44,.565)
  light(studio,0xe4eeff,.79,-.42,.135,.395)
  light(studio,0xffe0cc,1.06,-.37,.32,-.30)
  light(studio,0xfff3ea,.73,.2,.375,-.225)
  light(studio,0xffdfc4,.55,-.19,.115,-.275)
  studio.add(new THREE.HemisphereLight(0xfffafa,0xffe9df,1.12))
  // Local lights preserve falloff from the forehead to the neck. Keep
  // the shadows soft enough for a close-up without darkening every lash.
  const main=new THREE.SpotLight(0xfffbf7,.81,0,.48,.5)
  main.position.set(-.19,.326,.58)
  main.target.position.set(0,-.03,.065)
  soft.add(main,main.target)
  function bounce(color,power,x,y,z){
    const bulb=new THREE.PointLight(color,power)
    bulb.position.set(x,y,z)
    soft.add(bulb)
  }
  bounce(0xfcfbff,.181,.32,.124,.43)
  bounce(0xfff8f3,.114,-.52,-.03,.13)
  bounce(0xffeddf,.158,.24,.27,-.39)
  bounce(0xe3edff,.072,-.28,.05,-.28)
  bounce(0xfff6f2,.117,.035,-.34,.71)
  soft.add(new THREE.HemisphereLight(0xf9fcff,0xf1e7df,.68))
  for(const lamp of [key,main]){
    lamp.castShadow=true
    // Portrait exports use metres. Keep the shadow volume tight around the bust.
    Object.assign(lamp.shadow.camera,{near:.24,far:1.25})
    if(lamp===key)Object.assign(lamp.shadow.camera,{left:-.26,right:.26,top:.26,bottom:-.26})
    lamp.shadow.camera.updateProjectionMatrix()
    lamp.shadow.mapSize.set(512,512)
    Object.assign(lamp.shadow,{radius:8,blurSamples:12,bias:-.00035,normalBias:.0007,intensity:.79})
  }
  renderer.shadowMap.type=THREE.VSMShadowMap
  const positions=soft.children.filter(o=>o.isPointLight||o.isSpotLight).map(l=>[l,l.position.x])
  return {
    base,studio,soft,
    show(mode){
      base.visible=mode==='base'
      studio.visible=mode==='studio'
      soft.visible=mode==='soft'||mode==='soft-right'||mode==='clay'
      for(const [lamp,x] of positions)lamp.position.x=mode==='soft-right'?-x:x
      renderer.shadowMap.enabled=!base.visible
    },
    dispose(){key.shadow.dispose();main.shadow.dispose()}
  }
}

const glint=`
  // On centred globes, use a smooth tear film spanning the corneal bulge.
  vec3 film=normalize(portraitRadius);
  vec3 cardRay=inverseTransformDirection(reflect(-geometryViewDir,film),viewMatrix);
  float keyCard=1.0-smoothstep(.022,.100,distance(cardRay,normalize(vec3(-.14,-.40,.91))));
  float fillCard=1.0-smoothstep(.012,.054,distance(cardRay,normalize(vec3(.19,-.38,.91))));
  float edgeCard=1.0-smoothstep(.020,.081,distance(cardRay,normalize(vec3(.70,-.24,.67))));
  float oblique=smoothstep(.28,.62,abs(inverseTransformDirection(geometryViewDir,viewMatrix).x));
  outgoingLight+=vec3(.96,.98,1.)*(1.1*keyCard+.42*fillCard+.4*edgeCard*oblique);
`

// The two spare channels in HumanReconstruct's clearcoat texture carry
// scatter and cheek film. Older portraits still use their own PBR textures.
const skin=`
  float scatter=.10;
  #ifdef PORTRAIT_OPTICS
    vec2 tissue=texture2D(clearcoatMap,vClearcoatMapUv).gb*portraitRegionGain;
    scatter=tissue.x;
  #endif
  // A small, mip-filtered component approximates colour diffusion. Preserve
  // vertex occlusion and the albedo's low-frequency pigmentation.
  vec3 softer=texture2D(map,vMapUv,2.6).rgb;
  diffuseColor.rgb=mix(diffuseColor.rgb,softer*diffuse,clamp(scatter*3.0,0.,.45));
`
const response=`
  normal=normalize(mix(normal,nonPerturbedNormal,min(.65,scatter*5.5)));
  roughnessFactor=clamp(roughnessFactor,.46,.86);
`
const film=`
  #ifdef PORTRAIT_OPTICS
    // The source uses broad area lights. Broaden the lobe for realtime
    // point lights to avoid hard pin reflections on cheeks and lips.
    material.clearcoat=clamp(material.clearcoat*.58+tissue.y*.19,0.,1.);
    material.clearcoatRoughness=max(material.clearcoatRoughness,.35);
  #endif
  // Approximate warm bounce as the surface turns away from the viewer.
  float falloff=1.-max(0.,dot(normal,normalize(vViewPosition)));
  totalEmissiveRadiance+=diffuseColor.rgb*vec3(.62,.33,.23)*scatter*falloff;
`

export function portraitPart(mesh,material){
  const name=mesh.name
  if(/^(?:eye(?:ball)?|cornea)[._-]?[lr]?$/i.test(name)||/^(?:eyes?$|cornea)/i.test(material.name))return 'eye'
  if(/^(?:lipcontact|labialmucosa|mucosa)/i.test(name)||/^inner lip/i.test(material.name))return 'contact'
  if(/^(?:waterline|tearline)/i.test(name))return 'tear'
  if(/^(?:hair|brows?|(?:upper|lower)?lashes)/i.test(name))return 'fiber'
  if(/^(?:portrait|skin|gnm)$/i.test(name)||/^skin\b/i.test(material.name))return 'skin'
}

function surface(source,part,geometry){
  if(!source.isMeshStandardMaterial||!part||part==='skin'&&!source.map)return source
  const m=source.clone()
  if(part==='eye'){
    m.roughness=.31
    if(m.isMeshPhysicalMaterial)m.specularIntensity=.09
    if(!geometry.boundingSphere)geometry.computeBoundingSphere()
    const sphere=geometry.boundingSphere
    const centered=sphere.center.length()<sphere.radius*.15
    if(centered)m.defines={...m.defines,CENTERED_GLOBE:1}
    m.onBeforeCompile=shader=>{
      const varying='varying vec3 portraitRadius;\n'
      shader.vertexShader=varying+shader.vertexShader.replace('#include <project_vertex>',`
        #include <project_vertex>
        #ifdef CENTERED_GLOBE
          portraitRadius=mat3(modelViewMatrix)*transformed;
        #else
          portraitRadius=transformedNormal;
        #endif
      `)
      shader.fragmentShader=varying+shader.fragmentShader
        .replace('#include <lights_physical_fragment>',`
          #include <lights_physical_fragment>
          #ifndef USE_SPECULAR
            material.specularColor*=.09;
          #endif
        `)
        .replace('#include <opaque_fragment>',glint+'\n#include <opaque_fragment>')
    }
  }else if(part==='skin'){
    const packed=m.isMeshPhysicalMaterial&&m.clearcoatMap&&m.clearcoat>0&&
      m.userData.portraitOptics==='lip-scatter-cheek-specular-v1'
    // Front V3 materials with calibrated regional gains already specify the
    // intended normal strength, including Three's tangent-space Y convention.
    const gains=packed&&m.userData.regionCoefficients
    const calibrated=gains&&[gains.scatter,gains.cheek].every(x=>Number.isFinite(x)&&x>=0&&x<=2)
    if(m.normalMap&&!calibrated)m.normalScale.multiplyScalar(.78)
    if(packed)m.defines={...m.defines,PORTRAIT_OPTICS:1}
    m.onBeforeCompile=shader=>{
      if(packed){
        shader.uniforms.portraitRegionGain={value:calibrated?
          new THREE.Vector2(gains.scatter,gains.cheek):new THREE.Vector2(1,1)}
        shader.fragmentShader='uniform vec2 portraitRegionGain;\n'+shader.fragmentShader
      }
      shader.fragmentShader=shader.fragmentShader
        .replace('#include <map_fragment>','#include <map_fragment>\n'+skin)
        .replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\n'+response)
        .replace('#include <lights_physical_fragment>','#include <lights_physical_fragment>\n'+film)
    }
  }else if(part==='contact'){
    m.emissive.setRGB(.034,.0025,.002)
    m.roughness=.77
  }else if(part==='tear'){
    m.roughness=.2
    if(m.isMeshPhysicalMaterial)m.specularIntensity=.32
  }else if(part==='fiber'){
    m.roughness=Math.max(m.roughness,.56)
    if(m.isMeshPhysicalMaterial)m.specularIntensity=.17
  }
  return m
}

// Keep source materials and the model intact for side-by-side verification.
// Clones share textures with their originals. The GLB owner releases them.
export function previewSurfaces(root){
  const changes=[],copies=new Set()
  const clay=new THREE.MeshStandardMaterial({color:0xdedbd6,roughness:.85})
  root.traverse(mesh=>{
    if(!mesh.isMesh)return
    const {material,castShadow,receiveShadow,visible}=mesh
    const convert=m=>{
      const copy=surface(m,portraitPart(mesh,m),mesh.geometry)
      if(copy!==m)copies.add(copy)
      return copy
    }
    const lit=Array.isArray(material)?material.map(convert):convert(material)
    const shadow=!/^(?:brows?|(?:upper|lower)?lashes|waterline|tearline)/i.test(mesh.name)
    const accessory=['fiber','tear'].includes(portraitPart(mesh,[material].flat()[0]))
    changes.push(mode=>{
      mesh.visible=visible&&!(mode==='clay'&&accessory)
      mesh.material=mode==='clay'?clay:mode==='base'?material:lit
      mesh.castShadow=mode==='base'?castShadow:shadow
      mesh.receiveShadow=mode==='base'?receiveShadow:shadow
    })
  })
  return {
    show(mode){for(const apply of changes)apply(mode)},
    dispose(){
      for(const apply of changes)apply('base')
      clay.dispose()
      for(const copy of copies)copy.dispose()
    }
  }
}
