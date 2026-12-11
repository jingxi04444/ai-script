import { useEffect, useRef, useState } from 'react';
import type { FaceLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';
import { createFaceMorphRenderer } from './faceMorphRenderer';

interface FaceMorphPreviewProps {
  src: string;
  adjustments: Record<string, number>;
  lipColor: string;
  comparing: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface PatchTransform {
  scaleX?: number;
  scaleY?: number;
  rotation?: number;
  dx?: number;
  dy?: number;
}

const LANDMARKS = {
  leftBrow: [70, 63, 105, 66, 107, 55, 65, 52],
  rightBrow: [300, 293, 334, 296, 336, 285, 295, 282],
  leftEye: [33, 160, 158, 133, 153, 144, 163, 7, 246],
  rightEye: [362, 385, 387, 263, 373, 380, 374, 386, 466],
  lips: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291],
  nose: [1, 2, 98, 327, 168, 6, 197, 195, 5, 4, 45, 220, 115, 48, 275, 440, 344, 278],
  face: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109],
};

let landmarkerPromise: Promise<FaceLandmarker> | null = null;

const createLandmarker = async (
  FaceLandmarkerClass: typeof FaceLandmarker,
  vision: Parameters<typeof FaceLandmarker.createFromOptions>[0],
  delegate: 'GPU' | 'CPU',
) => FaceLandmarkerClass.createFromOptions(vision, {
  baseOptions: {
    modelAssetPath: '/mediapipe/models/face_landmarker.task',
    delegate,
  },
  runningMode: 'IMAGE',
  numFaces: 1,
  minFaceDetectionConfidence: 0.5,
  minFacePresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
  outputFaceBlendshapes: false,
  outputFacialTransformationMatrixes: false,
});

const loadFaceLandmarker = () => {
  if (!landmarkerPromise) {
    landmarkerPromise = import('@mediapipe/tasks-vision').then(async ({ FaceLandmarker, FilesetResolver }) => {
      const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
      try {
        return await createLandmarker(FaceLandmarker, vision, 'GPU');
      } catch {
        return createLandmarker(FaceLandmarker, vision, 'CPU');
      }
    }).catch(error => {
      landmarkerPromise = null;
      throw error;
    });
  }
  return landmarkerPromise;
};

const amount = (adjustments: Record<string, number>, label: string) => (
  Math.min(1, Math.max(0, Number(adjustments[label] || 0) / 100))
);

const average = (adjustments: Record<string, number>, labels: string[]) => (
  labels.reduce((total, label) => total + amount(adjustments, label), 0) / Math.max(labels.length, 1)
);

const pointCenter = (landmarks: NormalizedLandmark[], indices: number[], width: number, height: number): Point => {
  const points = indices.map(index => landmarks[index]).filter(Boolean);
  if (!points.length) return { x: width / 2, y: height / 2 };
  return {
    x: points.reduce((total, point) => total + point.x, 0) / points.length * width,
    y: points.reduce((total, point) => total + point.y, 0) / points.length * height,
  };
};

const pointBounds = (landmarks: NormalizedLandmark[], indices: number[], width: number, height: number) => {
  const points = indices.map(index => landmarks[index]).filter(Boolean);
  const xs = points.map(point => point.x * width);
  const ys = points.map(point => point.y * height);
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
};

const drawPatch = (
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  center: Point,
  radiusX: number,
  radiusY: number,
  transform: PatchTransform,
  strength = 0.9,
) => {
  if (strength <= 0 || radiusX < 2 || radiusY < 2) return;
  const margin = Math.max(radiusX, radiusY) * 0.45;
  const sizeX = Math.ceil((radiusX + margin) * 2);
  const sizeY = Math.ceil((radiusY + margin) * 2);
  const patch = document.createElement('canvas');
  patch.width = sizeX;
  patch.height = sizeY;
  const patchContext = patch.getContext('2d');
  if (!patchContext) return;
  patchContext.drawImage(
    image,
    center.x - sizeX / 2,
    center.y - sizeY / 2,
    sizeX,
    sizeY,
    0,
    0,
    sizeX,
    sizeY,
  );
  patchContext.globalCompositeOperation = 'destination-in';
  const gradient = patchContext.createRadialGradient(
    sizeX / 2,
    sizeY / 2,
    Math.min(radiusX, radiusY) * 0.28,
    sizeX / 2,
    sizeY / 2,
    Math.max(radiusX, radiusY) + margin * 0.72,
  );
  gradient.addColorStop(0, `rgba(0,0,0,${strength})`);
  gradient.addColorStop(0.72, `rgba(0,0,0,${strength * 0.82})`);
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  patchContext.fillStyle = gradient;
  patchContext.fillRect(0, 0, sizeX, sizeY);

  context.save();
  const strengthScale = 0.4;
  context.translate(center.x + (transform.dx || 0) * strengthScale, center.y + (transform.dy || 0) * strengthScale);
  context.rotate((transform.rotation || 0) * strengthScale);
  context.scale(1 + ((transform.scaleX ?? 1) - 1) * strengthScale, 1 + ((transform.scaleY ?? 1) - 1) * strengthScale);
  context.drawImage(patch, -sizeX / 2, -sizeY / 2);
  context.restore();
};

const drawMorph = (
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  landmarks: NormalizedLandmark[],
  adjustments: Record<string, number>,
) => {
  const context = canvas.getContext('2d');
  if (!context) return;
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const width = canvas.width;
  const height = canvas.height;
  const face = pointBounds(landmarks, LANDMARKS.face, width, height);
  const faceWidth = Math.max(40, face.right - face.left);
  const faceHeight = Math.max(60, face.bottom - face.top);

  const smoothing = average(adjustments, ['质感磨皮', 'AI 美颜（脸部）']);
  const whitening = average(adjustments, ['皮肤透亮', '皮肤美白', '皮肤红润']);
  context.filter = `brightness(${1 + whitening * 0.07}) saturate(${1 + (adjustments['皮肤红润'] || 0) / 1000}) blur(${smoothing * 0.45}px)`;
  context.drawImage(image, 0, 0, width, height);
  context.filter = 'none';

  const leftBrow = pointCenter(landmarks, LANDMARKS.leftBrow, width, height);
  const rightBrow = pointCenter(landmarks, LANDMARKS.rightBrow, width, height);
  const browSpacing = amount(adjustments, '眉毛间距');
  const browLift = amount(adjustments, '眉毛上下');
  const browPeak = amount(adjustments, '眉峰');
  const browSize = amount(adjustments, '眉毛粗细');
  const browTilt = amount(adjustments, '眉毛倾斜');
  const browBoost = amount(adjustments, '眉毛增强');
  drawPatch(context, image, leftBrow, faceWidth * 0.18, faceHeight * 0.075, {
    dx: -browSpacing * faceWidth * 0.045,
    dy: -browLift * faceHeight * 0.035,
    scaleY: 1 + browSize * 0.24 + browPeak * 0.14,
    rotation: -browTilt * 0.07,
  }, 0.5 + browBoost * 0.34);
  drawPatch(context, image, rightBrow, faceWidth * 0.18, faceHeight * 0.075, {
    dx: browSpacing * faceWidth * 0.045,
    dy: -browLift * faceHeight * 0.035,
    scaleY: 1 + browSize * 0.24 + browPeak * 0.14,
    rotation: browTilt * 0.07,
  }, 0.5 + browBoost * 0.34);

  const leftEye = pointCenter(landmarks, LANDMARKS.leftEye, width, height);
  const rightEye = pointCenter(landmarks, LANDMARKS.rightEye, width, height);
  const eyeSize = amount(adjustments, '眼睛大小');
  const eyeWidth = amount(adjustments, '眼宽');
  const eyeHeight = amount(adjustments, '眼高');
  const eyeDistance = amount(adjustments, '眼距');
  const eyeTilt = amount(adjustments, '眼睛倾斜');
  const eyeBright = amount(adjustments, '亮眼') + amount(adjustments, '眼神光程度');
  drawPatch(context, image, leftEye, faceWidth * 0.14, faceHeight * 0.075, {
    dx: -eyeDistance * faceWidth * 0.026,
    scaleX: 1 + eyeWidth * 0.2 + eyeSize * 0.12,
    scaleY: 1 + eyeHeight * 0.22 + eyeSize * 0.12,
    rotation: -eyeTilt * 0.05,
  }, 0.7 + Math.min(0.25, eyeBright * 0.16));
  drawPatch(context, image, rightEye, faceWidth * 0.14, faceHeight * 0.075, {
    dx: eyeDistance * faceWidth * 0.026,
    scaleX: 1 + eyeWidth * 0.2 + eyeSize * 0.12,
    scaleY: 1 + eyeHeight * 0.22 + eyeSize * 0.12,
    rotation: eyeTilt * 0.05,
  }, 0.7 + Math.min(0.25, eyeBright * 0.16));

  const mouth = pointCenter(landmarks, LANDMARKS.lips, width, height);
  const mouthWidth = amount(adjustments, '嘴巴宽度');
  const mouthHeight = amount(adjustments, '嘴巴大小');
  const mouthOffset = (adjustments['嘴巴上下'] || 0) / 100;
  const mouthTilt = amount(adjustments, '嘴巴倾斜');
  const smile = amount(adjustments, '嘴角调整');
  drawPatch(context, image, mouth, faceWidth * 0.22, faceHeight * 0.105, {
    dx: mouthTilt * faceWidth * 0.016,
    dy: -mouthOffset * faceHeight * 0.04,
    scaleX: 1 + mouthWidth * 0.28 + smile * 0.1,
    scaleY: 1 + mouthHeight * 0.24,
    rotation: mouthTilt * 0.04,
  }, 0.72);

  const nose = pointCenter(landmarks, LANDMARKS.nose, width, height);
  drawPatch(context, image, nose, faceWidth * 0.17, faceHeight * 0.18, {
    dx: amount(adjustments, '鼻子长短') * faceWidth * 0.022,
    scaleX: 1 + amount(adjustments, '鼻子大小') * 0.16 + amount(adjustments, '鼻翼') * 0.1,
    scaleY: 1 + amount(adjustments, '鼻梁') * 0.12 + amount(adjustments, '山根') * 0.08,
  }, 0.56);

  const contour = average(adjustments, ['V 脸', '脸部轮廓流畅', '小脸', '脸部宽度', '下颌']);
  const jaw = average(adjustments, ['下巴高度', '下颌']);
  drawPatch(context, image, {
    x: (face.left + face.right) / 2,
    y: face.top + faceHeight * 0.68,
  }, faceWidth * 0.47, faceHeight * 0.28, {
    scaleX: 1 - contour * 0.12,
    scaleY: 1 - jaw * 0.075,
    dy: jaw * faceHeight * 0.012,
  }, 0.42);

  if (amount(adjustments, '妆容强度') || amount(adjustments, '腮红浓度')) {
    context.save();
    context.globalCompositeOperation = 'soft-light';
    context.globalAlpha = amount(adjustments, '妆容强度') * 0.04 + amount(adjustments, '腮红浓度') * 0.11;
    context.fillStyle = '#d28b84';
    context.beginPath();
    context.ellipse(face.left + faceWidth * 0.28, face.top + faceHeight * 0.61, faceWidth * 0.11, faceHeight * 0.07, -0.22, 0, Math.PI * 2);
    context.ellipse(face.right - faceWidth * 0.28, face.top + faceHeight * 0.61, faceWidth * 0.11, faceHeight * 0.07, 0.22, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }
};

export const createDefaultTryOnMask = async (src: string, fullBody: boolean) => {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const next = new Image();
    next.crossOrigin = 'anonymous';
    next.onload = () => resolve(next);
    next.onerror = reject;
    next.src = src;
  });
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('浏览器不支持 Canvas');
  let faceWidth = canvas.width * 0.2;
  let faceHeight = canvas.height * (fullBody ? 0.1 : 0.28);
  let centerX = canvas.width / 2;
  let top = fullBody ? canvas.height * 0.14 : canvas.height * 0.32;
  let bottom = fullBody ? canvas.height * 0.92 : canvas.height * 0.98;
  try {
    const landmarker = await loadFaceLandmarker();
    const landmarks = landmarker.detect(image).faceLandmarks[0];
    if (landmarks) {
      const face = pointBounds(landmarks, LANDMARKS.face, canvas.width, canvas.height);
      faceWidth = Math.max(40, face.right - face.left);
      faceHeight = Math.max(60, face.bottom - face.top);
      centerX = (face.left + face.right) / 2;
      top = face.bottom + faceHeight * 0.08;
      bottom = fullBody
        ? Math.min(canvas.height * 0.94, top + faceHeight * 8.7)
        : Math.min(canvas.height * 0.98, top + faceHeight * 4.8);
    }
  } catch {
    // Local fallback keeps the try-on flow usable when MediaPipe WASM is unavailable.
  }
  const shoulder = Math.min(canvas.width, faceWidth * 1.85);
  const waist = Math.min(canvas.width, faceWidth * 1.8);

  context.fillStyle = '#000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#fff';
  context.beginPath();
  context.moveTo(centerX - faceWidth * 0.58, top);
  context.quadraticCurveTo(centerX - shoulder / 2, top + faceHeight * 0.22, centerX - waist / 2, top + faceHeight * 1.25);
  context.lineTo(centerX - waist * 0.43, bottom);
  context.quadraticCurveTo(centerX, bottom + faceHeight * 0.18, centerX + waist * 0.43, bottom);
  context.lineTo(centerX + waist / 2, top + faceHeight * 1.25);
  context.quadraticCurveTo(centerX + shoulder / 2, top + faceHeight * 0.22, centerX + faceWidth * 0.58, top);
  context.quadraticCurveTo(centerX, top - faceHeight * 0.06, centerX - faceWidth * 0.58, top);
  context.closePath();
  context.fill();
  return canvas.toDataURL('image/png');
};

type PreviewMode = 'loading' | 'webgl' | 'canvas' | 'unavailable';

export default function FaceMorphPreview({ src, adjustments, lipColor, comparing }: FaceMorphPreviewProps) {
  const webglCanvas = useRef<HTMLCanvasElement>(null);
  const fallbackCanvas = useRef<HTMLCanvasElement>(null);
  const drawRef = useRef<((values: Record<string, number>, color: string) => void) | null>(null);
  const settings = useRef({ adjustments, lipColor });
  const [mode, setMode] = useState<PreviewMode>('loading');

  useEffect(() => {
    settings.current = { adjustments, lipColor };
    if (comparing) return;
    const frame = window.requestAnimationFrame(() => drawRef.current?.(adjustments, lipColor));
    return () => window.cancelAnimationFrame(frame);
  }, [adjustments, lipColor, comparing]);

  useEffect(() => {
    const canvas = webglCanvas.current;
    const fallback = fallbackCanvas.current;
    if (!canvas || !fallback) return;

    let cancelled = false;
    let renderer: ReturnType<typeof createFaceMorphRenderer> | null = null;
    let landmarks: NormalizedLandmark[] | undefined;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    setMode('loading');

    const useCanvasFallback = () => {
      renderer?.dispose();
      renderer = null;
      const points = landmarks;
      if (!points) return;
      drawRef.current = values => drawMorph(fallback, image, points, values);
      drawRef.current(settings.current.adjustments, settings.current.lipColor);
      setMode('canvas');
    };

    const startRenderer = () => {
      if (cancelled || !landmarks) return;
      try {
        renderer = createFaceMorphRenderer(canvas, image, landmarks);
        drawRef.current = renderer.draw;
        renderer.draw(settings.current.adjustments, settings.current.lipColor);
        setMode('webgl');
      } catch {
        useCanvasFallback();
      }
    };

    const onContextLost = (event: Event) => {
      event.preventDefault();
      useCanvasFallback();
    };

    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', startRenderer);
    image.onload = async () => {
      try {
        const landmarker = await loadFaceLandmarker();
        if (cancelled) return;
        landmarks = landmarker.detect(image).faceLandmarks[0];
        if (landmarks) startRenderer();
        else setMode('unavailable');
      } catch {
        if (!cancelled) setMode('unavailable');
      }
    };
    image.onerror = () => {
      if (!cancelled) setMode('unavailable');
    };
    image.src = src;

    return () => {
      cancelled = true;
      image.onload = null;
      image.onerror = null;
      drawRef.current = null;
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', startRenderer);
      renderer?.dispose();
    };
  }, [src]);

  const showOriginal = comparing || mode === 'loading' || mode === 'unavailable';

  return (
    <>
      <canvas ref={webglCanvas} hidden={showOriginal || mode !== 'webgl'} className="studio-face-morph-canvas" aria-label="角色脸部即时预览" />
      <canvas ref={fallbackCanvas} hidden={showOriginal || mode !== 'canvas'} className="studio-face-morph-canvas" aria-label="角色脸部即时预览（兼容模式）" />
      {showOriginal ? <img src={src} alt={comparing ? '角色原图' : '角色预览'} /> : null}
      {!comparing && mode !== 'webgl' ? <span className="studio-face-morph-status" role="status">
        {mode === 'loading' ? '正在识别人脸…' : mode === 'canvas' ? '兼容模式 · 基础脸部预览' : '暂时无法识别人脸，显示原图'}
      </span> : null}
    </>
  );
}
