import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import CanvasIcon from './CanvasIcon';
import { useEditorPopover } from './useEditorPopover';

interface VideoParameterOption {
  label: string;
  value: string;
}

interface VideoParameterGroup {
  label: string;
  value: string;
  options: VideoParameterOption[];
  onChange: (value: string) => void;
}

interface VideoParameterSelectorProps {
  ariaLabel: string;
  summary: string;
  groups: VideoParameterGroup[];
  note?: string;
}

const RATIO_ORDER = ['adaptive', 'auto', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9'];

const ratioClass = (value: string) => {
  const normalized = value === 'adaptive' ? 'auto' : value;
  return normalized.replace(':', '-');
};

const ratioLabel = (value: string) => (value === 'adaptive' || value === 'auto' ? 'Auto' : value);

const isRatioGroup = (group: VideoParameterGroup) => group.label.includes('比例');
const isResolutionGroup = (group: VideoParameterGroup) => /清晰度|分辨率/.test(group.label);
const isDurationGroup = (group: VideoParameterGroup) => group.label.includes('时长');
const isAudioGroup = (group: VideoParameterGroup) => /音频|有声/.test(group.label);

const groupOrder = (group: VideoParameterGroup) => {
  if (isRatioGroup(group)) return 0;
  if (isResolutionGroup(group)) return 1;
  if (isDurationGroup(group)) return 2;
  if (isAudioGroup(group)) return 3;
  return 4;
};

const displayGroupLabel = (label: string) => {
  if (label.includes('比例')) return '比例';
  if (/清晰度|分辨率/.test(label)) return '清晰度';
  if (label.includes('时长')) return '视频时长';
  if (/音频|有声/.test(label)) return '生成音频';
  return label;
};

const displayOptionLabel = (option: VideoParameterOption) => {
  if (option.value === 'true') return '开启';
  if (option.value === 'false') return '关闭';
  return option.label;
};

const RatioGroup = ({ group }: { group: VideoParameterGroup }) => {
  const sorted = [...group.options].sort((left, right) => {
    const leftIndex = RATIO_ORDER.indexOf(left.value);
    const rightIndex = RATIO_ORDER.indexOf(right.value);
    return (leftIndex < 0 ? Number.MAX_SAFE_INTEGER : leftIndex)
      - (rightIndex < 0 ? Number.MAX_SAFE_INTEGER : rightIndex);
  });

  return (
    <div className="video-parameter-ratio-grid">
      {sorted.map((option) => (
        <button
          type="button"
          key={option.value}
          className={option.value === group.value ? 'selected' : ''}
          aria-label={`画面比例 ${ratioLabel(option.value)}`}
          aria-pressed={option.value === group.value}
          onClick={() => group.onChange(option.value)}
        >
          <span className={`video-ratio-glyph is-${ratioClass(option.value)}`} aria-hidden="true" />
          <strong>{ratioLabel(option.value)}</strong>
        </button>
      ))}
    </div>
  );
};

const ResolutionGroup = ({ group }: { group: VideoParameterGroup }) => (
  <div className="video-parameter-resolution-grid">
    {group.options.map((option) => (
      <button
        type="button"
        key={option.value}
        className={option.value === group.value ? 'selected' : ''}
        aria-pressed={option.value === group.value}
        onClick={() => group.onChange(option.value)}
      >
        {option.label.toUpperCase()}
      </button>
    ))}
  </div>
);

const DurationGroup = ({ group }: { group: VideoParameterGroup }) => {
  const numericValues = group.options
    .map((option) => Number(option.value))
    .filter((value) => Number.isFinite(value) && value > 0);
  const min = numericValues.length ? Math.min(...numericValues) : 4;
  const max = numericValues.length ? Math.max(...numericValues) : 30;
  const selected = Number(group.value);
  const sliderValue = Number.isFinite(selected) && selected >= min ? Math.min(selected, max) : min;
  const supportsAuto = group.options.some((option) => Number(option.value) < 0 || option.value === 'auto');
  const [displayValue, setDisplayValue] = useState(sliderValue);
  const draggingRef = useRef(false);

  useEffect(() => {
    setDisplayValue(sliderValue);
  }, [sliderValue]);

  const applyValue = (nextValue: number) => {
    const next = Math.max(min, Math.min(max, Math.round(nextValue)));
    setDisplayValue(next);
    group.onChange(String(next));
  };

  const updateFromPointer = (clientX: number, element: HTMLInputElement) => {
    const bounds = element.getBoundingClientRect();
    if (!bounds.width) return;
    const ratio = Math.max(0, Math.min(1, (clientX - bounds.left) / bounds.width));
    applyValue(min + ratio * (max - min));
  };

  const startDragging = (event: ReactPointerEvent<HTMLInputElement>) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    updateFromPointer(event.clientX, event.currentTarget);
  };

  const stopDragging = (event: ReactPointerEvent<HTMLInputElement>) => {
    event.stopPropagation();
    draggingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div className="video-parameter-duration">
      <div className="video-parameter-duration-head">
        <strong>{displayGroupLabel(group.label)}</strong>
        <div>
          <output>{Number.isFinite(selected) && selected > 0 ? `${displayValue}s` : 'Auto'}</output>
          {supportsAuto ? (
            <button
              type="button"
              className={!(selected > 0) ? 'selected' : ''}
              aria-pressed={!(selected > 0)}
              onClick={() => group.onChange(group.options.find((option) => Number(option.value) < 0)?.value || 'auto')}
            >
              Auto
            </button>
          ) : null}
        </div>
      </div>
      <input
        className="nodrag nopan"
        aria-label="视频时长"
        type="range"
        min={min}
        max={max}
        step={1}
        value={displayValue}
        onChange={(event) => applyValue(Number(event.target.value))}
        onInput={(event) => applyValue(Number(event.currentTarget.value))}
        onKeyDown={(event) => event.stopPropagation()}
        onPointerDown={startDragging}
        onPointerMove={(event) => {
          if (!draggingRef.current) return;
          event.stopPropagation();
          updateFromPointer(event.clientX, event.currentTarget);
        }}
        onPointerUp={stopDragging}
        onPointerCancel={stopDragging}
        onLostPointerCapture={() => { draggingRef.current = false; }}
      />
    </div>
  );
};

const ChoiceGroup = ({ group, compact = false }: { group: VideoParameterGroup; compact?: boolean }) => (
  <div className={`video-parameter-choice-grid${compact ? ' is-compact' : ''}`}>
    {group.options.map((option) => (
      <button
        type="button"
        key={option.value}
        className={option.value === group.value ? 'selected' : ''}
        aria-pressed={option.value === group.value}
        onClick={() => group.onChange(option.value)}
      >
        {option.label}
      </button>
    ))}
  </div>
);

export default function VideoParameterSelector({
  ariaLabel,
  summary,
  groups,
  note,
}: VideoParameterSelectorProps) {
  const { open, setOpen, ref, menuStyle } = useEditorPopover();
  const orderedGroups = [...groups].sort((left, right) => groupOrder(left) - groupOrder(right));

  return (
    <div ref={ref} className={`workflow-parameter-control${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="workflow-parameter-trigger"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((visible) => !visible)}
      >
        <CanvasIcon name="AspectRatio" />
        <span>{summary}</span>
        <CanvasIcon name="DownOutlined" />
      </button>
      {open ? (
        <div className="workflow-parameter-menu workflow-video-parameter-menu" style={menuStyle} role="dialog" aria-label={ariaLabel}>
          <div className="video-parameter-scroll">
            {note ? <p className="workflow-parameter-note">{note}</p> : null}
            {orderedGroups.map((group) => {
              const ratio = isRatioGroup(group);
              const resolution = isResolutionGroup(group);
              const duration = isDurationGroup(group);
              const audio = isAudioGroup(group);
              return (
                <div className={`video-parameter-group${ratio ? ' is-ratio' : ''}${duration ? ' is-duration' : ''}`} key={group.label}>
                  {!duration ? <strong>{displayGroupLabel(group.label)}</strong> : null}
                  {ratio ? <RatioGroup group={group} /> : null}
                  {resolution ? <ResolutionGroup group={group} /> : null}
                  {duration ? <DurationGroup group={group} /> : null}
                  {audio ? <ChoiceGroup group={{ ...group, options: group.options.map((option) => ({ ...option, label: displayOptionLabel(option) })) }} /> : null}
                  {!ratio && !resolution && !duration && !audio ? <ChoiceGroup group={{ ...group, options: group.options.map((option) => ({ ...option, label: displayOptionLabel(option) })) }} compact /> : null}
                </div>
              );
            })}
            <button type="button" className="workflow-parameter-done" onClick={() => setOpen(false)}>完成</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
