import api from './request';
import type { VoiceProfile } from '../types/creativeResource';

export interface VoiceOption {
  speakerId: string;
  displayName: string;
  meta?: string;
}

export interface VoiceProviderCatalog {
  providerId: string;
  providerName: string;
  platform?: string;
  model?: string;
  resourceId: string;
  voices: VoiceOption[];
  supportsClone: boolean;
  supportsDesign: boolean;
}

export interface VoiceCloneRequest {
  providerId: string;
  objectKey: string;
  sampleText?: string;
  demoText?: string;
  displayName: string;
  speakerId?: string;
  language?: number;
}

export interface VoiceDesignRequest {
  providerId: string;
  textPrompt: string;
  text: string;
  displayName: string;
  speakerId?: string;
  language?: number;
}

export const ttsApi = {
  voices: (): Promise<VoiceProviderCatalog[]> => api.get('/creative-resources/voices'),
  saveCharacterVoice: (resourceId: string, profile: VoiceProfile): Promise<VoiceProfile> =>
    api.put(`/creative-resources/${resourceId}/voice`, profile),
  cloneCharacterVoice: (resourceId: string, data: VoiceCloneRequest): Promise<VoiceProfile> =>
    api.post(`/creative-resources/${resourceId}/voice/clone`, data),
  designCharacterVoice: (resourceId: string, data: VoiceDesignRequest): Promise<VoiceProfile> =>
    api.post(`/creative-resources/${resourceId}/voice/design`, data),
  designVoicePreview: (data: VoiceDesignRequest): Promise<VoiceProfile & {
    origin: VoiceProfile['origin'];
    status: VoiceProfile['status'];
  }> => api.post('/creative-resources/voices/design-preview', data),
  refreshCharacterVoice: (resourceId: string): Promise<VoiceProfile> =>
    api.post(`/creative-resources/${resourceId}/voice/refresh`),
  previewCharacterVoice: (resourceId: string, text: string): Promise<{ assetUrl: string }> =>
    api.post(`/creative-resources/${resourceId}/voice/preview`, { text }),
  previewVoice: (profile: VoiceProfile, text: string): Promise<{ assetUrl: string }> =>
    api.post('/creative-resources/voices/preview', {
      providerId: profile.providerId,
      resourceId: profile.resourceId,
      speakerId: profile.speakerId,
      displayName: profile.displayName,
      model: profile.model,
      text,
    }),
  previewEdgeVoice: (voice: string, text: string): Promise<{ url: string }> =>
    api.post('/tts/synthesize', { voice, text }),
};
