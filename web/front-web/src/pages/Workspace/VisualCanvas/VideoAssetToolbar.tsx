import { useRef, useState, type ChangeEvent } from 'react';
import { message } from 'antd';
import { fileApi } from '../../../api/asset';
import { useWorkflowStore } from '../../../stores/workflowStore';
import type { WorkflowNodeData, WorkflowUploadedReference } from '../../../types/workflow';
import CanvasIcon from './CanvasIcon';

interface VideoAssetToolbarProps {
  nodeId: string;
  data: WorkflowNodeData;
  onChange: (patch: Partial<WorkflowNodeData>) => void;
  onStartCanvasSelection: (mode: 'reference' | 'mark', role?: 'firstFrame' | 'lastFrame') => void;
}

const CAMERA_MOVES = [
  '自动运镜',
  '缓慢推进',
  '缓慢拉远',
  '跟随主体',
  '环绕主体',
  '手持跟拍',
  '侧移横移',
  '固定机位',
];

const MAX_REFERENCE_IMAGES = 4;
const MAX_REFERENCE_SIZE = 20 * 1024 * 1024;

export default function VideoAssetToolbar({
  nodeId,
  data,
  onChange,
  onStartCanvasSelection,
}: VideoAssetToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasMenuRef = useRef<HTMLDetailsElement>(null);
  const cameraMenuRef = useRef<HTMLDetailsElement>(null);
  const [uploading, setUploading] = useState(false);
  const openCreativeLibrary = useWorkflowStore((state) => state.openCreativeLibrary);

  const closeMenus = () => {
    canvasMenuRef.current?.removeAttribute('open');
    cameraMenuRef.current?.removeAttribute('open');
  };

  const chooseCanvasReference = (role?: 'firstFrame' | 'lastFrame') => {
    closeMenus();
    onStartCanvasSelection('reference', role);
  };

  const uploadReferences = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length || uploading) return;
    const current = data.uploadedReferences || [];
    const available = Math.max(0, MAX_REFERENCE_IMAGES - current.length);
    if (!available) {
      message.warning(`最多上传 ${MAX_REFERENCE_IMAGES} 张视频参考图`);
      return;
    }
    const accepted = files.filter((file) => {
      if (!file.type.startsWith('image/')) {
        message.warning(`${file.name} 不是支持的图片格式`);
        return false;
      }
      if (file.size > MAX_REFERENCE_SIZE) {
        message.warning(`${file.name} 超过 20MB`);
        return false;
      }
      return true;
    }).slice(0, available);
    if (!accepted.length) return;

    setUploading(true);
    try {
      const uploaded: WorkflowUploadedReference[] = [];
      for (const file of accepted) {
        const result = await fileApi.upload(file, 'canvas-video-references');
        if (!result.url) throw new Error('上传未返回素材地址');
        uploaded.push({
          id: result.objectKey || `${Date.now()}-${file.name}`,
          url: result.url,
          name: result.fileName || file.name,
          contentType: result.contentType || file.type,
        });
      }
      onChange({ uploadedReferences: [...current, ...uploaded] });
      message.success(`已加入 ${uploaded.length} 张视频参考图`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '参考图上传失败，请重试');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="workflow-video-asset-toolbar" role="toolbar" aria-label="视频素材工具">
      <button type="button" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
        <CanvasIcon name="UploadOutlined" />
        <span>{uploading ? '上传中…' : '上传'}</span>
      </button>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        hidden
        aria-label="上传视频参考图"
        onChange={(event) => { void uploadReferences(event); }}
      />

      <details ref={canvasMenuRef} className="workflow-video-tool-menu">
        <summary>
          <CanvasIcon name="PictureOutlined" />
          <span>画布参考</span>
          <CanvasIcon name="DownOutlined" />
        </summary>
        <div className="workflow-video-tool-popover">
          <button type="button" onClick={() => chooseCanvasReference()}>普通参考</button>
          <button type="button" onClick={() => chooseCanvasReference('firstFrame')}>设为首帧</button>
          <button type="button" onClick={() => chooseCanvasReference('lastFrame')}>设为尾帧</button>
        </div>
      </details>

      <button type="button" onClick={() => {
        closeMenus();
        openCreativeLibrary('character', { targetNodeId: nodeId });
      }}>
        <CanvasIcon name="UserOutlined" />
        <span>角色库</span>
      </button>

      <button type="button" onClick={() => {
        closeMenus();
        openCreativeLibrary('effect', { targetNodeId: nodeId });
      }}>
        <CanvasIcon name="ThunderboltOutlined" />
        <span>特效</span>
      </button>

      <details ref={cameraMenuRef} className="workflow-video-tool-menu">
        <summary className={data.cameraMove && data.cameraMove !== '自动运镜' ? 'is-active' : ''}>
          <CanvasIcon name="VideoCameraOutlined" />
          <span>{data.cameraMove && data.cameraMove !== '自动运镜' ? data.cameraMove : '运镜'}</span>
          <CanvasIcon name="DownOutlined" />
        </summary>
        <div className="workflow-video-tool-popover is-camera">
          {CAMERA_MOVES.map((move) => (
            <button
              type="button"
              key={move}
              className={(data.cameraMove || '自动运镜') === move ? 'selected' : ''}
              onClick={() => {
                closeMenus();
                onChange({ cameraMove: move === '自动运镜' ? undefined : move });
              }}
            >
              {move}
              {(data.cameraMove || '自动运镜') === move ? <CanvasIcon name="CheckOutlined" /> : null}
            </button>
          ))}
        </div>
      </details>
    </div>
  );
}
