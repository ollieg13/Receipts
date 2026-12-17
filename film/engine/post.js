// Accumulation of sub-frames and the film look: hole-filling lens blur, bloom, tone curve, vignette, grain.
import * as THREE from "three";
const VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;
const quad = new THREE.PlaneGeometry(2, 2);
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
function pass(fs, uniforms, o = {}) {
  const m = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: `varying vec2 vUv;\n${fs}`, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...o });
  const s = new THREE.Scene(), q = new THREE.Mesh(quad, m); q.frustumCulled = false; s.add(q); return { m, s, u: m.uniforms };
}
const rt = (w, h, type, o = {}) => new THREE.WebGLRenderTarget(w, h, { type, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, ...o });
const U = (v) => ({ value: v });
/* One picture goes through begin() (empties the sum), add() for every sub-frame, and finish(): it fills the gaps that few lens
   positions leave in the blur, adds the glow of bright places, and writes the picture with its colours to the canvas. */
export class Post {
  constructor(r) {
    this.r = r; this.w = 0;
    this.acc = pass(/* glsl */`uniform sampler2D tC; uniform highp sampler2D tD; uniform float w, near, far, focus, ap, lim;
      void main(){ vec3 c = min( texture2D( tC, vUv ).rgb, vec3( 14.0 ) ); float m = max( c.r, max( c.g, c.b ) ); if ( m > 2.2 ) c *= ( 2.2 + ( m - 2.2 ) * 0.12 ) / m; /* a hard glint on a thin edge would stay a staircase in the average */ float coc = 0.0;
        if ( ap > 0.0 ) { float d = texture2D( tD, vUv ).x; float z = near * far / ( far - ( far - near ) * d ); coc = min( ap * abs( 1.0 / z - 1.0 / focus ), lim ); }
        gl_FragColor = vec4( max( c, 0.0 ), coc ) * w; }`,
      { tC: U(null), tD: U(null), w: U(1), near: U(0.1), far: U(100), focus: U(1), ap: U(0), lim: U(60) }, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, transparent: true });
    // a few lens positions leave separate copies of the picture; this joins them (radius = part of the circle of confusion)
    this.ero = pass(/* glsl */`uniform sampler2D tC; uniform vec2 px; void main(){ vec4 c = texture2D( tC, vUv ); float a = c.a; for ( int y = -1; y < 2; y ++ ) for ( int x = -1; x < 2; x ++ ) a = min( a, texture2D( tC, vUv + vec2( float( x ), float( y ) ) * px ).a ); gl_FragColor = vec4( c.rgb, a ); }`, { tC: U(null), px: U(new THREE.Vector2()) });
    this.fill = pass(/* glsl */`uniform sampler2D tC, tE; uniform vec2 px; uniform float k;
      void main(){ vec4 c0 = texture2D( tC, vUv ); vec4 s = vec4( c0.rgb, 1.0 ); float mine = c0.a * k;
        for ( int i = 1; i < 34; i ++ ) { float fi = float( i ), r = sqrt( fi / 33.0 ), a = fi * 2.39996; float R = max( mine, 1.0 ) * r;
          vec4 t = texture2D( tE, vUv + vec2( cos( a ), sin( a ) ) * R * px ); float w = smoothstep( R - 1.5, R + 1.0, t.a * k + 0.5 ); w *= smoothstep( 0.3, 0.85, ( t.a * k + 0.4 ) / ( mine + 0.4 ) ); /* half-covered pixels of a sharp edge would draw rings around it */ s += vec4( t.rgb, 1.0 ) * w; }
        vec3 b = s.rgb / s.a; gl_FragColor = vec4( mix( c0.rgb, b, smoothstep( 0.7, 2.0, mine ) ), 1.0 ); }`, { tC: U(null), tE: U(null), px: U(new THREE.Vector2()), k: U(1) });
    this.pre = pass(/* glsl */`uniform sampler2D tC; uniform float th; void main(){ vec3 c = texture2D( tC, vUv ).rgb; float l = max( c.r, max( c.g, c.b ) ); gl_FragColor = vec4( c * smoothstep( th, th + 1.2, l ), 1.0 ); }`, { tC: U(null), th: U(0.9) });
    this.down = pass(/* glsl */`uniform sampler2D tC; uniform vec2 px; void main(){ vec3 s = texture2D( tC, vUv ).rgb * 4.0;
      s += texture2D( tC, vUv + px * vec2( 1, 1 ) ).rgb + texture2D( tC, vUv + px * vec2( -1, 1 ) ).rgb + texture2D( tC, vUv + px * vec2( 1, -1 ) ).rgb + texture2D( tC, vUv + px * vec2( -1, -1 ) ).rgb; gl_FragColor = vec4( s / 8.0, 1.0 ); }`, { tC: U(null), px: U(new THREE.Vector2()) });
    this.up = pass(/* glsl */`uniform sampler2D tC; uniform vec2 px; uniform float k; void main(){ vec3 s = vec3( 0.0 );
      s += ( texture2D( tC, vUv + px * vec2( 2, 0 ) ).rgb + texture2D( tC, vUv + px * vec2( -2, 0 ) ).rgb + texture2D( tC, vUv + px * vec2( 0, 2 ) ).rgb + texture2D( tC, vUv + px * vec2( 0, -2 ) ).rgb );
      s += 2.0 * ( texture2D( tC, vUv + px * vec2( 1, 1 ) ).rgb + texture2D( tC, vUv + px * vec2( -1, 1 ) ).rgb + texture2D( tC, vUv + px * vec2( 1, -1 ) ).rgb + texture2D( tC, vUv + px * vec2( -1, -1 ) ).rgb ); gl_FragColor = vec4( s / 12.0 * k, 1.0 ); }`,
      { tC: U(null), px: U(new THREE.Vector2()), k: U(1) }, { blending: THREE.AdditiveBlending, transparent: true });
    this.fin = pass(/* glsl */`uniform sampler2D tC, tB; uniform float ex, bl, vig, seed, fade, sat; uniform vec3 fadeC; uniform vec2 res; uniform vec4 sc[ 2 ]; uniform vec2 sk;
      float h( vec2 p ){ vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
      vec3 neutral( vec3 c ){ float S = 0.72, D = 0.22; float p = max( c.r, max( c.g, c.b ) ); if ( p < S ) return c;
        float d = 1.0 - S; float np = 1.0 - d * d / ( p + d - S ); c *= np / p; float g = 1.0 - 1.0 / ( D * ( p - np ) + 1.0 ); return mix( c, vec3( np ), g ); }
      void main(){ vec3 c = texture2D( tC, vUv ).rgb + texture2D( tB, vUv ).rgb * bl; vec2 v = ( vUv - 0.5 ) * vec2( res.x / res.y, 1.0 ); float r2 = dot( v, v );
        for ( int i = 0; i < 2; i ++ ) if ( sk[ i ] > 0.0 ) { vec2 e = ( vUv - sc[ i ].xy ) / sc[ i ].zw; c *= 1.0 - sk[ i ] * exp( - pow( dot( e, e ), 1.4 ) ); } /* behind a heading the picture is a little darker */
        c *= ex * ( 1.0 - vig * smoothstep( 0.12, 1.15, r2 ) );
        float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); c = max( mix( vec3( l ), c, sat ), 0.0 );
        c = neutral( c );
        c = mix( c * 12.92, 1.055 * pow( max( c, 1e-5 ), vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) );
        c = mix( c, c * c * ( 3.0 - 2.0 * c ), 0.22 );
        c = mix( c, fadeC, fade );
        float g = h( gl_FragCoord.xy + seed * vec2( 17.13, 9.71 ) ) + h( gl_FragCoord.yx + seed * vec2( 5.37, 23.9 ) + 71.0 ) - 1.0;
        gl_FragColor = vec4( c + g * ( 1.1 + 1.6 * ( 1.0 - l ) ) / 255.0, 1.0 ); }`,
      { tC: U(null), tB: U(null), ex: U(1), bl: U(0.05), vig: U(0.35), seed: U(0), fade: U(0), fadeC: U(new THREE.Color(0, 0, 0)), sat: U(1.06), res: U(new THREE.Vector2()), sc: U([new THREE.Vector4(), new THREE.Vector4()]), sk: U(new THREE.Vector2()) });
  }
  size(w, h) {
    if (this.w === w && this.h === h) return; this.w = w; this.h = h;
    for (const t of this.all || []) t.dispose();
    const HF = THREE.HalfFloatType;
    this.main = rt(w, h, HF, { depthBuffer: true, depthTexture: new THREE.DepthTexture(w, h, THREE.FloatType) });
    this.refl = rt(w >> 1, h >> 1, HF, { depthBuffer: true });
    this.sum = rt(w, h, THREE.FloatType); this.dof = rt(w, h, HF); this.edge = rt(w, h, HF);
    this.b = []; for (let i = 0, a = w >> 1, b = h >> 1; i < 6; i++, a >>= 1, b >>= 1) this.b.push(rt(Math.max(2, a), Math.max(2, b), HF));
    this.all = [this.main, this.refl, this.sum, this.dof, this.edge, ...this.b];
  }
  go(p, to) { this.r.setRenderTarget(to); this.r.render(p.s, cam); }
  begin() { const r = this.r; r.setRenderTarget(this.sum); r.setClearColor(0, 0); r.clear(); }
  /* Adds this.main to the sum. w = 1 / number of sub-frames, c = the camera. The alpha channel collects how blurred each pixel
     is, at most 11 % of the picture's height. */
  add(w, c) { const u = this.acc.u; u.tC.value = this.main.texture; u.tD.value = this.main.depthTexture; u.w.value = w; u.near.value = c.near; u.far.value = c.far; u.focus.value = c.focus; u.ap.value = c.apPx; u.lim.value = this.h * 0.11; this.go(this.acc, this.sum); }
  finish(o) {
    let src = this.sum;
    if (o.apPx > 0) { const e = this.ero.u, u = this.fill.u; e.tC.value = this.sum.texture; e.px.value.set(1 / this.w, 1 / this.h); this.go(this.ero, this.edge); u.tE.value = this.edge.texture; u.tC.value = this.sum.texture; u.px.value.set(1 / this.w, 1 / this.h); u.k.value = Math.min(1, 2.1 / Math.sqrt(o.sub)); this.go(this.fill, this.dof); src = this.dof; }
    this.pre.u.tC.value = src.texture; this.pre.u.th.value = 0.85 / o.exposure; this.go(this.pre, this.b[0]);
    for (let i = 1; i < this.b.length; i++) { const u = this.down.u, f = this.b[i - 1]; u.tC.value = f.texture; u.px.value.set(1 / f.width, 1 / f.height); this.go(this.down, this.b[i]); }
    for (let i = this.b.length - 1; i > 0; i--) { const u = this.up.u, f = this.b[i]; u.tC.value = f.texture; u.px.value.set(0.5 / f.width, 0.5 / f.height); u.k.value = 0.9; this.go(this.up, this.b[i - 1]); }
    const u = this.fin.u; u.tC.value = src.texture; u.tB.value = this.b[0].texture; u.ex.value = o.exposure; u.bl.value = o.bloom; u.vig.value = o.vignette; u.seed.value = o.seed; u.fade.value = o.fade; u.fadeC.value.set(o.fadeColor); u.fadeC.value.convertLinearToSRGB(); u.sat.value = o.sat; u.res.value.set(this.w, this.h);
    const hs = (o.heads || []).filter((h) => h.k > 0 && h.light).slice(0, 2); u.sk.value.set(hs[0] ? hs[0].k * hs[0].scrim : 0, hs[1] ? hs[1].k * hs[1].scrim : 0); hs.forEach((h, i) => u.sc.value[i].set((h.box.left + h.box.width / 2) / 1920, 1 - (h.box.top + h.box.height / 2) / 1080, (h.box.width * 0.62 + 170) / 1920, (h.box.height * 0.6 + 150) / 1080));
    this.go(this.fin, null);
  }
}
