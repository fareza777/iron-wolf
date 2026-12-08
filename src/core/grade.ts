import { Effect, BlendFunction, EffectAttribute } from 'postprocessing';
import { Uniform } from 'three';

/** Filmic grade after tone mapping: teal shadows / warm highlights, contrast S-curve, saturation, subtle grain. */
export class GradeEffect extends Effect {
  constructor() {
    super('GradeEffect', /* glsl */ `
      uniform float uTime;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec2 px = 1.0 / resolution;
        vec3 n = texture2D(inputBuffer, uv + vec2(0.0, px.y)).rgb + texture2D(inputBuffer, uv - vec2(0.0, px.y)).rgb + texture2D(inputBuffer, uv + vec2(px.x, 0.0)).rgb + texture2D(inputBuffer, uv - vec2(px.x, 0.0)).rgb;
        vec3 c = clamp(inputColor.rgb + (inputColor.rgb * 4.0 - n) * 0.32, 0.0, 1.0);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        // split toning
        vec3 shadowTint = vec3(0.86, 0.97, 1.10);
        vec3 highTint = vec3(1.08, 1.00, 0.88);
        c *= mix(shadowTint, highTint, smoothstep(0.08, 0.75, l));
        // contrast S-curve around mid grey
        c = mix(c, c * c * (3.0 - 2.0 * c), 0.42);
        // saturation
        float l2 = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l2), c, 1.16);
        // fine film grain
        c += (hash(uv * 1013.0 + uTime) - 0.5) * 0.008;
        outputColor = vec4(clamp(c, 0.0, 1.0), inputColor.a);
      }`, { blendFunction: BlendFunction.NORMAL, attributes: EffectAttribute.CONVOLUTION, uniforms: new Map([['uTime', new Uniform(0)]]) });
  }
  update(_r: unknown, _i: unknown, dt?: number) { (this.uniforms.get('uTime')!.value as number) += dt ?? 0.016; }
}
