import { useState, type FormEvent } from 'react';
import { creativeResourceApi } from '../../api/creativeResource';
import { Modal } from '../../components/common/AdminUI';
import { createCreativeResourceForm, creativeResourceError, creativeResourcePayload, isCreativeMediaUrl, outfitCategories } from './creativeResourceForm';

interface OutfitBatchUploadProps {
  onClose: () => void;
  onImported: () => void;
}

interface OutfitUpload {
  file: File;
  code: string;
  coverUrl: string;
  saved: boolean;
  error?: string;
}

export default function OutfitBatchUpload({ onClose, onImported }: OutfitBatchUploadProps) {
  const [category, setCategory] = useState('');
  const [files, setFiles] = useState<OutfitUpload[]>([]);
  const [running, setRunning] = useState(false);

  const importFiles = async (event: FormEvent) => {
    event.preventDefault();
    if (!category || running || files.every(item => item.saved)) return;
    setRunning(true);
    for (const item of files) {
      if (item.saved) continue;
      let coverUrl = item.coverUrl;
      let error = '';
      try {
        if (!['image/png', 'image/jpeg', 'image/webp', 'image/avif'].includes(item.file.type) || item.file.size > 10 * 1024 * 1024) {
          throw new Error('请选择 10 MB 以内的 PNG、JPG、WebP 或 AVIF 图片');
        }
        if (!coverUrl) {
          const uploaded = await creativeResourceApi.uploadOutfitImage(item.file);
          if (!isCreativeMediaUrl(uploaded.url)) throw new Error('图片上传未返回有效地址');
          coverUrl = uploaded.url;
        }
        const name = item.file.name.replace(/\.[^.]+$/, '').trim().slice(0, 120) || '未命名服装';
        await creativeResourceApi.create(creativeResourcePayload({
          ...createCreativeResourceForm('outfit'),
          code: item.code,
          category,
          name,
          coverUrl,
        }));
      } catch (cause) {
        error = creativeResourceError(cause, '导入失败');
      }
      const result = { ...item, coverUrl, saved: !error, error };
      setFiles(current => current.map(entry => entry.code === item.code ? result : entry));
    }
    setRunning(false);
    onImported();
  };

  const savedCount = files.filter(item => item.saved).length;
  return (
    <Modal open title="批量上传服装" onClose={running ? () => {} : onClose} size="md" closeOnBackdrop={!running}>
      <form className="creative-outfit-import" onSubmit={event => { void importFiles(event); }}>
        <label>服装分类<select required disabled={running || savedCount > 0} value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">选择分类</option>{outfitCategories.map(item => <option key={item}>{item}</option>)}
        </select></label>
        <label>服装图片<input type="file" multiple accept="image/png,image/jpeg,image/webp,image/avif" disabled={running} onChange={event => {
          setFiles(Array.from(event.target.files || [], file => ({ file, code: createCreativeResourceForm('outfit').code, coverUrl: '', saved: false })));
        }} /></label>
        <p>同一批图片归入一个分类，文件名用作草稿名称。审核授权后可逐条发布。</p>
        {files.length ? <ul aria-live="polite">{files.map(item => <li key={item.code}>{item.file.name} · {item.saved ? '草稿已保存' : item.error || '待上传'}</li>)}</ul> : null}
        <div className="creative-outfit-import-actions">
          {files.length ? <small>{savedCount} / {files.length} 已保存</small> : null}
          <button type="submit" className="toolbar-btn primary" disabled={!category || running || files.every(item => item.saved)}>{running ? '上传中…' : '上传并保存草稿'}</button>
        </div>
      </form>
    </Modal>
  );
}
