import type { NormalizedLandmark } from '@mediapipe/tasks-vision';

type Adjustments = Readonly<Record<string, number>>;
type Point = readonly [number, number];

const LIP_OUTLINE = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
const MOUTH_OPENING = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];
const UPPER_LIDS = [[33, 246, 161, 160, 159, 158, 157, 173, 133], [263, 466, 388, 387, 386, 385, 384, 398, 362]];
const WARP_COUNT = 14;

const vertexSource = `#version 300 es
out vec2 uv;
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  uv = vec2(corner.x, 1.0 - corner.y);
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

const fragmentSource = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 pixel;
uniform sampler2D portrait;
uniform sampler2D makeupMask;
uniform vec4 regions[${WARP_COUNT}];
uniform vec4 changes[${WARP_COUNT}];
uniform float angles[${WARP_COUNT}];
uniform vec3 lipColor;
uniform vec3 makeup;
uniform vec4 skinRegion;
uniform vec3 skin;
uniform float eyeLight;
uniform vec2 texel;

float influence(vec2 point, vec4 region) {
  return 1.0 - smoothstep(0.0, 1.0, length((point - region.xy) / region.zw));
}

vec3 tint(vec3 base, vec3 color, float strength) {
  float light = dot(base, vec3(0.299, 0.587, 0.114));
  return mix(base, color * (0.52 + light * 0.9), strength);
}

void main() {
  // Map each destination pixel back to a single point in the original image.
  vec2 source = uv;
  for (int i = 0; i < ${WARP_COUNT}; i++) {
    vec4 change = changes[i];
    float angle = angles[i];
    if (all(equal(change, vec4(0.0))) && angle == 0.0) continue;
    vec4 region = regions[i];
    float weight = influence(source, region);
    vec2 local = (source - region.xy) / region.zw;
    float turn = -angle * weight;
    vec2 rotated = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * local;
    source = region.xy + rotated * region.zw * (1.0 - change.zw * weight) - change.xy * weight;
  }

  vec4 base = texture(portrait, source);
  if (base.a == 0.0) {
    pixel = base;
    return;
  }

  vec2 mask = texture(makeupMask, source).rg;
  float face = influence(source, skinRegion) * (1.0 - max(mask.r, mask.g));
  vec3 color = base.rgb;
  if (skin.x > 0.0 && face > 0.0) {
    vec3 blurred = (texture(portrait, source + vec2(texel.x, 0.0)).rgb
      + texture(portrait, source - vec2(texel.x, 0.0)).rgb
      + texture(portrait, source + vec2(0.0, texel.y)).rgb
      + texture(portrait, source - vec2(0.0, texel.y)).rgb) * 0.25;
    float detail = length(color - blurred);
    color = mix(color, blurred, skin.x * face * (1.0 - smoothstep(0.03, 0.16, detail)));
  }
  color = clamp(color * (1.0 + skin.y * face * 0.16) + vec3(0.045, 0.0, 0.0) * skin.z * face, 0.0, 1.0);
  float eye = max(influence(source, regions[2]), influence(source, regions[3]));
  color += (1.0 - color) * eyeLight * eye;
  float cheek = max(influence(source, regions[12]), influence(source, regions[13]));
  color = tint(color, vec3(0.77, 0.30, 0.33), makeup.z * cheek);
  color = tint(color, lipColor * vec3(0.68, 0.61, 0.70), makeup.y * mask.g);
  color = tint(color, lipColor, makeup.x * mask.r);
  pixel = vec4(color, base.a);
}`;

const point = (landmarks: NormalizedLandmark[], index: number): Point => [landmarks[index].x, landmarks[index].y];

const midpoint = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

function createMakeupMask(landmarks: NormalizedLandmark[], width: number, height: number) {
  const scale = Math.min(1, 768 / Math.max(width, height));
  const mask = document.createElement('canvas');
  mask.width = Math.max(1, Math.round(width * scale));
  mask.height = Math.max(1, Math.round(height * scale));
  const context = mask.getContext('2d');
  if (!context) throw new Error('无法创建妆容遮罩');

  const path = (points: Point[]) => {
    points.forEach(([x, y], index) => {
      if (index === 0) context.moveTo(x * mask.width, y * mask.height);
      else context.lineTo(x * mask.width, y * mask.height);
    });
    context.closePath();
  };

  context.fillStyle = 'black';
  context.fillRect(0, 0, mask.width, mask.height);
  context.globalCompositeOperation = 'lighter';
  context.filter = 'blur(0.8px)';
  context.fillStyle = 'red';
  context.beginPath();
  path(LIP_OUTLINE.map(index => point(landmarks, index)));
  path(MOUTH_OPENING.map(index => point(landmarks, index)));
  context.fill('evenodd');

  context.fillStyle = 'lime';
  UPPER_LIDS.forEach((indices, side) => {
    const lid = indices.map(index => point(landmarks, index));
    const eyebrow = point(landmarks, side === 0 ? 105 : 334);
    const upperEdge = lid.map(([x, y], index): Point => {
      const blend = Math.sin(Math.PI * index / (lid.length - 1));
      return [x, y + (eyebrow[1] - y) * blend * 0.57];
    });
    context.beginPath();
    path([...lid, ...upperEdge.reverse()]);
    context.fill();
  });
  return mask;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('无法初始化 WebGL2 着色器');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  const error = gl.getShaderInfoLog(shader);
  gl.deleteShader(shader);
  throw new Error(error || '无法编译 WebGL2 着色器');
}

export function createFaceMorphRenderer(canvas: HTMLCanvasElement, image: HTMLImageElement, landmarks: NormalizedLandmark[]) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false });
  if (!gl) throw new Error('浏览器不支持 WebGL2');

  const program = gl.createProgram();
  const portrait = gl.createTexture();
  const mask = gl.createTexture();
  const shaders: WebGLShader[] = [];
  const dispose = () => {
    shaders.forEach(shader => gl.deleteShader(shader));
    if (gl.getParameter(gl.CURRENT_PROGRAM) === program) gl.useProgram(null);
    gl.deleteProgram(program);
    gl.deleteTexture(portrait);
    gl.deleteTexture(mask);
  };

  try {
    if (!program || !portrait || !mask) throw new Error('无法分配 WebGL2 渲染资源');
    shaders.push(compileShader(gl, gl.VERTEX_SHADER, vertexSource));
    shaders.push(compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource));
    shaders.forEach(shader => gl.attachShader(program, shader));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || '无法链接 WebGL2 程序');
    }
    gl.useProgram(program);

    const textureLimit = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const scale = Math.min(1, Math.min(1536, textureLimit) / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));

    let source: HTMLImageElement | HTMLCanvasElement = image;
    if (Math.max(image.naturalWidth, image.naturalHeight) > textureLimit) {
      const resized = document.createElement('canvas');
      resized.width = canvas.width;
      resized.height = canvas.height;
      const context = resized.getContext('2d');
      if (!context) throw new Error('无法缩小预览图片');
      context.drawImage(image, 0, 0, resized.width, resized.height);
      source = resized;
    }

    const upload = (unit: number, texture: WebGLTexture, data: TexImageSource) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, data);
    };
    upload(0, portrait, source);
    upload(1, mask, createMakeupMask(landmarks, canvas.width, canvas.height));
    if (gl.getError() !== gl.NO_ERROR) throw new Error('无法上传角色预览纹理');

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform1i(gl.getUniformLocation(program, 'portrait'), 0);
    gl.uniform1i(gl.getUniformLocation(program, 'makeupMask'), 1);
    gl.uniform2f(gl.getUniformLocation(program, 'texel'), 1.6 / canvas.width, 1.6 / canvas.height);

    const at = (index: number) => point(landmarks, index);
    const width = Math.max(0.01, Math.abs(at(454)[0] - at(234)[0]));
    const height = Math.max(0.01, Math.abs(at(152)[1] - at(10)[1]));
    const region = ([x, y]: Point, rx: number, ry: number) => [x, y, width * rx, height * ry];
    const regions = new Float32Array([
      ...region(at(105), 0.23, 0.13), ...region(at(334), 0.23, 0.13),
      ...region(midpoint(at(33), at(133)), 0.25, 0.17), ...region(midpoint(at(362), at(263)), 0.25, 0.17),
      ...region(at(6), 0.16, 0.18), ...region(at(1), 0.15, 0.13), ...region(midpoint(at(98), at(327)), 0.22, 0.14),
      ...region(midpoint(at(13), at(14)), 0.35, 0.17), ...region(at(0), 0.27, 0.068), ...region(at(17), 0.27, 0.075),
      ...region(at(175), 0.70, 0.37), ...region(at(152), 0.36, 0.22),
      ...region(at(50), 0.21, 0.145), ...region(at(280), 0.21, 0.145),
    ]);
    gl.uniform4fv(gl.getUniformLocation(program, 'regions[0]'), regions);
    gl.uniform4fv(gl.getUniformLocation(program, 'skinRegion'), region(at(5), 0.57, 0.55));

    const changes = new Float32Array(WARP_COUNT * 4);
    const angles = new Float32Array(WARP_COUNT);
    const changeUniform = gl.getUniformLocation(program, 'changes[0]');
    const angleUniform = gl.getUniformLocation(program, 'angles[0]');
    const colorUniform = gl.getUniformLocation(program, 'lipColor');
    const makeupUniform = gl.getUniformLocation(program, 'makeup');
    const eyeLightUniform = gl.getUniformLocation(program, 'eyeLight');
    const skinUniform = gl.getUniformLocation(program, 'skin');

    const warp = (index: number, dx: number, dy: number, sx: number, sy: number, angle = 0) => {
      changes.set([dx * width, dy * height, sx, sy], index * 4);
      angles[index] = angle;
    };

    return {
      draw(adjustments: Adjustments, lipColor: string) {
        const amount = (key: string) => Math.max(0, Math.min(100, Number(adjustments[key]) || 0)) / 100;
        // Keep individual sliders proportional and cap overlapping edits within each feature.
        const browDistance = amount('眉毛间距') * 0.016;
        const browLift = -amount('眉毛上下') * 0.017;
        const browSize = Math.min(0.14, amount('眉毛粗细') * 0.10 + amount('眉峰') * 0.04 + amount('眉毛增强') * 0.025);
        const browAngle = amount('眉毛倾斜') * 0.045;
        warp(0, -browDistance, browLift, 0, browSize, -browAngle);
        warp(1, browDistance, browLift, 0, browSize, browAngle);

        const eyeSize = amount('眼睛大小');
        const eyeWidth = Math.min(0.14, eyeSize * 0.10 + amount('眼宽') * 0.085);
        const eyeHeight = Math.min(0.16, eyeSize * 0.115 + amount('眼高') * 0.095 + amount('开眼角') * 0.025);
        const eyeDistance = amount('眼距') * 0.018;
        const eyeAngle = amount('眼睛倾斜') * 0.04;
        warp(2, -eyeDistance, 0, eyeWidth, eyeHeight, -eyeAngle);
        warp(3, eyeDistance, 0, eyeWidth, eyeHeight, eyeAngle);

        warp(4, 0, -amount('山根') * 0.010, -amount('鼻梁') * 0.092, 0);
        warp(5, 0, amount('鼻子长短') * 0.020, -amount('鼻尖') * 0.096, amount('鼻尖') * 0.066);
        warp(6, 0, 0, Math.min(0.14, amount('鼻翼') * 0.12 + amount('鼻子大小') * 0.09), amount('鼻子大小') * 0.077);

        const mouthWidth = Math.min(0.13, amount('嘴巴宽度') * 0.11 + amount('嘴角调整') * 0.025);
        const mouthHeight = Math.min(0.125, amount('嘴巴大小') * 0.09 + amount('丰唇') * 0.078);
        warp(7, 0, -amount('嘴巴上下') * 0.018, mouthWidth, mouthHeight, amount('嘴巴倾斜') * 0.04);
        warp(8, 0, -amount('丰上唇') * 0.007, 0, amount('丰上唇') * 0.084);
        warp(9, 0, amount('丰下唇') * 0.007, 0, amount('丰下唇') * 0.084);
        const jaw = Math.min(0.17, amount('下颌') * 0.12 + amount('V 脸') * 0.10
          + amount('小脸') * 0.08 + amount('脸部宽度') * 0.09 + amount('脸部轮廓流畅') * 0.04);
        warp(10, 0, 0, -jaw, 0);
        warp(11, 0, amount('下巴高度') * 0.020, 0, 0);

        const hex = /^#[\da-f]{6}$/i.test(lipColor) ? lipColor.slice(1) : 'b75d70';
        const rgb = Number.parseInt(hex, 16);
        const makeup = amount('妆容强度');
        gl.uniform4fv(changeUniform, changes);
        gl.uniform1fv(angleUniform, angles);
        gl.uniform3f(colorUniform, (rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255);
        gl.uniform1f(eyeLightUniform, amount('亮眼') * 0.07 + amount('眼神光程度') * 0.035);
        gl.uniform3f(makeupUniform,
          Math.min(0.48, amount('口红浓度') * 0.43 + makeup * 0.10 + amount('唇妆增强') * 0.10),
          Math.min(0.30, amount('眼影浓度') * 0.27 + makeup * 0.065),
          Math.min(0.25, amount('腮红浓度') * 0.21 + makeup * 0.062));
        gl.uniform3f(skinUniform,
          Math.min(0.8, amount('质感磨皮') * 0.55 + amount('AI 美颜（脸部）') * 0.30 + amount('皮肤纹理（脸部）') * 0.14),
          (amount('皮肤透亮') + amount('皮肤美白')) / 2,
          amount('皮肤红润'));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
