// The studio: analytic softboxes instead of an environment map (so the lights can move every sub-frame), moods, the seamless backdrop.
import * as THREE from "three";
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
// The number of soft lights that reflections show: key, overhead, back right, back left, and the strip that travels (apply).
const NB = 5;
/* The shader values that every lit material shares. Studio.apply() changes them in place, so all materials follow at once. */
export const S = {
  uEnvTop: { value: V3() }, uEnvBot: { value: V3() }, uEnvFloor: { value: V3() },
  uBoxN: { value: Array.from({ length: NB }, () => V3(0, 1, 0)) }, uBoxR: { value: Array.from({ length: NB }, () => V3(1, 0, 0)) },
  uBoxU: { value: Array.from({ length: NB }, () => V3(0, 0, 1)) }, uBoxC: { value: Array.from({ length: NB }, () => V3()) },
  uBoxS: { value: Array.from({ length: NB }, () => new THREE.Vector2(1, 1)) }, uLook: { value: V3() }, uSpan: { value: 10 }, uFall: { value: new THREE.Vector4(0, 0, 0, 10) }, uJit: { value: 0 },
};
export const STUDIO_GLSL = /* glsl */`
#ifndef STUDIO_DONE
#define STUDIO_DONE
uniform vec3 uEnvTop, uEnvBot, uEnvFloor, uLook; uniform float uSpan, uJit; uniform vec4 uFall;
uniform vec3 uBoxN[${NB}], uBoxR[${NB}], uBoxU[${NB}], uBoxC[${NB}]; uniform vec2 uBoxS[${NB}];
vec3 studio( vec3 d, float rough ) {
  vec3 c = mix( uEnvBot, uEnvTop, smoothstep( -0.1, 0.95, d.y ) );
  c = mix( uEnvFloor, c, smoothstep( -0.18 - 0.6 * rough, 0.04 + 0.6 * rough, d.y ) );
  float e = 0.035 + 1.15 * rough;
  for ( int i = 0; i < ${NB}; i ++ ) {
    float k = dot( d, uBoxN[ i ] );
    if ( k <= 0.02 ) continue;
    vec2 p = vec2( dot( d, uBoxR[ i ] ), dot( d, uBoxU[ i ] ) ) / k, h = uBoxS[ i ];
    vec2 a = 1.0 - smoothstep( h - e, h + e, abs( p ) );
    float n = ( h.x * h.y ) / ( ( h.x + e * 0.5 ) * ( h.y + e * 0.5 ) );
    float g = 1.0 - 0.32 * dot( p / ( h + e ), p / ( h + e ) );
    c += uBoxC[ i ] * ( a.x * a.y * n * max( g, 0.0 ) * smoothstep( 0.02, 0.3, k ) );
  }
  return c;
}
/* the room has a size: the same reflection sits elsewhere on an object that stands elsewhere */
vec3 studioAt( vec3 wp, vec3 d, float rough ) { return studio( normalize( d + ( wp - uLook ) / uSpan ), rough ); }
#endif
`;
// every lit material of three reflects the studio, also those the scenes make themselves
THREE.ShaderChunk.lights_pars_begin = STUDIO_GLSL + THREE.ShaderChunk.lights_pars_begin;
THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replaceAll("interleavedGradientNoise( gl_FragCoord.xy ) * PI2", "( interleavedGradientNoise( gl_FragCoord.xy ) + uJit ) * PI2").replaceAll("vec2 radius = shadowRadius * texelSize;", "vec2 radius = shadowRadius * texelSize * ( 0.45 + 0.85 * fract( uJit * 5.13 + 0.2 ) );");
THREE.ShaderChunk.lights_fragment_maps = /* glsl */`
#if defined( RE_IndirectDiffuse ) && defined( STANDARD )
  vec3 stWp = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz; vec3 stF = ( stWp - uFall.xyz ) / uFall.w;
  reflectedLight.directDiffuse *= 0.56 + 0.58 * exp( - dot( stF, stF ) ); /* the lamp is near: its light falls off across the object */
  iblIrradiance += PI * 0.34 * studio( inverseTransformDirection( geometryNormal, viewMatrix ), 1.0 );
#endif
#if defined( RE_IndirectSpecular ) && defined( STANDARD )
  float stG = length( fwidth( geometryNormal ) ), stQ = 1.0 / ( 1.0 + 5.0 * stG ), stRo = min( 1.0, material.roughness + stG ); /* an edge thinner than a pixel reflects the room's average, not one glint */
  reflectedLight.directSpecular *= 0.45 * stQ * stQ;
  vec3 stR = reflect( - geometryViewDir, geometryNormal );
  stR = normalize( mix( stR, geometryNormal, stRo * stRo ) );
  radiance += studioAt( stWp, inverseTransformDirection( stR, viewMatrix ), stRo ) * stQ;
  radiance += 0.2 * metalnessFactor * studio( inverseTransformDirection( normalize( geometryNormal + vec3( 0.0, 0.35, 0.0 ) ), viewMatrix ), 1.0 ); /* metal has no diffuse part: without this it goes black when it turns away from the boxes */
  #ifdef USE_CLEARCOAT
    clearcoatSpecularDirect *= 0.45 * stQ * stQ;
    clearcoatRadiance += studioAt( stWp, inverseTransformDirection( reflect( - geometryViewDir, geometryClearcoatNormal ), viewMatrix ), min( 1.0, material.clearcoatRoughness + stG ) ) * stQ;
  #endif
#endif
`;
// For every material of this page. A material with an onBeforeCompile of its own would not get the values in S.
THREE.Material.prototype.onBeforeCompile = function (s) { Object.assign(s.uniforms, S); };
THREE.Material.prototype.customProgramCacheKey = function () { return "studio1"; };

/* ------------------------------------------------------------ moods: colours are sRGB hex; everything can be mixed */
const C = (h) => new THREE.Color(h);
const M = (o) => ({ base: 0.09, glow: 0.8, ...o, top: C(o.top), bottom: C(o.bottom), key: C(o.key), fill: C(o.fill), rim: C(o.rim), floor: C(o.floor || o.bottom) });
export const MOODS = {
  //        backdrop up, the light thrown on it, floor                     lights
  open:    M({ top: "#010a06", bottom: "#136b43", floor: "#0c4a2f", key: "#f4fff8", fill: "#58d992", rim: "#c4ffdc", ambient: 0.5, gloss: 1.0, exposure: 1.1, gobo: 0.22 }),
  day1:    M({ top: "#052630", bottom: "#4fa9ad", floor: "#2c7f85", key: "#fff4e4", fill: "#9fe0e6", rim: "#ecffff", ambient: 0.62, gloss: 0.8, exposure: 1.1, gobo: 0.34 }),
  later:   M({ top: "#2b0f06", bottom: "#cf8136", floor: "#8f4c1e", key: "#fff0da", fill: "#ffbd78", rim: "#ffe4b8", ambient: 0.55, gloss: 0.85, exposure: 1.1, gobo: 0.34 }),
  rank:    M({ top: "#02071d", bottom: "#2f5fcb", floor: "#17368a", key: "#f6f8ff", fill: "#86a9ff", rim: "#d4e2ff", ambient: 0.5, gloss: 1.0, exposure: 1.1, gobo: 0.26 }),
  tension: M({ top: "#0d0103", bottom: "#971a24", floor: "#560c13", key: "#fff0ea", fill: "#ff6a5c", rim: "#ffb9a8", ambient: 0.45, gloss: 1.0, exposure: 1.1, gobo: 0.2 }),
  resolve: M({ base: 0.55, glow: 0.42, top: "#dde1dd", bottom: "#f1efe9", floor: "#e9e7e0", key: "#fffdf8", fill: "#ffffff", rim: "#ffffff", ambient: 0.95, gloss: 0.3, exposure: 1.0, gobo: 0.1 }),
  finale:  M({ top: "#020d08", bottom: "#16804b", floor: "#0e5633", key: "#f8fff9", fill: "#6ff0a8", rim: "#ccffe2", ambient: 0.5, gloss: 1.0, exposure: 1.1, gobo: 0.3 }),
};
export function mood(m) { return typeof m === "string" ? MOODS[m] || MOODS.open : m && m.top ? m : MOODS.open; }
export function mixMood(a, b, k) {
  a = mood(a); b = mood(b); k = Math.min(1, Math.max(0, k)); const o = {};
  for (const n of Object.keys(a)) o[n] = a[n].isColor ? a[n].clone().lerp(b[n], k) : a[n] + (b[n] - a[n]) * k;
  return o;
}

/* ------------------------------------------------------------ the light of one sub-frame */
const t1 = V3(), t2 = V3(), UP = V3(0, 1, 0);
/* Sets soft light i: dir = where it hangs, seen from the subject; size = half its width and half its height, as tangents of the
   angle; gain = strength; roll = turned in its own plane, in radians. */
function box(i, dir, size, color, gain, roll = 0) {
  const n = S.uBoxN.value[i].copy(dir).normalize();
  t1.crossVectors(Math.abs(n.y) > 0.95 ? t2.set(0, 0, 1) : UP, n).normalize(); t2.crossVectors(n, t1);
  const c = Math.cos(roll), s = Math.sin(roll);
  S.uBoxR.value[i].copy(t1).multiplyScalar(c).addScaledVector(t2, s);
  S.uBoxU.value[i].copy(t2).multiplyScalar(c).addScaledVector(t1, -s);
  S.uBoxS.value[i].set(size[0], size[1]); S.uBoxC.value[i].set(color.r, color.g, color.b).multiplyScalar(gain);
}
export class Studio {
  constructor(scene) {
    this.key = new THREE.DirectionalLight(0xffffff, 2.4); this.key.castShadow = true; this.key.shadow.mapSize.set(2048, 2048); this.key.shadow.radius = 3.5; this.key.shadow.bias = -0.0006;
    this.rim = new THREE.DirectionalLight(0xffffff, 1); this.sky = new THREE.DirectionalLight(0xffffff, 1); this.sky.castShadow = true; this.sky.shadow.mapSize.set(1024, 1024); this.sky.shadow.radius = 5; this.sky.shadow.bias = -0.001;
    scene.add(this.sky, this.sky.target, this.key, this.key.target, this.rim, this.rim.target);
    this.makeCyc(scene);
  }
  /* The backdrop in one piece: a round floor (radius 26), a curved corner (12) and a wall (60 high), in units of 10 cm. Its shader
     draws the light on the wall, the shadows, the glow of the phones and the mirror picture in the floor. */
  makeCyc(scene) {
    const R0 = 26, CR = 12, H = 60, prof = [];
    for (let i = 0; i <= 10; i++) prof.push(new THREE.Vector2(Math.max(0.0001, (R0 * i) / 10), 0));
    for (let i = 1; i <= 16; i++) { const a = (i / 16) * Math.PI / 2; prof.push(new THREE.Vector2(R0 + CR * Math.sin(a), CR * (1 - Math.cos(a)))); }
    prof.push(new THREE.Vector2(R0 + CR, H));
    const g = new THREE.LatheGeometry(prof, 72);
    this.cycU = { ...THREE.UniformsUtils.merge([THREE.UniformsLib.lights, THREE.UniformsLib.fog]), ...S,
      cTop: { value: C("#000") }, cBot: { value: C("#000") }, cFloor: { value: C("#000") }, uAmb: { value: 0.5 }, uKeyC: { value: C("#fff") }, uPool: { value: V3() }, uPoolR: { value: 8 }, uPoolK: { value: 1 },
      uGloss: { value: 1 }, uFloorK: { value: 1 }, tRefl: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uViewFwd: { value: V3(0, 0, -1) }, uGlowP: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) }, uGlowC: { value: Array.from({ length: 8 }, () => V3()) }, uShade: { value: 1 }, uSky: { value: V3(2, 0.8, 0.1) }, uGobo: { value: 0.3 }, uGoboX: { value: 0 }, uBase: { value: 0.1 }, uGlowK: { value: 0.8 } };
    this.cycMat = new THREE.ShaderMaterial({ lights: true, side: THREE.DoubleSide, uniforms: this.cycU, vertexShader: /* glsl */`
      #include <common>
      #include <shadowmap_pars_vertex>
      varying vec3 vW;
      void main(){
        #include <beginnormal_vertex>
        #include <defaultnormal_vertex>
        #include <begin_vertex>
        #include <project_vertex>
        #include <worldpos_vertex>
        #include <shadowmap_vertex>
        vW = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
      }`, fragmentShader: /* glsl */`
      #include <common>
      #include <bsdfs>
      #include <lights_pars_begin>
      #include <shadowmap_pars_fragment>
      #include <shadowmask_pars_fragment>
      uniform vec3 cTop, cBot, cFloor, uKeyC, uPool, uViewFwd; uniform float uAmb, uPoolR, uPoolK, uGloss, uFloorK, uShade; uniform sampler2D tRefl; uniform vec2 uRes; uniform vec3 uSky; uniform vec4 uGlowP[8]; uniform vec3 uGlowC[8]; uniform float uGobo, uGoboX, uBase, uGlowK;
      varying vec3 vW;
      vec3 wall( vec3 d ) { /* the backdrop as seen in direction d: light thrown on it behind the subject, dark to the top and the sides, two soft slanted beams */
        vec2 fw = normalize( uViewFwd.xz + vec2( 1e-5 ) ), dd = normalize( d.xz + vec2( 1e-5 ) );
        float az = atan( fw.x * dd.y - fw.y * dd.x, dot( fw, dd ) ), y = d.y - uViewFwd.y * 0.35;
        float h = smoothstep( -0.05, 0.5, d.y );
        float g = exp( - az * az * 6.5 ) * exp( - pow( max( y + 0.02, 0.0 ) * 3.1, 2.0 ) );
        float s = az * 0.86 - y * 0.62 - uGoboX, b = exp( - pow( s / 0.085, 4.0 ) ) + 0.6 * exp( - pow( ( s - 0.215 ) / 0.05, 4.0 ) );
        b *= smoothstep( -0.12, 0.12, y ) * exp( - az * az * 2.0 );
        return mix( cBot * uBase, cTop, h ) + cBot * ( g * uGlowK * uPoolK + b * uGobo * ( 0.35 + 0.65 * g ) );
      }
      #if NUM_DIR_LIGHT_SHADOWS > 1
      float skyOpen() { /* how much of the overhead light a point of the floor sees: rays in a cone against the height map of the overhead lamp */
        vec4 c = vDirectionalShadowCoord[ 0 ]; float s = 0.0, n0 = interleavedGradientNoise( gl_FragCoord.xy ), ph = ( n0 + uJit ) * PI2, n1 = fract( n0 * 7.13 + uJit * 3.1 );
        for ( int i = 0; i < 14; i ++ ) { float k = ( float( i ) + 0.5 ) / 14.0, a = float( i ) * 2.39996323 + ph, h = uSky.x * pow( fract( float( i ) * 0.618034 + n1 ), 1.6 ) + 0.004 * uSky.x; vec2 uv = c.xy + vec2( cos( a ), sin( a ) ) * ( uSky.y * sqrt( k ) * h * uSky.z ); s += texture( directionalShadowMap[ 0 ], vec3( uv, c.z - h / 66.0 - 0.0002 ) ); }
        return s / 14.0; }
      #endif
      void main(){
        vec3 V = normalize( vW - cameraPosition );
        float f = 1.0 - smoothstep( 0.0, 5.0, vW.y );
        float sh = 1.0, sk = 1.0;
        #if NUM_DIR_LIGHT_SHADOWS > 1
          if ( vW.y < 0.5 ) { DirectionalLightShadow dl = directionalLightShadows[ 1 ]; sh = getShadow( directionalShadowMap[ 1 ], dl.shadowMapSize, 1.0, dl.shadowBias, dl.shadowRadius, vDirectionalShadowCoord[ 1 ] ); sk = skyOpen(); }
        #endif
        vec2 q = vW.xz - uPool.xz;
        float pool = exp( - dot( q, q ) / ( uPoolR * uPoolR ) );
        float ao = 1.0;
        float wide = exp( - dot( q, q ) / ( uPoolR * uPoolR * 7.0 ) );
        vec3 fl = cFloor * ( uAmb * 0.22 + 0.42 * uAmb * wide + uKeyC * uPoolK * ( 1.15 * pool + 0.22 * wide ) * mix( 1.0 - 0.9 * uShade, 1.0, sh ) );
        fl *= mix( 1.0 - 0.82 * uShade, 1.0, sk );
        for ( int i = 0; i < 8; i ++ ) { if ( uGlowP[ i ].w <= 0.0 ) continue; vec3 dv = uGlowP[ i ].xyz - vW; float r2 = dot( dv, dv ) / ( uGlowP[ i ].w * uGlowP[ i ].w ); fl += ( cFloor + 0.06 ) * uGlowC[ i ] * ( 0.5 / ( 0.35 + r2 * r2 * 0.6 + r2 ) ); }
        vec3 w = wall( V );
        float dist = length( vW.xz - cameraPosition.xz );
        vec2 uv = gl_FragCoord.xy / uRes; uv.x = 1.0 - uv.x;
        vec2 px = 1.4 / uRes;
        vec4 r = 0.25 * ( texture2D( tRefl, uv + px * vec2( 0.5, 1.5 ) ) + texture2D( tRefl, uv + px * vec2( -1.5, 0.5 ) ) + texture2D( tRefl, uv + px * vec2( 1.5, -0.5 ) ) + texture2D( tRefl, uv + px * vec2( -0.5, -1.5 ) ) );
        vec3 refl = r.rgb + wall( reflect( V, vec3( 0.0, 1.0, 0.0 ) ) ) * ( 1.0 - r.a );
        refl *= mix( 1.0 - 0.4 * uShade, 1.0, sk );
        float fr = uGloss * ( 0.07 + 0.75 * pow( 1.0 - abs( V.y ), 3.5 ) );
        fl = mix( fl, refl, clamp( fr, 0.0, 0.85 ) );
        vec3 col = mix( w, fl, f * exp( - max( 0.0, dist - 6.0 ) * 0.045 ) * uFloorK );
        gl_FragColor = vec4( max( col, 0.0 ), 1.0 );
      }` });
    this.cyc = new THREE.Mesh(g, this.cycMat); this.cyc.receiveShadow = true; this.cyc.frustumCulled = false; scene.add(this.cyc);
  }
  /* p: the light of the frame (f.light), cam: {pos, look}, j: [x, y] in the unit disc, the place on the lamp */
  apply(p, cam, j, j2 = j) {
    const u0 = this.cycU, m = mood(p.mood), bg = p.bg || [], top = bg[0] ? C(bg[0]) : m.top, bot = bg[1] ? C(bg[1]) : m.bottom, flo = p.floorColor ? C(p.floorColor) : bg[1] ? C(bg[1]).multiplyScalar(0.62) : m.floor;
    const ms = p.master ?? 1, k = p.key ?? 1, fk = p.fill ?? 1, kp = p.keyPos || [-4, 6, 8.5], look = t1.set(...cam.look).clone(), dist = Math.max(0.5, V3(...cam.pos).distanceTo(look));
    const ext = p.extent || Math.min(15, Math.max(0.9, dist * 0.95)), kd = V3(...kp).normalize();
    // direct light with the shadow; the lamp has a size, every sub-frame sees another point of it
    const right = V3().crossVectors(UP, kd).normalize(), up2 = V3().crossVectors(kd, right), soft = p.soft ?? 0.075;
    const d = kd.clone().addScaledVector(right, j[0] * soft).addScaledVector(up2, j[1] * soft).normalize();
    const sc = this.key.shadow.camera; this.key.position.copy(look).addScaledVector(d, 30); this.key.target.position.copy(look); this.key.target.updateMatrixWorld(); this.key.updateMatrixWorld();
    sc.left = sc.bottom = -ext; sc.right = sc.top = ext; sc.near = 4; sc.far = 70; sc.updateProjectionMatrix(); this.key.shadow.normalBias = ext * 0.0022;
    this.key.color.copy(m.key); this.key.intensity = 3.9 * k * ms; this.sky.color.copy(m.key).lerp(m.fill, 0.35); this.sky.intensity = 1.15 * fk * ms;
    u0.uSky.value.set(Math.min(5, dist * 0.55), p.skySoft ?? 0.75, 1 / (2 * ext * 1.1)); this.key.shadow.radius = Math.min(16, Math.max(2.5, (0.011 * dist) / ((2 * ext) / 2048)));
    const sj = 0.16, sp = this.sky, s2 = sp.shadow.camera; sp.position.copy(look).add(V3(-j2[0] * sj, 1, j2[1] * sj).normalize().multiplyScalar(30)); sp.target.position.copy(look); sp.target.updateMatrixWorld(); sp.updateMatrixWorld(); s2.left = s2.bottom = -ext * 1.1; s2.right = s2.top = ext * 1.1; s2.near = 4; s2.far = 70; s2.updateProjectionMatrix(); sp.shadow.normalBias = ext * 0.006;
    const fwd = look.clone().sub(V3(...cam.pos)).normalize(), side = V3().crossVectors(fwd, UP).normalize();
    this.rim.position.copy(look).addScaledVector(fwd, 8).addScaledVector(side, 5).add(V3(0, 5, 0)); this.rim.target.position.copy(look); this.rim.target.updateMatrixWorld(); this.rim.color.copy(m.rim); this.rim.intensity = 1.5 * (p.rim ?? 1) * (p.master ?? 1);
    // softboxes in the reflections
    const sw = p.sweep === undefined ? 0.28 : p.sweep, az = (-1.45 + 2.9 * sw), bk = V3().copy(fwd).multiplyScalar(-1);
    box(0, kd, [0.62, 0.5], m.key, 2.6 * k * ms, 0.1);                                                   // key softbox
    box(1, V3(0, 1, 0).addScaledVector(fwd, 0.35), [1.7, 0.2], m.key, 2.6 * fk * ms);                    // overhead strip
    box(2, fwd.clone().addScaledVector(side, 1.15).add(V3(0, 0.35, 0)), [0.16, 1.4], m.rim, 4.2 * (p.rim ?? 1) * ms);  // back right
    box(3, fwd.clone().addScaledVector(side, -1.25).add(V3(0, 0.25, 0)), [0.12, 1.3], m.fill, 3.2 * (p.rim ?? 1) * ms); // back left, coloured
    const sd = bk.clone().multiplyScalar(Math.cos(az)).addScaledVector(side, Math.sin(az)).add(V3(0, 0.32, 0)); // the travelling strip
    box(4, sd, [0.15, 1.6], m.key, (p.sweepGain ?? 1) * 8 * ms, 0.28);
    const et = S.uEnvTop.value, eb = S.uEnvBot.value, ef = S.uEnvFloor.value, a = m.ambient * ms;
    et.set(top.r, top.g, top.b).multiplyScalar(0.55).addScalar(0.02 * a); const gy = (bot.r + bot.g + bot.b) / 3; eb.set(bot.r + (gy - bot.r) * 0.45, bot.g + (gy - bot.g) * 0.45, bot.b + (gy - bot.b) * 0.45).multiplyScalar(0.55 * ms).addScalar(0.03 * a); ef.set(flo.r, flo.g, flo.b).multiplyScalar(0.5 * ms);
    S.uLook.value.copy(look); { const fr = p.fall || Math.max(0.9, dist * 0.42); S.uFall.value.set(look.x + kd.x * fr * 0.75, look.y + kd.y * fr * 0.55, look.z, fr * 1.25); } S.uSpan.value = Math.max(3.5, dist * 2.2);
    const u = this.cycU, pm = ms; u.cTop.value.copy(top).multiplyScalar(pm); u.cBot.value.copy(bot).multiplyScalar(pm); u.cFloor.value.copy(flo).multiplyScalar(pm); u.uAmb.value = m.ambient; u.uKeyC.value.copy(m.key);
    u.uPool.value.copy(p.pool ? V3(...p.pool) : look); u.uPoolR.value = p.poolR || Math.max(2.2, dist * 0.95); u.uPoolK.value = k * (p.poolK ?? 1); u.uGloss.value = p.gloss ?? m.gloss; u.uFloorK.value = p.floor ?? 1; u.uShade.value = p.shadow ?? 1; u.uBase.value = m.base; u.uGlowK.value = m.glow; u.uGobo.value = p.gobo ?? m.gobo; u.uGoboX.value = (p.goboX ?? (sw - 0.5) * 0.5); u.uViewFwd.value.copy(fwd);
    return (p.exposure ?? 1) * m.exposure;
  }
  /* Light that the phones' screens throw on the floor, at most 8: [{p: place, r: radius, c: [r, g, b]}]. The rest is turned off. */
  setGlows(list) { const u = this.cycU; for (let i = 0; i < 8; i++) { const g = list[i]; if (g) { u.uGlowP.value[i].set(g.p.x, g.p.y, g.p.z, g.r); u.uGlowC.value[i].set(...g.c); } else u.uGlowP.value[i].set(0, 0, 0, 0); } }
}
