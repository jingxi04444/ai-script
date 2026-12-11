import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { CloseOutlined } from '@ant-design/icons';
import { createDefaultTryOnMask } from './FaceMorphPreview';
import './try-on-mask-dialog.css';

interface TryOnMaskDialogProps {
  imageUrl: string;
  initialMaskUrl?: string;
  fullBody: boolean;
  onClose: () => void;
  onSave: (maskDataUrl: string) => void;
}

type BrushMode = 'paint' | 'erase';

export default function TryOnMaskDialog({ imageUrl, initialMaskUrl, fullBody, onClose, onSave }: TryOnMaskDialogProps) {
  const previewRef = useRef<HTMLCanvasElement>(null);
  const maskRef = useRef<HTMLCanvasElement>(document.createElement('canvas'));
  const imageRef = useRef<HTMLImageElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const [brushSize, setBrushSize] = useState(72);
  const [mode, setMode] = useState<BrushMode>('paint');
  const [ready, setReady] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);

  const paintPreview = () => {
    const preview = previewRef.current;
    const image = imageRef.current;
    const mask = maskRef.current;
    if (!preview || !image || !mask) return;
    const context = preview.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, preview.width, preview.height);
    context.drawImage(image, 0, 0, preview.width, preview.height);
    context.save();
    context.globalAlpha = 0.48;
    context.drawImage(mask, 0, 0, preview.width, preview.height);
    context.restore();
  };

  useEffect(() => {
    let cancelled = false;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      if (cancelled || !previewRef.current) return;
      imageRef.current = image;
      const maxEdge = 1800;
      const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      previewRef.current.width = width;
      previewRef.current.height = height;
      maskRef.current.width = width;
      maskRef.current.height = height;
      const maskContext = maskRef.current.getContext('2d');
      if (maskContext) {
        maskContext.fillStyle = '#000';
        maskContext.fillRect(0, 0, width, height);
      }
      if (!initialMaskUrl) {
        paintPreview();
        setReady(true);
        return;
      }
      const mask = new Image();
      mask.crossOrigin = 'anonymous';
      mask.onload = () => {
        if (cancelled) return;
        maskContext?.drawImage(mask, 0, 0, width, height);
        paintPreview();
        setReady(true);
      };
      mask.onerror = () => {
        if (cancelled) return;
        paintPreview();
        setReady(true);
      };
      mask.src = initialMaskUrl;
    };
    image.src = imageUrl;
    return () => {
      cancelled = true;
    };
  }, [imageUrl, initialMaskUrl]);

  const canvasPoint = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = previewRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / rect.width * canvas.width,
      y: (event.clientY - rect.top) / rect.height * canvas.height,
    };
  };

  const drawStroke = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const context = maskRef.current.getContext('2d');
    if (!context) return;
    context.save();
    context.strokeStyle = mode === 'erase' ? '#000' : '#fff';
    context.fillStyle = context.strokeStyle;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.lineWidth = brushSize;
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
    context.beginPath();
    context.arc(to.x, to.y, brushSize / 2, 0, Math.PI * 2);
    context.fill();
    context.restore();
    paintPreview();
  };

  return (
    <div className="studio-mask-backdrop" onMouseDown={event => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="studio-mask-dialog" role="dialog" aria-modal="true" aria-label="换装遮罩">
        <header>
          <div><h3>标记换装区域</h3><p>涂抹需要替换的衣服、鞋履和配饰，未涂抹区域保持不变。</p></div>
          <button type="button" aria-label="关闭遮罩编辑器" onClick={onClose}><CloseOutlined /></button>
        </header>
        <div className="studio-mask-canvas-wrap">
          <canvas
            ref={previewRef}
            aria-label="人物换装遮罩画布"
            onPointerDown={event => {
              const point = canvasPoint(event);
              if (!point) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              drawingRef.current = true;
              lastPointRef.current = point;
              drawStroke(point, point);
            }}
            onPointerMove={event => {
              if (!drawingRef.current || !lastPointRef.current) return;
              const point = canvasPoint(event);
              if (!point) return;
              drawStroke(lastPointRef.current, point);
              lastPointRef.current = point;
            }}
            onPointerUp={() => {
              drawingRef.current = false;
              lastPointRef.current = null;
            }}
            onPointerCancel={() => {
              drawingRef.current = false;
              lastPointRef.current = null;
            }}
          />
          {!ready ? <span className="studio-mask-loading">正在准备画布…</span> : null}
        </div>
        <footer>
          <div className="studio-mask-tools">
            <div className="studio-mask-modes">
              <button type="button" className={mode === 'paint' ? 'is-active' : ''} onClick={() => setMode('paint')}>绘制</button>
              <button type="button" className={mode === 'erase' ? 'is-active' : ''} onClick={() => setMode('erase')}>擦除</button>
            </div>
            <label><span>画笔</span><input type="range" min="18" max="180" value={brushSize} onChange={event => setBrushSize(Number(event.target.value))} /></label>
            <button type="button" disabled={autoBusy} onClick={() => {
              setAutoBusy(true);
              void createDefaultTryOnMask(imageUrl, fullBody)
                .then(dataUrl => new Promise<HTMLImageElement>((resolve, reject) => {
                  const image = new Image();
                  image.onload = () => resolve(image);
                  image.onerror = reject;
                  image.src = dataUrl;
                }))
                .then(image => {
                  const context = maskRef.current.getContext('2d');
                  if (!context) return;
                  context.fillStyle = '#000';
                  context.fillRect(0, 0, maskRef.current.width, maskRef.current.height);
                  context.drawImage(image, 0, 0, maskRef.current.width, maskRef.current.height);
                  paintPreview();
                })
                .catch(() => undefined)
                .finally(() => setAutoBusy(false));
            }}>{autoBusy ? '识别中…' : '自动识别'}</button>
            <button type="button" onClick={() => {
              const context = maskRef.current.getContext('2d');
              if (!context) return;
              context.fillStyle = '#000';
              context.fillRect(0, 0, maskRef.current.width, maskRef.current.height);
              paintPreview();
            }}>清空</button>
          </div>
          <div className="studio-mask-actions">
            <button type="button" className="studio-secondary-action" onClick={onClose}>取消</button>
            <button type="button" className="studio-primary-action" disabled={!ready} onClick={() => onSave(maskRef.current.toDataURL('image/png'))}>应用遮罩</button>
          </div>
        </footer>
      </section>
    </div>
  );
}
