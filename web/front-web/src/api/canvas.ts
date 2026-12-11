import api from './request';

export interface CanvasItem {
  id: string;
  projectId: string;
  name: string;
  graphJson?: string | null;
  sortNo?: number;
  updateTime?: string;
}

export const canvasApi = {
  list: (projectId: string): Promise<CanvasItem[]> =>
    api.get(`/projects/${projectId}/canvases`),

  create: (projectId: string, data: { name: string; graphJson?: string }): Promise<CanvasItem> =>
    api.post(`/projects/${projectId}/canvases`, data),

  update: (id: string, data: { name?: string; graphJson?: string }): Promise<CanvasItem> =>
    api.put(`/canvases/${id}`, data),

  patchNodeData: (id: string, nodeId: string, data: Record<string, unknown>): Promise<CanvasItem> =>
    api.patch(`/canvases/${id}/nodes/${encodeURIComponent(nodeId)}/data`, data),

  remove: (id: string): Promise<void> =>
    api.delete(`/canvases/${id}`),
};
