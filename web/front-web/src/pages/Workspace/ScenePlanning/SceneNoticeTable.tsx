import { FileImageOutlined } from '@ant-design/icons';
import type { SceneNoticeRow } from './scenePlanning';

interface SceneNoticeTableProps {
  rows: SceneNoticeRow[];
  onNoteChange: (sceneId: string, note: string) => void;
}

const SceneNoticeTable = ({ rows, onNoteChange }: SceneNoticeTableProps) => (
  <div className="sp-table-scroll" role="region" aria-label="场景拍摄通告表" tabIndex={0}>
    <table className="sp-table">
      <thead>
        <tr>
          <th scope="col">片场号</th>
          <th scope="col">场景规划贴图</th>
          <th scope="col">产品型号</th>
          <th scope="col">总数量</th>
          <th scope="col">备注</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 && (
          <tr>
            <td className="sp-table-empty" colSpan={5}>添加场景后，这里会自动生成通告表</td>
          </tr>
        )}
        {rows.map((row) => {
          const percent = row.plannedCount > 0
            ? Math.min(100, Math.round((row.selectedCount / row.plannedCount) * 100))
            : 0;
          return (
            <tr key={row.sceneId} className={row.overLimit ? 'is-over' : ''}>
              <th scope="row" className="sp-table-scene">
                <span className="sp-table-number">{String(row.sceneNumber).padStart(2, '0')}</span>
                <strong>{row.sceneName}</strong>
                <small>{row.selectedCount} / {row.plannedCount} 条已选</small>
              </th>
              <td>
                <div className="sp-table-thumb">
                  {row.imageUrl
                    ? <img src={row.imageUrl} alt={`${row.sceneName}场景参考`} loading="lazy" />
                    : <FileImageOutlined />}
                </div>
              </td>
              <td>
                <div className="sp-table-models">
                  {row.models.length ? row.models.map(model => (
                    <span key={model.id} className="sp-model-chip">
                      {model.name}
                      <em>× {model.count}</em>
                    </span>
                  )) : <span className="sp-table-muted">待选脚本</span>}
                </div>
              </td>
              <td>
                <div className="sp-table-qty">
                  <strong>{row.plannedCount}</strong>
                  <span>条</span>
                </div>
                <div className={`sp-table-bar ${row.overLimit ? 'is-over' : ''}`} aria-hidden="true">
                  <i style={{ width: `${percent}%` }} />
                </div>
                <small className={row.overLimit ? 'is-over' : ''}>
                  已选 {row.selectedCount}{row.overLimit ? ' · 超出计划' : ''}
                </small>
              </td>
              <td>
                <input
                  className="sp-table-note"
                  aria-label={`${row.sceneName}拍摄备注`}
                  placeholder="机位、道具、光线…"
                  maxLength={120}
                  value={row.note}
                  onChange={event => onNoteChange(row.sceneId, event.target.value)}
                />
              </td>
            </tr>
          );
        })}
      </tbody>
      {rows.length > 0 && (
        <tfoot>
          <tr>
            <th scope="row" colSpan={3}>合计 · {rows.length} 个场景</th>
            <td colSpan={2}>
              计划 {rows.reduce((sum, row) => sum + row.plannedCount, 0)} 条
              <span> · </span>
              已选 {rows.reduce((sum, row) => sum + row.selectedCount, 0)} 条
            </td>
          </tr>
        </tfoot>
      )}
    </table>
  </div>
);

export default SceneNoticeTable;
