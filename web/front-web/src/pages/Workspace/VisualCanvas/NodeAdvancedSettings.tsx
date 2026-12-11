import type { WorkflowNodeData } from '../../../types/workflow';
import CanvasIcon from './CanvasIcon';
import { useEditorPopover } from './useEditorPopover';

interface NodeAdvancedSettingsProps {
  data: WorkflowNodeData;
  onChange: (patch: Partial<WorkflowNodeData>) => void;
}

export default function NodeAdvancedSettings({ data, onChange }: NodeAdvancedSettingsProps) {
  const { open, setOpen, ref, menuStyle } = useEditorPopover();
  const audio = data.kind === 'audio' || data.kind === 'music' || data.kind === 'voice';
  const musicMode = data.kind === 'music' || (data.kind === 'audio' && data.audioMode === 'music');
  const video = data.kind === 'video';
  const sliders = [
    { label: '语速', value: Number.parseFloat(data.speed || '1'), min: 0.5, max: 2, step: 0.05, patch: (value: number) => ({ speed: `${value}x` }) },
    { label: '声调', value: data.pitch ?? 0, min: -12, max: 12, step: 1, patch: (pitch: number) => ({ pitch }) },
    { label: '音量', value: data.volume ?? 1, min: 0, max: 2, step: 0.1, patch: (volume: number) => ({ volume }) },
  ];
  return <div className="workflow-advanced-control" ref={ref}>
    <button type="button" className="workflow-toolbar-icon" aria-label="高级设置" title="高级设置" aria-expanded={open} onClick={() => setOpen(value => !value)}><CanvasIcon name="SettingOutlined" /></button>
    {open ? <div className="workflow-advanced-menu" style={menuStyle} role="dialog" aria-label="高级设置">
      <header>{audio ? '音频设置' : '生成设置'}</header>
      {audio ? <>
        {musicMode ? <label className="workflow-setting-field">音乐风格<select aria-label="音乐风格" value={data.musicStyle || '轻快广告'} onChange={event => onChange({ musicStyle: event.target.value })}><option>轻快广告</option><option>电影氛围</option><option>电子节奏</option><option>舒缓钢琴</option></select></label> : null}
        {sliders.map(item => <label key={item.label} className="workflow-setting-slider"><span>{item.label}</span><input aria-label={item.label} type="range" min={item.min} max={item.max} step={item.step} value={item.value} onChange={event => onChange(item.patch(Number(event.target.value)))} /><output>{item.value.toFixed(item.step === 1 ? 0 : 2)}</output></label>)}
      </> : <>
        <label className="workflow-setting-field">随机种子<input aria-label="随机种子" type="number" min={0} max={2147483647} placeholder="随机" value={data.seed ?? ''} onChange={event => onChange({ seed: Number.isFinite(event.target.valueAsNumber) ? Math.min(2147483647, Math.max(0, event.target.valueAsNumber)) : undefined })} /></label>
        <label className="workflow-setting-field">避免内容<input aria-label="避免内容" placeholder="例如：模糊、变形" value={data.negativePrompt || ''} onChange={event => onChange({ negativePrompt: event.target.value })} /></label>
      </>}
      <p>参数保存在节点中，实际支持项以所选模型适配器为准。</p>
      {video ? <>
        <label className="workflow-setting-field">服务等级<select aria-label="服务等级" value={data.serviceTier || 'default'} onChange={event => onChange({ serviceTier: event.target.value })}><option value="default">default</option><option value="flex">flex</option></select></label>
        <label className="workflow-setting-field">返回尾帧<select aria-label="返回尾帧" value={data.returnLastFrame === true ? 'true' : 'false'} onChange={event => onChange({ returnLastFrame: event.target.value === 'true' })}><option value="false">关闭</option><option value="true">开启</option></select></label>
        <label className="workflow-setting-field">任务有效期（秒）<input aria-label="任务有效期" type="number" min={60} max={259200} step={60} placeholder="由 Provider 默认" value={data.executionExpiresAfter ?? ''} onChange={event => onChange({ executionExpiresAfter: Number.isFinite(event.target.valueAsNumber) ? Math.round(event.target.valueAsNumber) : undefined })} /></label>
        <label className="workflow-setting-field">任务优先级<input aria-label="任务优先级" type="number" min={0} max={9} step={1} placeholder="由 Provider 默认" value={data.priority ?? ''} onChange={event => onChange({ priority: Number.isFinite(event.target.valueAsNumber) ? Math.round(event.target.valueAsNumber) : undefined })} /></label>
        <label className="workflow-setting-field">草稿模式<select aria-label="草稿模式" value={data.draft === true ? 'true' : 'false'} onChange={event => onChange({ draft: event.target.value === 'true' })}><option value="false">关闭</option><option value="true">开启</option></select></label>
      </> : null}
      <button type="button" className="workflow-settings-done" onClick={() => setOpen(false)}>完成</button>
    </div> : null}
  </div>;
}
