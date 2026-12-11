import api from './request';
import type { SceneDraft } from '../pages/Workspace/ScenePlanning/scenePlanning';

export interface SceneNoticeSaveRequest {
  scenes: SceneDraft[];
  shootDate?: string;
  coordinator?: string;
  photographer?: string;
  actor?: string;
}

export interface SceneNoticeRecord {
  id?: string;
  projectId: string;
  version?: number;
  draft: {
    scenes?: SceneDraft[];
    [key: string]: unknown;
  };
  plan?: unknown;
  updatedAt?: string;
}

export const sceneNoticeApi = {
  get: (projectId: string): Promise<SceneNoticeRecord | null> => api.get(`/projects/${projectId}/scene-notice`),
  preview: (projectId: string, data: SceneNoticeSaveRequest): Promise<SceneNoticeRecord> =>
    api.post(`/projects/${projectId}/scene-notice/preview`, data),
  save: (projectId: string, data: SceneNoticeSaveRequest): Promise<SceneNoticeRecord> =>
    api.put(`/projects/${projectId}/scene-notice`, data),
};
