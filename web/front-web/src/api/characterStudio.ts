import api from './request';

export interface CharacterStudioClothingPreset {
  name: string;
  category: string;
  tone?: string;
  id?: string;
  coverUrl?: string;
  prompt?: string;
}

export interface CharacterStudioCatalog {
  clothingCategories: string[];
  clothing: CharacterStudioClothingPreset[];
  hairstyles: string[];
  hairColors: string[];
  makeupStyles: string[];
  lipColors: string[];
  accessories: string[];
  faceRetouch: Record<string, string[]>;
  features: string[];
  bodyRetouch: string[];
}

export interface CharacterStudioRolePayload {
  sourceResourceId?: string;
  name: string;
  description: string;
  coverUrl: string;
  gallery: Array<{ label: string; url: string }>;
  tags: string[];
  look: Record<string, unknown>;
  states: Array<Record<string, unknown>>;
}

export interface CharacterStudioRenderResult {
  status?: string;
  progress?: number;
  providerStatus?: string;
  message?: string;
  taskId?: string;
  providerId?: string;
  pollIntervalMs?: number;
  maxWaitMs?: number;
  assetUrl?: string;
  assetUrls?: string[];
  provider?: string;
  model?: string;
}

interface PublishedOutfitPage {
  list: Array<Required<Pick<CharacterStudioClothingPreset, 'id' | 'name' | 'category' | 'coverUrl'>> & { status: string; type: string; prompt?: string }>;
  pages: number;
}

export const characterStudioApi = {
  outfits: async (signal?: AbortSignal): Promise<CharacterStudioClothingPreset[]> => {
    const outfits: CharacterStudioClothingPreset[] = [];
    let page = 1;
    let totalPages: number;
    do {
      const result: PublishedOutfitPage = await api.get('/creative-resources', {
        params: { type: 'outfit', page, pageSize: 200 },
        signal,
      });
      if (!Array.isArray(result.list)) throw new Error('后台服装列表格式不正确');
      outfits.push(...result.list.filter(item => item.type === 'outfit' && item.status === 'published' && item.coverUrl));
      totalPages = result.pages || 1;
      page += 1;
    } while (page <= totalPages);
    return outfits;
  },
  catalog: (): Promise<CharacterStudioCatalog> => api.get('/character-studio/catalog'),
  roles: (): Promise<Array<Record<string, unknown>>> => api.get('/character-studio/roles'),
  saveRole: (payload: CharacterStudioRolePayload, id?: string): Promise<Record<string, unknown>> => (
    id ? api.put(`/character-studio/roles/${encodeURIComponent(id)}`, payload)
      : api.post('/character-studio/roles', payload)
  ),
  deleteRole: (id: string): Promise<void> => api.delete(`/character-studio/roles/${encodeURIComponent(id)}`),
  render: (payload: {
    roleId?: string;
    baseImageUrl?: string;
    garmentImageUrl?: string;
    maskImageUrl?: string;
    referenceUrls?: string[];
    look: Record<string, unknown>;
    options: Record<string, unknown>;
    mode: string;
    prompt?: string;
    model: string;
  }): Promise<CharacterStudioRenderResult> => api.post('/character-studio/renders', payload, { timeout: 180_000 }),
  poll: (payload: { providerId: string; taskId: string }): Promise<CharacterStudioRenderResult> => (
    api.post('/character-studio/renders/poll', payload)
  ),
};
