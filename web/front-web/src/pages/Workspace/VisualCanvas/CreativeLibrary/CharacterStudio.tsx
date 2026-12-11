import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { message, Modal } from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  EditOutlined,
  ExperimentOutlined,
  IdcardOutlined,
  LoadingOutlined,
  ManOutlined,
  PictureOutlined,
  PlusOutlined,
  SearchOutlined,
  SkinOutlined,
  SmileOutlined,
  SoundOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import {
  CardsIcon,
  DropIcon,
  EyeIcon,
  EyeClosedIcon,
  GridFourIcon,
  PaintBrushIcon,
  PersonIcon,
  SelectionAllIcon,
  SmileyIcon,
  UserIcon,
  UserPlusIcon,
  TShirtIcon,
  SparkleIcon,
} from '@phosphor-icons/react';
import { assetApi, fileApi } from '../../../../api/asset';
import {
  characterStudioApi,
  type CharacterStudioCatalog,
  type CharacterStudioClothingPreset,
  type CharacterStudioRenderResult,
} from '../../../../api/characterStudio';
import { creativeResourceApi } from '../../../../api/creativeResource';
import { ttsApi, type VoiceProviderCatalog } from '../../../../api/tts';
import { workflowApi } from '../../../../api/workflow';
import { config } from '../../../../config';
import type { Asset } from '../../../../types/asset';
import type { CreativeResource, CreativeResourceImage } from '../../../../types/creativeResource';
import { characterResourceImages } from '../../../../utils/workflowCreativeResource';
import FaceMorphPreview, { createDefaultTryOnMask } from './FaceMorphPreview';
import TryOnMaskDialog from './TryOnMaskDialog';
import { isFormalOutfit, wardrobePresetImage } from './wardrobePresets';
import './character-studio.css';

interface CharacterStudioProps {
  userId?: string;
  onClose: () => void;
  onApply: (resource: CreativeResource) => void;
}

type StudioSource = 'mine' | 'official';
type StudioSection = 'basic' | 'face' | 'features' | 'body' | 'styling' | 'voice';
type CreateMode = 'description' | 'import' | 'assets';
type StudioView = 'library' | 'create' | 'editor';

interface CharacterLook {
  gender: string;
  ageGroup: string;
  era: string;
  region: string;
  bodyType: string;
  hairColor: string;
  temperament: string;
  skinTone: number;
  height: number;
  build: number;
  faceContour: number;
  eyeSize: number;
  smile: number;
  outfit: string;
  outfitResourceId?: string;
  hairstyle: string;
  makeup: string;
  makeupColor: string;
  makeupStrength: number;
  accessory: string;
  voice: string;
  voiceProviderId: string;
  voiceProvider: string;
  voiceResourceId: string;
  voiceSpeakerId: string;
  voiceModel: string;
  voiceOrigin: 'preset' | 'clone' | 'design';
  voiceStatus: 'training' | 'ready' | 'failed';
  pitch: number;
  speed: number;
  generateAssetsOnSave: boolean;
  adjustments: Record<string, number>;
  features: string[];
}

interface CharacterState {
  id: string;
  name: string;
  look: CharacterLook;
}

interface StudioRole {
  id: string;
  name: string;
  description: string;
  coverUrl: string;
  gallery: CreativeResourceImage[];
  tags: string[];
  source: StudioSource;
  baseResource?: CreativeResource;
  look: CharacterLook;
  states: CharacterState[];
}

interface DraftEnvelope {
  role: StudioRole;
  activeStateId: string;
  updatedAt: number;
}

const DEFAULT_LOOK: CharacterLook = {
  gender: '女性',
  ageGroup: '青年',
  era: '现代',
  region: '东亚',
  bodyType: '标准',
  hairColor: '黑色',
  temperament: '自然',
  skinTone: 52,
  height: 52,
  build: 48,
  faceContour: 50,
  eyeSize: 50,
  smile: 35,
  outfit: '便装',
  hairstyle: '齐肩短发',
  makeup: '素颜',
  makeupColor: '#d79b8c',
  makeupStrength: 35,
  accessory: '无',
  voice: '自然女声',
  voiceProviderId: '',
  voiceProvider: 'edge',
  voiceResourceId: '',
  voiceSpeakerId: 'zh-CN-XiaoxiaoNeural',
  voiceModel: '',
  voiceOrigin: 'preset',
  voiceStatus: 'ready',
  pitch: 50,
  speed: 50,
  generateAssetsOnSave: true,
  adjustments: {},
  features: [],
};

const SECTION_META: Array<{ key: StudioSection; label: string; short: string }> = [
  { key: 'basic', label: '基础信息', short: '基础' },
  { key: 'face', label: '脸部精修', short: '脸部' },
  { key: 'features', label: '脸部 & 身体特征', short: '特征' },
  { key: 'body', label: '身材塑形', short: '身材' },
  { key: 'styling', label: '服装造型', short: '造型' },
  { key: 'voice', label: '音色音调', short: '音色' },
];

const OUTFIT_OPTIONS = ['便装', '通勤装', '休闲装', '法式复古', '机能装', '道袍'];
const HAIR_OPTIONS = [
  '长发', '长直发', '大波浪', '波波头', '短波波头', '齐肩短发', '齐肩中短发',
  '齐耳学生短发', '高马尾', '低马尾', '双马尾', '丸子头', '半扎发', '中分',
  '空气刘海', '齐刘海', '编发', '卷发', '发带束发', '公主辫', '小辫', '脏辫',
  '手推波', '油头', '背头', '油亮背头', '寸头', '短碎发', '男童寸头', '花冠',
  '头饰一体发型', '机械配饰发型', '飞仙髻', '高髻', '双环髻', '堕马髻',
  '灵蛇髻', '将军高冠束发', '少年垂髻', '书生束发', '男道髻', '女冠道髻',
  '民族辫发', '编绳发', '超长飘发', '散发', '垂发', '半束',
];
interface StudioVoiceOption {
  key: string;
  displayName: string;
  meta: string;
  color: string;
  providerId?: string;
  provider?: string;
  resourceId?: string;
  speakerId?: string;
  model?: string;
  edgeVoice?: string;
}

const STATIC_VOICE_OPTIONS: StudioVoiceOption[] = [
  { key: 'edge:xiaoxiao', displayName: '自然女声', meta: '中文（普通话）· 女 · 自然', color: '#d7b8a2', edgeVoice: 'zh-CN-XiaoxiaoNeural' },
  { key: 'edge:xiaoyi', displayName: '清透少女音', meta: '中文（普通话）· 女 · 清透', color: '#c9a59e', edgeVoice: 'zh-CN-XiaoyiNeural' },
  { key: 'edge:yunxi', displayName: '都市男声', meta: '中文（普通话）· 男 · 都市', color: '#bca48f', edgeVoice: 'zh-CN-YunxiNeural' },
  { key: 'edge:yunjian', displayName: '沉稳旁白音', meta: '中文（普通话）· 男 · 沉稳', color: '#ad9a87', edgeVoice: 'zh-CN-YunjianNeural' },
  { key: 'edge:xiaobei', displayName: '温柔叙事音', meta: '中文（普通话）· 女 · 温柔', color: '#c8b7a4', edgeVoice: 'zh-CN-XiaobeiNeural' },
  { key: 'edge:yunyang', displayName: '明亮青年音', meta: '中文（普通话）· 男 · 明亮', color: '#b9a9a0', edgeVoice: 'zh-CN-YunyangNeural' },
];
const VOICE_COLORS = ['#d7b8a2', '#c9a59e', '#bca48f', '#ad9a87', '#c8b7a4', '#b9a9a0'];
const FACE_GROUPS: Record<string, string[]> = {
  皮肤: ['质感磨皮', 'AI 美颜（脸部）', '皮肤纹理（脸部）', '皮肤透亮', '皮肤红润', '皮肤美白', '祛斑祛痘', '祛黑眼圈'],
  眼睛: ['眼睛大小', '眼宽', '眼高', '眼距', '眼睛倾斜', '开眼角', '亮眼', '眼神光程度'],
  眉毛: ['眉毛间距', '眉毛上下', '眉峰', '眉毛粗细', '眉毛倾斜', '眉毛增强'],
  嘴唇: ['嘴巴上下', '嘴巴宽度', '嘴巴倾斜', '嘴巴大小', '嘴角调整', '丰上唇', '丰下唇', '丰唇', '祛唇纹', '唇妆增强'],
  鼻子: ['山根', '鼻梁', '鼻尖', '鼻子长短', '鼻子大小', '鼻翼'],
  脸部: ['额头', 'V 脸', '脸部轮廓流畅', '小脸', '脸部宽度', '下巴高度', '下颌', '颧骨', '太阳穴', '中庭', '下庭', '人中'],
  妆造: ['妆容强度', '眼影浓度', '腮红浓度', '口红浓度'],
};
const FACE_GROUP_ICONS = new Map([
  ['皮肤', DropIcon],
  ['眼睛', EyeIcon],
  ['眉毛', EyeClosedIcon],
  ['嘴唇', SmileyIcon],
  ['脸部', UserIcon],
  ['妆造', PaintBrushIcon],
]);

const CharacterMannequin = () => (
  <svg viewBox="0 0 150 400" aria-hidden="true">
    <path className="studio-mannequin-form" d="M75 14c15 0 24 11 24 25 0 13-5 25-14 31l1 10 24 9c10 4 15 13 17 28l8 66 7 43c1 8-9 11-12 3l-13-44-8-43-7 36 6 59-8 65-2 61 12 14c4 5 0 9-5 9H87c-5 0-7-4-7-10l1-76-6-55-6 55 1 76c0 6-2 10-7 10H45c-5 0-9-4-5-9l12-14-2-61-8-65 6-59-7-36-8 43-13 44c-3 8-13 5-12-3l7-43 8-66c2-15 7-24 17-28l24-9 1-10c-9-6-14-18-14-31 0-14 9-25 24-25Z" />
    <path className="studio-mannequin-guides" d="M75 16v209M52 40q23-9 46 0M56 56q19-7 38 0M37 97q38 15 76 0M43 122q32 15 64 0M49 177q26 12 52 0M44 210q31 14 62 0M48 263l21 5m12 0 21-5M50 302l19 2m12 0 19-2M52 346h17m12 0h17M22 153l15 2m76 0 15-2M17 184l15 3m86 0 15-3" />
  </svg>
);

const BODY_ADJUSTMENTS = ['AI 增高', '驼背', '长腿', '直角肩', '小头', '丰胸', '瘦身', '瘦肚子', '瘦手臂', '美臀', '瘦腿', '美腰', '瘦脖子', '天鹅颈', '肩膀宽度', '全身美型'];
const FEATURE_OPTIONS = ['痣', '疤痕·深', '疤痕·浅', '全脸雀斑', '脸颊雀斑', '纹身'];
const STYLING_OUTFITS = ['现代', '都市通勤', '国潮', '民国', '仙侠', '科幻', '民族', '儿童'];
const MAKEUP_STYLES = [
  '素颜', '裸妆', '日常淡妆', '韩系妆', '国潮妆', '混血妆', '混血感妆',
  '冷艳妆', '立体妆', '甜美妆', '桃花氛围妆', '复古红唇妆', '烟熏妆',
  '舞台浓妆', '金属幻彩妆', '男士精修', '儿童无妆', '老年妆', '伤妆',
  '生病妆', '丧尸妆', '鬼妆/尸妆', '戏曲生妆', '戏曲旦妆', '民国妆',
  '明素妆', '清旗妆', '秦汉红妆', '秦汉白妆', '唐飞霞妆', '唐花钿妆',
  '唐桃花妆', '唐三白妆', '唐酒晕妆', '宋珍珠花钿妆', '魏晋晓霞妆',
  '魏晋额黄妆', '魏晋梅花妆',
];
const CLOTHING_ITEMS = [
  { name: '便装', category: '现代', tone: '#d8d1c4' },
  { name: '家居服', category: '现代', tone: '#c9c2b6' },
  { name: '休闲装', category: '现代', tone: '#8d9b9b' },
  { name: '街头潮服', category: '现代', tone: '#4b4c50' },
  { name: '运动装', category: '现代', tone: '#6d8790' },
  { name: '连衣裙', category: '现代', tone: '#b98f87' },
  { name: '夹克', category: '现代', tone: '#4d5b62' },
  { name: '晚礼服', category: '现代', tone: '#716b78' },
  { name: '婚纱', category: '现代', tone: '#e3ddd6' },
  { name: '西式礼服', category: '现代', tone: '#2f3439' },
  { name: '法式复古', category: '现代', tone: '#a98d85' },
  { name: '通勤装', category: '都市通勤', tone: '#384a55' },
  { name: '职业西装', category: '都市通勤', tone: '#343d45' },
  { name: '利落西装', category: '都市通勤', tone: '#292e33' },
  { name: '制服', category: '都市通勤', tone: '#46525e' },
  { name: '军装', category: '都市通勤', tone: '#565b4e' },
  { name: 'JK制服', category: '都市通勤', tone: '#516984' },
  { name: '燕尾服', category: '都市通勤', tone: '#24272c' },
  { name: '国潮上衣', category: '国潮', tone: '#9a4b3e' },
  { name: '新中式套装', category: '国潮', tone: '#333b31' },
  { name: '长衫', category: '国潮', tone: '#5a574c' },
  { name: '圆领袍', category: '国潮', tone: '#6c4e3e' },
  { name: '大袖衫', category: '国潮', tone: '#b0aa9c' },
  { name: '改良旗袍', category: '国潮', tone: '#714a4e' },
  { name: '民国旗袍', category: '民国', tone: '#667b62' },
  { name: '学生裙装', category: '民国', tone: '#485e78' },
  { name: '学生装', category: '民国', tone: '#53657a' },
  { name: '旗袍', category: '民国', tone: '#765267' },
  { name: '仙侠长袍', category: '仙侠', tone: '#e5e4df' },
  { name: '轻纱礼服', category: '仙侠', tone: '#c9d0d2' },
  { name: '仙服', category: '仙侠', tone: '#dad9d2' },
  { name: '羽衣', category: '仙侠', tone: '#c6cbd0' },
  { name: '道袍', category: '仙侠', tone: '#727b6b' },
  { name: '法袍', category: '仙侠', tone: '#584e67' },
  { name: '未来机能服', category: '科幻', tone: '#4a5354' },
  { name: '赛博夹克', category: '科幻', tone: '#6d3f3f' },
  { name: '机能装', category: '科幻', tone: '#3f4a4d' },
  { name: '战甲', category: '科幻', tone: '#596066' },
  { name: '民族织锦', category: '民族', tone: '#765a3b' },
  { name: '刺绣长袍', category: '民族', tone: '#453c31' },
  { name: '苗族服饰', category: '民族', tone: '#4f6571' },
  { name: '蒙古族服饰', category: '民族', tone: '#6a5a3e' },
  { name: '藏族服饰', category: '民族', tone: '#744b3b' },
  { name: '游牧风', category: '民族', tone: '#796e5c' },
  { name: '儿童套装', category: '儿童', tone: '#7d8fa8' },
  { name: '学院制服', category: '儿童', tone: '#465c7c' },
  { name: '童装', category: '儿童', tone: '#8c789e' },
  { name: '儿童校服', category: '儿童', tone: '#5d7380' },
];
const DEFAULT_CATALOG: CharacterStudioCatalog = {
  clothingCategories: STYLING_OUTFITS,
  clothing: CLOTHING_ITEMS,
  hairstyles: HAIR_OPTIONS,
  hairColors: ['黑色', '深棕', '栗色', '浅棕', '奶茶', '亚麻', '银灰', '灰蓝', '白色'],
  makeupStyles: MAKEUP_STYLES,
  lipColors: ['#5c1722', '#7a2633', '#a0414f', '#b9606b', '#c98088', '#d99b9c', '#b87566', '#9a5a52', '#cab3a6', '#653f3f'],
  accessories: ['无', '耳饰', '眼镜', '帽子', '项链', '发饰', '手套', '披肩'],
  faceRetouch: FACE_GROUPS,
  features: FEATURE_OPTIONS,
  bodyRetouch: BODY_ADJUSTMENTS,
};

const storageKey = (userId?: string) => `ai-script:character-studio:v1:${userId || 'anonymous'}`;
const draftKey = (userId?: string) => `ai-script:character-studio:draft:v1:${userId || 'anonymous'}`;

const safeRead = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : fallback;
  } catch {
    return fallback;
  }
};

const safeWrite = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
};

const cloneRole = (role: StudioRole): StudioRole => structuredClone(role);
const roleSignature = (role: Pick<StudioRole, 'name' | 'coverUrl'>) => `${role.name.trim()}|${role.coverUrl.trim()}`;
const presentationImageUrl = (url?: string) => {
  const value = url?.trim();
  if (!value) return '';
  const normalized = value.replace(
    /(character-(?:lin|chen)-(?:portrait|fullbody))\.(png|jpe?g)$/i,
    '$1-trimmed.$2',
  );
  if (normalized === value) return value;
  return `${normalized}${normalized.includes('?') ? '&' : '?'}v=2`;
};

const dataUrlToFile = (dataUrl: string, filename: string) => {
  const [header, payload] = dataUrl.split(',');
  const mime = header.match(/data:([^;]+)/)?.[1] || 'image/png';
  const bytes = Uint8Array.from(atob(payload), character => character.charCodeAt(0));
  return new File([bytes], filename, { type: mime });
};

const createGarmentReferenceFile = async (name: string, tone = '#8c8b88') => {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 1024;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('浏览器不支持 Canvas');
  context.fillStyle = '#f4f2ed';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#ddd8cf';
  context.fillRect(64, 72, 640, 860);
  context.fillStyle = tone;
  context.strokeStyle = '#403d38';
  context.lineWidth = 8;
  context.beginPath();
  context.moveTo(230, 220);
  context.lineTo(118, 360);
  context.lineTo(190, 430);
  context.lineTo(248, 360);
  context.lineTo(248, 824);
  context.lineTo(520, 824);
  context.lineTo(520, 360);
  context.lineTo(578, 430);
  context.lineTo(650, 360);
  context.lineTo(538, 220);
  context.quadraticCurveTo(384, 292, 230, 220);
  context.closePath();
  context.fill();
  context.stroke();
  context.globalAlpha = 0.16;
  context.strokeStyle = '#fff';
  context.lineWidth = 3;
  for (let x = 270; x <= 500; x += 28) {
    context.beginPath();
    context.moveTo(x, 300);
    context.lineTo(x, 790);
    context.stroke();
  }
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(result => result ? resolve(result) : reject(new Error('服装参考图生成失败')), 'image/png');
  });
  return new File([blob], `${name || 'outfit'}.png`, { type: 'image/png' });
};

const lookFromPrompt = (prompt: string, fallback: CharacterLook): CharacterLook => {
  const text = prompt.toLocaleLowerCase();
  const era = /古代|古风|汉服/.test(text) ? '古代' : /未来|赛博|机能/.test(text) ? '未来' : /近代|民国/.test(text) ? '近代' : '现代';
  const outfit = OUTFIT_OPTIONS.find(option => text.includes(option.toLocaleLowerCase()))
    || (era === '未来' ? '机能装' : era === '古代' ? '道袍'
      : /长裙|礼服/.test(text) ? '法式复古' : /休闲|毛衣/.test(text) ? '休闲装'
        : /风衣|西装|衬衫|制服/.test(text) ? '通勤装' : fallback.outfit);
  const hairstyle = HAIR_OPTIONS.find(option => text.includes(option.toLocaleLowerCase()))
    || (/短发/.test(text) ? '齐肩短发' : /长发/.test(text) ? '长直发' : /马尾/.test(text) ? '低马尾' : /盘发/.test(text) ? '高髻' : fallback.hairstyle);
  return {
    ...fallback,
    gender: /男性|男士|男青年|男角色/.test(text) ? '男性' : /女性|女士|女青年|女角色/.test(text) ? '女性' : fallback.gender,
    ageGroup: /老年|老人/.test(text) ? '老年' : /中年/.test(text) ? '中年' : /少年|少女/.test(text) ? '少年' : /青年|年轻/.test(text) ? '青年' : fallback.ageGroup,
    era,
    region: /欧美|西方/.test(text) ? '欧美' : /非洲/.test(text) ? '非洲' : /中东/.test(text) ? '中东' : '东亚',
    temperament: /清冷/.test(text) ? '清冷' : /温柔|柔和/.test(text) ? '柔和' : /自信|冷静/.test(text) ? '自信' : /自然/.test(text) ? '自然' : fallback.temperament,
    outfit,
    hairstyle,
    makeup: /浓妆|妆容/.test(text) ? '职业' : /自然|清透/.test(text) ? '清透' : fallback.makeup,
  };
};

const inferLook = (resource: CreativeResource): CharacterLook => {
  const text = `${resource.name} ${resource.description} ${resource.tags.join(' ')}`;
  const ageMatch = text.match(/(\d{1,2})\s*岁/);
  const age = ageMatch ? Number(ageMatch[1]) : 28;
  const gender = resource.tags.some(tag => /男|男性/.test(tag)) || /男性| gentleman/.test(text)
    ? '男性'
    : resource.tags.some(tag => /女|女性/.test(tag)) ? '女性' : '中性';
  return {
    ...DEFAULT_LOOK,
    gender,
    ageGroup: age < 18 ? '少年' : age >= 60 ? '老年' : age >= 40 ? '中年' : '青年',
    region: /欧美|西方面孔/.test(text) ? '欧美' : /非洲/.test(text) ? '非洲' : /中东/.test(text) ? '中东' : '东亚',
    temperament: resource.tags.includes('自然') ? '自然'
      : resource.tags.includes('都市') ? '自信'
        : resource.tags.includes('清冷') ? '柔和' : '中性',
    outfit: gender === '男性' ? '通勤装' : '便装',
    hairstyle: text.includes('短发') ? '齐肩短发' : gender === '男性' ? '利落短发' : '长直发',
    voice: gender === '男性' ? '都市男声' : '自然女声',
  };
};

const resourceToRole = (resource: CreativeResource): StudioRole => {
  const look = inferLook(resource);
  const gallery = characterResourceImages(resource);
  return {
    id: resource.id,
    name: resource.name,
    description: resource.description,
    coverUrl: resource.coverUrl,
    gallery,
    tags: resource.tags,
    source: 'official',
    baseResource: resource,
    look,
    states: [{ id: 'default', name: '默认状态', look }],
  };
};

const remoteRoleToStudioRole = (value: Record<string, unknown>): StudioRole | null => {
  const id = String(value.id || '').trim();
  const coverUrl = String(value.coverUrl || '').trim();
  if (!id || !coverUrl) return null;
  const lookValue = value.look && typeof value.look === 'object' && !Array.isArray(value.look)
    ? value.look as Partial<CharacterLook>
    : {};
  const look: CharacterLook = {
    ...DEFAULT_LOOK,
    ...lookValue,
    adjustments: lookValue.adjustments && typeof lookValue.adjustments === 'object'
      ? { ...lookValue.adjustments }
      : {},
    features: Array.isArray(lookValue.features) ? lookValue.features.map(String) : [],
  };
  const gallery = Array.isArray(value.gallery)
    ? value.gallery.flatMap(item => {
      if (!item || typeof item !== 'object') return [];
      const candidate = item as Record<string, unknown>;
      const url = String(candidate.url || '').trim();
      return url ? [{ label: String(candidate.label || '角色参考'), url }] : [];
    })
    : [{ label: '角色参考', url: coverUrl }];
  const states = Array.isArray(value.states)
    ? value.states.flatMap((item, index) => {
      if (!item || typeof item !== 'object') return [];
      const state = item as Record<string, unknown>;
      const stateLook = state.look && typeof state.look === 'object' ? state.look as Partial<CharacterLook> : look;
      return [{
        id: String(state.id || `state-${index}`),
        name: String(state.name || `状态 ${index + 1}`),
        look: {
          ...look,
          ...stateLook,
          adjustments: stateLook.adjustments && typeof stateLook.adjustments === 'object' ? { ...stateLook.adjustments } : {},
          features: Array.isArray(stateLook.features) ? stateLook.features.map(String) : [],
        },
      }];
    })
    : [];
  return {
    id,
    name: String(value.name || '未命名角色'),
    description: String(value.description || ''),
    coverUrl,
    gallery: gallery.length ? gallery : [{ label: '角色参考', url: coverUrl }],
    tags: Array.isArray(value.tags) ? value.tags.map(String) : [],
    source: 'mine',
    look,
    states: states.length ? states : [{ id: 'default', name: '默认状态', look }],
  };
};

const makeLocalRole = (
  name: string,
  description: string,
  coverUrl: string,
  gallery: CreativeResourceImage[],
  look: CharacterLook,
  baseResource?: CreativeResource,
): StudioRole => ({
  id: `studio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  name: name.trim() || '新角色',
  description: description.trim(),
  coverUrl,
  gallery: gallery.length ? gallery : [{ label: '角色参考', url: coverUrl }],
  tags: [look.gender, look.ageGroup, look.era, look.region, look.temperament].filter(Boolean),
  source: 'mine',
  baseResource,
  look,
  states: [{ id: 'default', name: '默认状态', look: { ...look } }],
});

const toCreativeResource = (role: StudioRole, state: CharacterState): CreativeResource => {
  const base = role.baseResource;
  const stateSuffix = state.name === '默认状态' ? '' : ` · ${state.name}`;
  return {
    id: role.id,
    code: base?.code || `STUDIO_${role.id}`,
    type: 'character',
    name: `${role.name}${stateSuffix}`,
    category: '角色造型',
    description: role.description || base?.description || '角色造型室创建的角色',
    coverUrl: role.coverUrl,
    gallery: role.gallery.map(item => ({ ...item })),
    tags: [...new Set([...role.tags, state.look.gender, state.look.ageGroup, state.look.era, state.look.region, state.look.temperament])],
    prompt: base?.prompt || role.description,
    negativePrompt: base?.negativePrompt || '',
    config: {
      ...(base?.config || {}),
      studio: { roleId: role.id, stateId: state.id, stateName: state.name, look: state.look },
    },
    voiceProfile: base?.voiceProfile,
    status: 'published',
    sortOrder: 0,
    licenseNote: base?.licenseNote || '角色造型室本地角色资产',
    author: base?.author || '角色造型室',
  };
};

const SliderField = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) => (
  <label className="studio-slider-field">
    <span>{label}<em>{value}</em></span>
    <input type="range" min="0" max="100" value={value} onChange={event => onChange(Number(event.target.value))} />
  </label>
);

export default function CharacterStudio({ userId, onClose, onApply }: CharacterStudioProps) {
  const myStorageKey = storageKey(userId);
  const draftStorageKey = draftKey(userId);
  const initialDraft = useRef<DraftEnvelope | null>(safeRead<DraftEnvelope | null>(draftStorageKey, null));
  const [officialRoles, setOfficialRoles] = useState<StudioRole[]>([]);
  const [mineRoles, setMineRoles] = useState<StudioRole[]>(() => {
    const stored = safeRead<unknown>(myStorageKey, []);
    return Array.isArray(stored)
      ? stored.filter((item): item is StudioRole => Boolean(item && typeof item === 'object' && 'id' in item && 'coverUrl' in item))
      : [];
  });
  const [source, setSource] = useState<StudioSource>(initialDraft.current?.role.source || 'official');
  const [working, setWorking] = useState<StudioRole | null>(initialDraft.current?.role ? cloneRole(initialDraft.current.role) : null);
  const [activeStateId, setActiveStateId] = useState(initialDraft.current?.activeStateId || 'default');
  const [activeSection, setActiveSection] = useState<StudioSection>('face');
  const [faceGroup, setFaceGroup] = useState('皮肤');
  const [search, setSearch] = useState('');
  const [genderFilter, setGenderFilter] = useState('');
  const [ageFilter, setAgeFilter] = useState('');
  const [regionFilter, setRegionFilter] = useState('');
  const [view, setView] = useState<StudioView>('library');
  const [viewMode, setViewMode] = useState<'gallery' | 'grid'>('gallery');
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [stylingTab, setStylingTab] = useState<'造型' | '服装' | 'AI 生成'>('服装');
  const [outfitCategory, setOutfitCategory] = useState('现代');
  const [publishedOutfits, setPublishedOutfits] = useState<CharacterStudioClothingPreset[]>([]);
  const [stylingPrompt, setStylingPrompt] = useState('');
  const [voiceTab, setVoiceTab] = useState<'音色库' | '我的音色' | 'AI 生成'>('音色库');
  const [voiceCatalogs, setVoiceCatalogs] = useState<VoiceProviderCatalog[]>([]);
  const [voiceCatalogStatus, setVoiceCatalogStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [voiceBusy, setVoiceBusy] = useState('');
  const [voicePrompt, setVoicePrompt] = useState('');
  const [designProviderId, setDesignProviderId] = useState('');
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(Boolean(initialDraft.current));
  const [previewMode, setPreviewMode] = useState<'half' | 'full'>('half');
  const [multiSelect, setMultiSelect] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [createMode, setCreateMode] = useState<CreateMode | null>(null);
  const [createPrompt, setCreatePrompt] = useState('');
  const [createName, setCreateName] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [generationProgress, setGenerationProgress] = useState(0);
  const [generationStage, setGenerationStage] = useState('');
  const [myAssets, setMyAssets] = useState<Asset[]>([]);
  const [assetsLoading, setAssetsLoading] = useState(false);
  const [assetPickTab, setAssetPickTab] = useState<'history' | 'saved' | 'uploaded'>('history');
  const [roleAssetsOpen, setRoleAssetsOpen] = useState(false);
  const [garmentPreviewUrl, setGarmentPreviewUrl] = useState('');
  const [garmentImageUrl, setGarmentImageUrl] = useState('');
  const [tryOnMaskUrl, setTryOnMaskUrl] = useState('');
  const [tryOnMaskOpen, setTryOnMaskOpen] = useState(false);
  const [garmentBusy, setGarmentBusy] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [studioCatalog, setStudioCatalog] = useState<CharacterStudioCatalog>(DEFAULT_CATALOG);
  const [comparing, setComparing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const assetsRequestedRef = useRef(false);
  const garmentInputRef = useRef<HTMLInputElement>(null);
  const garmentUploadId = useRef(0);
  const libraryScrollRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<{ past: StudioRole[]; future: StudioRole[] }>({ past: [], future: [] });
  const compareCoverRef = useRef(initialDraft.current?.role.coverUrl || '');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (activeSection !== 'styling' || config.useMock) return;
    const controller = new AbortController();
    void characterStudioApi.outfits(controller.signal)
      .then(items => { if (!controller.signal.aborted) setPublishedOutfits(items); })
      .catch(() => { if (!controller.signal.aborted) message.warning('后台服装加载失败，可继续使用内置服装'); });
    return () => controller.abort();
  }, [activeSection]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void creativeResourceApi.list({ type: 'character', page: 1, pageSize: 36 }, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        const roles = result.list.map(resourceToRole);
        setOfficialRoles(roles);
        setWorking(current => {
          if (current || !roles[0]) return current;
          compareCoverRef.current = roles[0].coverUrl;
          return cloneRole(roles[0]);
        });
        if (!initialDraft.current && roles[0]) {
          setSource('official');
          setActiveStateId('default');
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) message.error('官方角色库加载失败，请稍后重试');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (config.useMock) return;
    void characterStudioApi.catalog()
      .then(value => {
        if (value?.clothing?.length) setStudioCatalog({ ...DEFAULT_CATALOG, ...value });
      })
      .catch(() => message.warning('角色造型预设加载失败，已使用本地预设'));
    void characterStudioApi.roles()
      .then(values => {
        const remoteRoles = values.flatMap(value => {
          const role = remoteRoleToStudioRole(value);
          return role ? [role] : [];
        });
        if (remoteRoles.length) {
          const remoteSignatures = new Set(remoteRoles.map(roleSignature));
          const remoteNames = new Set(remoteRoles.map(role => role.name.trim()));
          setMineRoles(current => {
            const byId = new Map([...current, ...remoteRoles].map(role => [role.id, role]));
            return [...byId.values()]
              .filter(role => (
                /^\d+$/.test(role.id)
                || (!remoteSignatures.has(roleSignature(role)) && !remoteNames.has(role.name.trim()))
              ))
              .sort((left, right) => right.id.localeCompare(left.id));
          });
          setWorking(current => {
            if (!current || /^\d+$/.test(current.id)) return current;
            const remote = remoteRoles.find(role => roleSignature(role) === roleSignature(current));
            return remote ? { ...remote, baseResource: current.baseResource } : current;
          });
        }
      })
      .catch(() => message.warning('我的角色加载失败，将暂时使用本机草稿'));
  }, []);

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    const focusRoot = () => shellRef.current;
    const focusables = () => Array.from(focusRoot()?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
    ) || []).filter(element => element.getClientRects().length);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (view !== 'library') {
          setCreateMode(null);
          setView('library');
        } else onCloseRef.current();
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown, true);
    const focusFrame = window.requestAnimationFrame(() => {
      const root = focusRoot();
      const initialTarget = view === 'create' && createMode === 'description'
        ? root?.querySelector<HTMLTextAreaElement>('.studio-create-prompt textarea')
        : closeRef.current;
      (initialTarget || closeRef.current)?.focus();
    });
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKeyDown, true);
      if (previousFocus?.isConnected) previousFocus.focus();
      else document.querySelector<HTMLElement>('[aria-label="角色造型室"]')?.focus();
    };
  }, [createMode, view]);

  useEffect(() => {
    if (!working || !dirty) return;
    const timer = window.setTimeout(() => {
      safeWrite(draftStorageKey, { role: working, activeStateId, updatedAt: Date.now() } satisfies DraftEnvelope);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [activeStateId, dirty, draftStorageKey, working]);

  useEffect(() => {
    if (createMode !== 'assets' || assetsRequestedRef.current) return;
    assetsRequestedRef.current = true;
    setAssetsLoading(true);
    void assetApi.list({ page: 1, pageSize: 36, type: 'character' })
      .then(result => setMyAssets((result.list || []).filter(asset => Boolean(asset.previewUrl))))
      .catch(() => setMyAssets([]))
      .finally(() => setAssetsLoading(false));
  }, [createMode]);

  useEffect(() => {
    if (activeSection !== 'voice' || voiceCatalogStatus !== 'idle') return;
    setVoiceCatalogStatus('loading');
    void ttsApi.voices()
      .then(values => {
        const catalogs = values || [];
        setVoiceCatalogs(catalogs);
        setDesignProviderId(catalogs.find(item => item.supportsDesign)?.providerId || '');
        setVoiceCatalogStatus('ready');
      })
      .catch(() => {
        setVoiceCatalogs([]);
        setVoiceCatalogStatus('error');
      });
  }, [activeSection, voiceCatalogStatus]);

  const filterRole = useMemo(() => {
    const keyword = search.trim().toLocaleLowerCase();
    return (role: StudioRole) => (
      (!keyword || `${role.name} ${role.description} ${role.tags.join(' ')}`.toLocaleLowerCase().includes(keyword))
      && (!genderFilter || role.look.gender === genderFilter)
      && (!ageFilter || role.look.ageGroup === ageFilter)
      && (!regionFilter || role.look.region === regionFilter)
    );
  }, [ageFilter, genderFilter, regionFilter, search]);
  const filteredMine = useMemo(() => mineRoles.filter(filterRole), [filterRole, mineRoles]);
  const filteredOfficial = useMemo(() => officialRoles.filter(filterRole), [filterRole, officialRoles]);
  const activeState = working?.states.find(state => state.id === activeStateId) || working?.states[0];
  const activeLook = activeState?.look || working?.look || DEFAULT_LOOK;
  const availableVoices = useMemo<StudioVoiceOption[]>(() => {
    const providerVoices = voiceCatalogs.flatMap((catalog, catalogIndex) => catalog.voices.map((voice, voiceIndex) => ({
      key: `${catalog.providerId}:${voice.speakerId}`,
      displayName: voice.displayName,
      meta: voice.meta || `${catalog.providerName}${catalog.platform ? ` · ${catalog.platform}` : ''}`,
      color: VOICE_COLORS[(catalogIndex + voiceIndex) % VOICE_COLORS.length],
      providerId: catalog.providerId,
      provider: catalog.platform,
      resourceId: catalog.resourceId,
      speakerId: voice.speakerId,
      model: catalog.model,
    })));
    return [...providerVoices, ...STATIC_VOICE_OPTIONS];
  }, [voiceCatalogs]);
  const visibleFeatureOptions = [
    ...studioCatalog.features,
    ...activeLook.features.filter(feature => !studioCatalog.features.includes(feature)),
  ];
  const assetChoices = assetPickTab === 'history'
    ? (working?.gallery.length ? working.gallery : working ? [{ label: '当前角色', url: working.coverUrl }] : [])
    : assetPickTab === 'saved'
      ? mineRoles.map(role => ({ label: role.name, url: role.coverUrl }))
      : myAssets.flatMap(asset => asset.previewUrl ? [{ label: asset.name, url: asset.previewUrl }] : []);
  const currentVoice = availableVoices.find(option => (
    activeLook.voiceProviderId
      ? option.providerId === activeLook.voiceProviderId && option.speakerId === activeLook.voiceSpeakerId
      : option.displayName === activeLook.voice
  )) || {
    key: `current:${activeLook.voiceSpeakerId || activeLook.voice}`,
    displayName: activeLook.voice,
    meta: activeLook.voiceOrigin === 'design' ? 'AI 设计音色' : activeLook.voiceOrigin === 'clone' ? '复刻音色' : '当前角色音色',
    color: '#c7b6a7',
    providerId: activeLook.voiceProviderId,
    provider: activeLook.voiceProvider,
    resourceId: activeLook.voiceResourceId,
    speakerId: activeLook.voiceSpeakerId,
    model: activeLook.voiceModel,
    edgeVoice: activeLook.voiceProviderId ? undefined : activeLook.voiceSpeakerId,
  } satisfies StudioVoiceOption;
  const fullBodyImage = working?.gallery.find(image => image.label === '全身图')?.url;
  const portraitImage = working?.coverUrl === fullBodyImage
    ? working?.gallery.find(image => /面部特写|独立肖像|肖像参考/.test(image.label))?.url || working?.coverUrl
    : working?.coverUrl;
  const outfitBaseImage = presentationImageUrl(fullBodyImage || working?.coverUrl);
  const outfitProviderImage = outfitBaseImage.startsWith('/creative-library/') ? outfitBaseImage.split('?')[0] : outfitBaseImage;
  const activeStageImage = previewMode === 'full' ? outfitBaseImage : presentationImageUrl(portraitImage);
  const clothingPresets = [...publishedOutfits, ...studioCatalog.clothing];
  const clothingCategories = [...new Set([
    ...publishedOutfits.map(item => item.category),
    ...studioCatalog.clothingCategories,
    ...(studioCatalog.clothing.some(item => isFormalOutfit(item.name)) ? ['礼服'] : []),
  ])];
  const visibleOutfits = clothingPresets.filter(item =>
    outfitCategory === '礼服' ? isFormalOutfit(item.name) : item.category === outfitCategory);
  const selectedOutfit = activeLook.outfitResourceId
    ? publishedOutfits.find(item => item.id === activeLook.outfitResourceId)
    : studioCatalog.clothing.find(item => item.name === activeLook.outfit);
  const setAdjustment = (label: string, value: number) => {
    updateLook({ adjustments: { ...activeLook.adjustments, [label]: value } });
  };
  const adjustmentAverage = (...labels: string[]) => labels.reduce((total, label) => total + Number(activeLook.adjustments[label] || 0), 0) / Math.max(labels.length, 1);
  const smoothing = adjustmentAverage('质感磨皮', 'AI 美颜（脸部）', '皮肤纹理（脸部）') / 100;
  const brightening = adjustmentAverage('皮肤透亮', '皮肤美白', '皮肤红润') / 100;
  const eyeLift = adjustmentAverage('眼睛大小', '亮眼', '眼高') / 100;
  const slimming = adjustmentAverage('瘦身', '瘦肚子', '瘦腰', '美腰', '瘦腿', '全身美型') / 100;
  const heightBoost = adjustmentAverage('AI 增高', '长腿') / 100;
  const previewStyle = {
    filter: `saturate(${0.78 + activeLook.makeupStrength / 280}) brightness(${0.92 + activeLook.skinTone / 900 + brightening * 0.08}) contrast(${0.94 + activeLook.faceContour / 900 + eyeLift * 0.06}) blur(${smoothing * 0.45}px)`,
    transform: `scale(${Math.max(0.9, 1 + activeLook.build * 0.0008 - slimming * 0.055)}, ${Math.max(0.94, 1 + activeLook.height * 0.0004 + heightBoost * 0.035)})`,
  };
  const rolePayload = (role: StudioRole) => ({
    sourceResourceId: role.baseResource?.id,
    name: role.name,
    description: role.description,
    coverUrl: role.coverUrl,
    gallery: role.gallery,
    tags: role.tags,
    look: role.look as unknown as Record<string, unknown>,
    states: role.states.map(state => ({
      id: state.id,
      name: state.name,
      look: state.look as unknown as Record<string, unknown>,
    })),
  });

  const resolveImageModel = async () => {
    const models = await workflowApi.getModels().catch(() => []);
    const imageModels = models.filter(model => model.providerType === 'image' || model.providerType === 'vision');
    const imageModel = imageModels.find(model => /comfyui/i.test(`${model.platform || ''} ${model.providerName || ''}`))
      || imageModels[0];
    if (!imageModel) throw new Error('尚未配置可用的图像生成模型');
    return imageModel;
  };

  const generateStudioImage = async (payload: {
    mode: 'character' | 'outfit' | 'face' | 'body';
    prompt: string;
    look: CharacterLook;
    baseImageUrl?: string;
    referenceUrls?: string[];
    garmentImageUrl?: string;
    maskImageUrl?: string;
  }) => {
    setGenerationStage('正在准备角色参考图…');
    setGenerationProgress(6);
    if (config.useMock) {
      await new Promise(resolve => window.setTimeout(resolve, 650));
      setGenerationProgress(100);
      setGenerationStage('角色已生成');
      return working?.coverUrl || '/creative-library/character-lin-portrait.png';
    }
    const imageModel = await resolveImageModel();
    const isComfyUi = /comfyui/i.test(`${imageModel.platform || ''} ${imageModel.providerName || ''}`);
    let effectiveGarmentImageUrl = payload.garmentImageUrl;
    let effectiveMaskImageUrl = payload.maskImageUrl;
    if (!effectiveGarmentImageUrl && payload.mode === 'outfit') {
      const preset = payload.look.outfitResourceId
        ? publishedOutfits.find(item => item.id === payload.look.outfitResourceId)
        : undefined;
      if (payload.look.outfitResourceId && !preset?.coverUrl) throw new Error('所选后台服装暂不可用，请重新选择');
      const reference = wardrobePresetImage(payload.look.outfit);
      if (preset?.coverUrl) {
        effectiveGarmentImageUrl = preset.coverUrl;
      } else if (reference || isComfyUi) {
        setGenerationStage('正在准备服装参考图…');
        const clothing = studioCatalog.clothing.find(item => item.name === payload.look.outfit);
        let file: File;
        if (reference) {
          const response = await fetch(reference);
          if (!response.ok) throw new Error('无法读取所选服装的参考图');
          file = new File([await response.blob()], 'outfit-reference.jpg', { type: 'image/jpeg' });
        } else {
          file = await createGarmentReferenceFile(payload.look.outfit, clothing?.tone);
        }
        effectiveGarmentImageUrl = (await fileApi.upload(file, 'character-studio/garments')).url;
        if (!effectiveGarmentImageUrl) throw new Error('服装参考图上传失败');
      }
    }
    if (isComfyUi && payload.mode === 'outfit' && !effectiveMaskImageUrl && payload.baseImageUrl) {
      setGenerationStage('正在生成换装遮罩…');
      const maskDataUrl = await createDefaultTryOnMask(payload.baseImageUrl, Boolean(fullBodyImage));
      effectiveMaskImageUrl = (await fileApi.upload(
        dataUrlToFile(maskDataUrl, `try-on-mask-${Date.now()}.png`),
        'character-studio/masks',
      )).url;
    }
    setGenerationStage('正在提交生成任务…');
    setGenerationProgress(12);
    const roleId = working?.source === 'mine' && /^\d+$/.test(working.id) ? working.id : undefined;
    let result: CharacterStudioRenderResult = await characterStudioApi.render({
      roleId,
      baseImageUrl: payload.baseImageUrl,
      garmentImageUrl: effectiveGarmentImageUrl,
      maskImageUrl: effectiveMaskImageUrl,
      referenceUrls: payload.referenceUrls,
      look: payload.look as unknown as Record<string, unknown>,
      options: {
        aspectRatio: '9:16',
        size: '1024x1536',
        resolution: '2K',
        quality: '高画质',
        count: 1,
      },
      mode: payload.mode,
      prompt: payload.prompt,
      model: imageModel.model,
    });
    setGenerationProgress(Math.max(18, Number(result.progress) || 18));
    setGenerationStage(result.status === 'pending' ? '角色正在生成…' : '正在整理生成结果…');
    const deadline = Date.now() + Math.min(300_000, Math.max(30_000, Number(result.maxWaitMs) || 180_000));
    while (!result.assetUrl) {
      if (result.status === 'failed' || result.status === 'error' || result.status === 'canceled') {
        throw new Error(result.message || '角色生成失败');
      }
      if (!result.providerId || !result.taskId) {
        throw new Error('图片任务已提交，但未返回异步任务编号');
      }
      if (Date.now() >= deadline) {
        throw new Error('角色生成超时，可稍后在生成历史中查看结果');
      }
      await new Promise(resolve => window.setTimeout(resolve, Math.max(1_000, Number(result.pollIntervalMs) || 2_000)));
      result = await characterStudioApi.poll({
        providerId: result.providerId,
        taskId: result.taskId,
      });
      setGenerationProgress(Math.max(22, Math.min(96, Number(result.progress) || 0)));
    }
    setGenerationProgress(100);
    setGenerationStage('角色已生成');
    return result.assetUrl;
  };

  const recordHistory = (role: StudioRole) => {
    const history = historyRef.current;
    history.past.push(cloneRole(role));
    if (history.past.length > 50) history.past.shift();
    history.future = [];
  };

  const resetHistory = (role?: StudioRole | null) => {
    historyRef.current = { past: [], future: [] };
    compareCoverRef.current = role?.coverUrl || '';
  };

  const undo = () => {
    if (!working || !historyRef.current.past.length) return;
    const previous = historyRef.current.past.pop();
    if (!previous) return;
    historyRef.current.future.push(cloneRole(working));
    setWorking(cloneRole(previous));
    setActiveStateId(previous.states.some(state => state.id === activeStateId) ? activeStateId : previous.states[0]?.id || 'default');
    setDirty(true);
    setSaveState('idle');
  };

  const redo = () => {
    if (!working || !historyRef.current.future.length) return;
    const next = historyRef.current.future.pop();
    if (!next) return;
    historyRef.current.past.push(cloneRole(working));
    setWorking(cloneRole(next));
    setActiveStateId(next.states.some(state => state.id === activeStateId) ? activeStateId : next.states[0]?.id || 'default');
    setDirty(true);
    setSaveState('idle');
  };

  const updateLook = (patch: Partial<CharacterLook>) => {
    setWorking(current => {
      if (!current) return current;
      recordHistory(current);
      const nextLook = { ...current.look, ...patch };
      return {
        ...current,
        look: nextLook,
        states: current.states.map(state => state.id === activeStateId ? { ...state, look: { ...state.look, ...patch } } : state),
      };
    });
    setDirty(true);
    setSaveState('idle');
  };

  const updateMeta = (patch: Partial<Pick<StudioRole, 'name' | 'description'>>) => {
    setWorking(current => {
      if (!current) return current;
      recordHistory(current);
      return { ...current, ...patch };
    });
    setDirty(true);
    setSaveState('idle');
  };

  const chooseRole = (role: StudioRole) => {
    if (multiSelect) {
      setSelectedIds(current => current.includes(role.id) ? current.filter(id => id !== role.id) : [...current, role.id]);
      return;
    }
    clearGarmentReference();
    setTryOnMaskUrl('');
    setStylingPrompt('');
    setWorking(cloneRole(role));
    setActiveStateId(role.states[0]?.id || 'default');
    resetHistory(role);
    setDirty(false);
    setSaveState('idle');
    window.requestAnimationFrame(() => {
      libraryScrollRef.current
        ?.querySelector<HTMLElement>(`[data-role-id="${CSS.escape(role.id)}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    });
  };

  const switchSource = (nextSource: StudioSource) => {
    setSource(nextSource);
    setSearch('');
    clearGarmentReference();
    setTryOnMaskUrl('');
    setStylingPrompt('');
    const nextRoles = nextSource === 'official' ? officialRoles : mineRoles;
    const first = nextRoles[0];
    if (first) {
      setWorking(cloneRole(first));
      setActiveStateId(first.states[0]?.id || 'default');
      resetHistory(first);
      setDirty(false);
      setSaveState('idle');
    } else {
      setWorking(null);
      setActiveStateId('default');
      resetHistory();
    }
  };

  const saveRole = async (): Promise<StudioRole | undefined> => {
    if (!working) return undefined;
    setSaveState('saving');
    const preparedWorking = activeLook.generateAssetsOnSave
      ? {
        ...working,
        gallery: working.gallery.some(item => item.url === working.coverUrl)
          ? working.gallery
          : [{ label: `${activeState?.name || '当前状态'} · 造型资产`, url: working.coverUrl }, ...working.gallery],
      }
      : working;
    const id = working.source === 'official' ? `studio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` : working.id;
    let saved: StudioRole = {
      ...cloneRole(preparedWorking),
      id,
      source: 'mine',
      baseResource: working.baseResource ? structuredClone(working.baseResource) : undefined,
    };
    if (!config.useMock) {
      try {
        const remoteId = working.source === 'mine' && /^\d+$/.test(working.id) ? working.id : undefined;
        const result = await characterStudioApi.saveRole(rolePayload(saved), remoteId);
        const remote = remoteRoleToStudioRole(result);
        if (remote) saved = { ...remote, baseResource: saved.baseResource };
      } catch (error) {
        setSaveState('idle');
        message.error(`角色保存失败：${error instanceof Error ? error.message : '请稍后重试'}`);
        return undefined;
      }
    }
    const savedSignature = roleSignature(saved);
    const nextRoles = [
      saved,
      ...mineRoles.filter(role => (
        role.id !== saved.id
        && !(role.source === 'mine' && !/^\d+$/.test(role.id) && roleSignature(role) === savedSignature)
      )),
    ];
    setMineRoles(nextRoles);
    if (!safeWrite(myStorageKey, nextRoles)) {
      setSaveState('idle');
      message.error('角色保存失败，本机存储空间可能不足');
      return undefined;
    }
    setWorking(saved);
    resetHistory(saved);
    setSource('mine');
    setDirty(false);
    setSaveState('saved');
    try { localStorage.removeItem(draftStorageKey); } catch { /* noop */ }
    window.setTimeout(() => setSaveState('idle'), 1400);
    message.success(working.source === 'official' ? '已复制并保存到我的角色库' : '角色修改已保存');
    return saved;
  };

  const stopVoicePreview = () => {
    audioRef.current?.pause();
    audioRef.current = null;
    window.speechSynthesis?.cancel();
  };

  const playAudio = async (url: string) => {
    if (!url) return;
    stopVoicePreview();
    const audio = new Audio(url);
    audioRef.current = audio;
    await audio.play();
  };

  const chooseVoice = (option: StudioVoiceOption) => {
    updateLook({
      voice: option.displayName,
      voiceProviderId: option.providerId || '',
      voiceProvider: option.provider || 'edge',
      voiceResourceId: option.resourceId || '',
      voiceSpeakerId: option.speakerId || option.edgeVoice || '',
      voiceModel: option.model || '',
      voiceOrigin: 'preset',
      voiceStatus: 'ready',
    });
  };

  const previewVoiceOption = async (option: StudioVoiceOption, force = false) => {
    if (voiceBusy && !force) return;
    setVoiceBusy(option.key);
    const text = `你好，我是${working?.name || '角色'}。${activeLook.temperament}、${activeLook.ageGroup}的声线。`;
    try {
      if (option.providerId && option.speakerId) {
        const result = await ttsApi.previewVoice({
          providerId: option.providerId,
          provider: option.provider,
          resourceId: option.resourceId || '',
          speakerId: option.speakerId,
          displayName: option.displayName,
          model: option.model,
          status: 'ready',
          origin: 'preset',
        }, text);
        await playAudio(result.assetUrl);
      } else if (option.edgeVoice) {
        const result = await ttsApi.previewEdgeVoice(option.edgeVoice, text);
        await playAudio(result.url);
      } else {
        throw new Error('音色暂不支持试听');
      }
    } catch {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'zh-CN';
        utterance.pitch = 0.6 + activeLook.pitch / 90;
        utterance.rate = 0.65 + activeLook.speed / 150;
        window.speechSynthesis.speak(utterance);
        message.info('云端试听暂不可用，已切换到浏览器本地音色预览');
      } else {
        message.error('音色试听失败，请检查 TTS Provider 配置');
      }
    } finally {
      setVoiceBusy('');
    }
  };

  const designCharacterVoice = async () => {
    if (!voicePrompt.trim() || voiceBusy) return;
    const provider = voiceCatalogs.find(item => item.providerId === designProviderId && item.supportsDesign)
      || voiceCatalogs.find(item => item.supportsDesign);
    if (!provider) {
      message.warning('当前没有支持 AI 音色设计的 TTS Provider');
      return;
    }
    setVoiceBusy('design');
    try {
      const demoText = `你好，我是${working?.name || '角色'}。`;
      const profile = await ttsApi.designVoicePreview({
        providerId: provider.providerId,
        textPrompt: voicePrompt.trim(),
        text: demoText,
        displayName: `${working?.name || '角色'} · AI 音色`,
        language: 0,
      });
      const option: StudioVoiceOption = {
        key: `design:${profile.speakerId}`,
        displayName: profile.displayName || `${working?.name || '角色'} · AI 音色`,
        meta: profile.status === 'training' ? 'AI 音色 · 训练中' : 'AI 设计音色',
        color: '#d2b8a3',
        providerId: profile.providerId,
        provider: profile.provider,
        resourceId: profile.resourceId,
        speakerId: profile.speakerId,
        model: profile.model,
      };
      updateLook({
        voice: option.displayName,
        voiceProviderId: option.providerId || '',
        voiceProvider: option.provider || provider.platform || '',
        voiceResourceId: option.resourceId || '',
        voiceSpeakerId: option.speakerId || '',
        voiceModel: option.model || '',
        voiceOrigin: 'design',
        voiceStatus: profile.status || 'ready',
      });
      setVoicePrompt('');
      message.success(profile.status === 'training' ? 'AI 音色已提交训练' : 'AI 音色已生成');
      if (profile.status !== 'failed') await previewVoiceOption(option, true);
    } catch (error) {
      message.error(`AI 音色生成失败：${error instanceof Error ? error.message : '请稍后重试'}`);
    } finally {
      setVoiceBusy('');
    }
  };

  const addCustomFeature = () => {
    let featureName = '';
    Modal.confirm({
      title: '添加自定义特征',
      icon: null,
      content: <input
        aria-label="自定义特征名称"
        placeholder="例如：左眉骨划痕、锁骨纹身"
        autoFocus
        onChange={event => { featureName = event.target.value; }}
        style={{ width: '100%', marginTop: 12, padding: '8px 10px', border: '1px solid #444', borderRadius: 8, background: '#202020', color: '#eee' }}
      />,
      okText: '添加',
      cancelText: '取消',
      onOk: () => {
        const value = featureName.trim();
        if (!value) return Promise.reject(new Error('请输入特征名称'));
        updateLook({ features: [...new Set([...activeLook.features, value])] });
      },
    });
  };

  const switchState = (stateId: string) => {
    setActiveStateId(stateId);
    setWorking(current => {
      const state = current?.states.find(item => item.id === stateId);
      return current && state ? { ...current, look: { ...state.look } } : current;
    });
  };

  const smartAdjustSection = () => {
    if (!working) return;
    const recommendedFaceAdjustments: Record<string, number> = {
      质感磨皮: 18,
      'AI 美颜（脸部）': 49,
      '皮肤纹理（脸部）': 6,
      皮肤透亮: 20,
      皮肤红润: 12,
      皮肤美白: 16,
      祛斑祛痘: 18,
      祛黑眼圈: 14,
      眼睛大小: 50,
      眼宽: 50,
      眼高: 50,
      眼距: 50,
      嘴巴上下: 50,
      嘴巴宽度: 50,
      嘴角调整: 52,
      脸部轮廓流畅: 18,
      小脸: 14,
      下颌: 12,
    };
    const recommendedBodyAdjustments: Record<string, number> = {
      'AI 增高': 12,
      长腿: 15,
      直角肩: 12,
      小头: 8,
      瘦身: 12,
      瘦腿: 10,
      美腰: 10,
      天鹅颈: 8,
      全身美型: 16,
    };
    if (activeSection === 'face') {
      const labels = studioCatalog.faceRetouch[faceGroup] || [];
      const nextAdjustments = { ...activeLook.adjustments };
      labels.forEach(label => {
        nextAdjustments[label] = recommendedFaceAdjustments[label] ?? 50;
      });
      updateLook({
        faceContour: 58,
        eyeSize: 52,
        smile: 42,
        makeupStrength: Math.max(activeLook.makeupStrength, 28),
        adjustments: nextAdjustments,
      });
    } else if (activeSection === 'body') {
      const nextAdjustments = { ...activeLook.adjustments };
      studioCatalog.bodyRetouch.forEach((label, index) => {
        nextAdjustments[label] = recommendedBodyAdjustments[label] ?? Math.max(6, 14 - index);
      });
      updateLook({ height: 56, build: 48, adjustments: nextAdjustments });
    } else if (activeSection === 'features') {
      updateLook({ features: Array.from(new Set([...activeLook.features, '疤痕·浅'])) });
    } else if (activeSection === 'styling') {
      updateLook({
        hairstyle: activeLook.hairstyle || '齐肩短发',
        hairColor: activeLook.hairColor || '黑色',
        makeupStrength: Math.max(activeLook.makeupStrength, 35),
      });
    } else if (activeSection === 'voice') {
      updateLook({ pitch: 50, speed: 52 });
    } else {
      updateLook({ skinTone: 54, height: 54, build: 48, bodyType: '标准' });
    }
    message.success(`${SECTION_META.find(section => section.key === activeSection)?.label || '当前项目'}已智能调整`);
  };

  const closeWithDraft = () => {
    if (working && dirty) {
      safeWrite(draftStorageKey, { role: working, activeStateId, updatedAt: Date.now() } satisfies DraftEnvelope);
    }
    onClose();
  };

  const createRole = (
    coverUrl: string,
    gallery: CreativeResourceImage[],
    baseResource?: CreativeResource,
    lookOverride?: CharacterLook,
  ) => {
    const look = lookOverride || (working
      ? { ...activeLook, gender: activeLook.gender, ageGroup: activeLook.ageGroup }
      : { ...DEFAULT_LOOK });
    const role = makeLocalRole(
      createName || `新角色 ${mineRoles.length + 1}`,
      createPrompt || '在角色造型室创建的个人角色',
      coverUrl,
      gallery,
      look,
      baseResource || working?.baseResource,
    );
    const nextRoles = [role, ...mineRoles];
    setMineRoles(nextRoles);
    safeWrite(myStorageKey, nextRoles);
    setWorking(role);
    setSource('mine');
    setActiveStateId('default');
    resetHistory(role);
    setDirty(false);
    setCreateMode(null);
    setView('editor');
    if (!config.useMock) {
      void characterStudioApi.saveRole(rolePayload(role)).then(result => {
        const remote = remoteRoleToStudioRole(result);
        if (!remote) return;
        setMineRoles(current => [remote, ...current.filter(item => item.id !== role.id && item.id !== remote.id)]);
        setWorking(current => current?.id === role.id ? remote : current);
        safeWrite(myStorageKey, [remote, ...mineRoles.filter(item => item.id !== role.id && item.id !== remote.id)]);
      }).catch(() => message.warning('角色已保存在本机，但同步到后端失败'));
    }
    setCreateName('');
    setCreatePrompt('');
    message.success('角色已创建，可继续精修');
  };

  const createFromDescription = async () => {
    if (!createPrompt.trim()) {
      message.warning('请先描述角色特征');
      return;
    }
    const base = working?.baseResource || officialRoles[0]?.baseResource;
    let coverUrl = working?.coverUrl || officialRoles[0]?.coverUrl || '/creative-library/character-lin-portrait.png';
    let gallery = working?.gallery.length
      ? working.gallery.map(item => ({ ...item }))
      : officialRoles[0]?.gallery.map(item => ({ ...item })) || [{ label: '角色参考', url: coverUrl }];
    setCreateBusy(true);
    try {
      const look = lookFromPrompt(createPrompt, activeLook);
      coverUrl = await generateStudioImage({
        mode: 'character',
        prompt: createPrompt,
        look,
      });
      gallery = [{ label: '角色生成', url: coverUrl }];
      createRole(coverUrl, gallery, base, look);
      setCreateName('');
      setCreatePrompt('');
      message.success('角色已创建，可继续精修');
    } catch (error) {
      message.error(`角色生成失败：${error instanceof Error ? error.message : '请稍后重试'}`);
    } finally {
      setCreateBusy(false);
      window.setTimeout(() => {
        setGenerationProgress(0);
        setGenerationStage('');
      }, 700);
    }
  };

  const uploadRoleImage = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      message.error('请选择图片文件');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      message.error('图片不能超过 20MB');
      return;
    }
    setCreateBusy(true);
    try {
      const uploaded = await fileApi.upload(file, 'character-studio');
      const url = uploaded.url?.trim();
      if (!url) throw new Error('上传结果缺少图片地址');
      createRole(url, [{ label: '角色参考', url }]);
    } catch (error) {
      message.error(`导入失败：${error instanceof Error ? error.message : '请稍后重试'}`);
    } finally {
      setCreateBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const clearGarmentReference = () => {
    garmentUploadId.current += 1;
    setGarmentImageUrl('');
    setGarmentPreviewUrl('');
    setGarmentBusy(false);
    if (garmentInputRef.current) garmentInputRef.current.value = '';
  };

  const uploadGarmentImage = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      message.error('请选择服装图片');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      message.error('服装图片不能超过 20MB');
      return;
    }
    const uploadId = ++garmentUploadId.current;
    setGarmentBusy(true);
    try {
      const uploaded = await fileApi.upload(file, 'character-studio/garments');
      if (uploadId !== garmentUploadId.current) return;
      if (!uploaded.url) throw new Error('上传结果缺少图片地址');
      setGarmentImageUrl(uploaded.url);
      setGarmentPreviewUrl(uploaded.url);
      setStylingPrompt('');
      setDirty(true);
      message.success('服装参考图已上传，确认生成时将用于试衣工作流');
    } catch (error) {
      if (uploadId === garmentUploadId.current) {
        message.error(`服装上传失败：${error instanceof Error ? error.message : '请稍后重试'}`);
      }
    } finally {
      if (uploadId === garmentUploadId.current) {
        setGarmentBusy(false);
        if (garmentInputRef.current) garmentInputRef.current.value = '';
      }
    }
  };

  const addToCanvas = () => {
    if (!working || !activeState) return;
    onApply(toCreativeResource(working, activeState));
    try { localStorage.removeItem(draftStorageKey); } catch { /* noop */ }
    onClose();
  };

  const saveAndAddToCanvas = async () => {
    if (!activeState) return;
    const saved = await saveRole();
    if (!saved) return;
    onApply(toCreativeResource(saved, activeState));
    try { localStorage.removeItem(draftStorageKey); } catch { /* noop */ }
    onClose();
  };

  const confirmLookGeneration = async () => {
    if (!working || !activeState || createBusy) return;
    if (activeSection === 'voice') {
      message.info('音色与音调会随角色状态保存，无需生成图片');
      return;
    }
    setCreateBusy(true);
    try {
      const mode = activeSection === 'styling'
        ? 'outfit'
        : activeSection === 'body'
          ? 'body'
          : activeSection === 'basic'
            ? 'character'
            : 'face';
      const prompt = stylingPrompt.trim()
        || (mode === 'outfit' ? selectedOutfit?.prompt?.trim() : undefined)
        || `${working.name}，${activeLook.gender}，${activeLook.ageGroup}，${activeLook.region}，${activeLook.era}，${activeLook.hairstyle}，${activeLook.outfit}，${activeLook.temperament}气质`;
      const coverUrl = await generateStudioImage({
        mode,
        prompt,
        look: activeLook,
        baseImageUrl: mode === 'outfit' ? outfitProviderImage : working.coverUrl,
        garmentImageUrl: activeSection === 'styling' ? garmentImageUrl : undefined,
        maskImageUrl: activeSection === 'styling' ? tryOnMaskUrl : undefined,
        referenceUrls: working.gallery.map(item => item.url).filter(url => url && url !== working.coverUrl && (mode !== 'outfit' || url !== fullBodyImage)),
      });
      setWorking(current => {
        if (!current) return current;
        recordHistory(current);
        return {
          ...current,
          coverUrl,
          gallery: [
            { label: mode === 'outfit' || mode === 'body' ? '全身图' : `${activeState.name} · 生成结果`, url: coverUrl },
            ...current.gallery.filter(item => item.url !== coverUrl).map(item =>
              (mode === 'outfit' || mode === 'body') && item.label === '全身图' ? { ...item, label: '全身参考' } : item),
          ],
        };
      });
      compareCoverRef.current = mode === 'outfit' ? outfitBaseImage : coverUrl;
      if (mode === 'outfit') {
        setPreviewMode('full');
        setTryOnMaskUrl('');
      }
      setDirty(true);
      setSaveState('idle');
      message.success('造型已确认并生成新的角色资产');
    } catch (error) {
      message.error(`造型生成失败：${error instanceof Error ? error.message : '请稍后重试'}`);
    } finally {
      setCreateBusy(false);
      window.setTimeout(() => {
        setGenerationProgress(0);
        setGenerationStage('');
      }, 700);
    }
  };

  const deleteSelected = async () => {
    if (!selectedIds.length) return;
    if (!config.useMock) {
      const remoteIds = selectedIds.filter(id => /^\d+$/.test(id));
      const results = await Promise.allSettled(remoteIds.map(id => characterStudioApi.deleteRole(id)));
      if (results.some(result => result.status === 'rejected')) {
        message.error('部分角色删除失败，请刷新后重试');
        return;
      }
    }
    const nextRoles = mineRoles.filter(role => !selectedIds.includes(role.id));
    setMineRoles(nextRoles);
    safeWrite(myStorageKey, nextRoles);
    if (working && selectedIds.includes(working.id)) {
      setWorking(nextRoles[0] || officialRoles[0] || null);
      setSource(nextRoles[0] ? 'mine' : 'official');
    }
    setSelectedIds([]);
    setMultiSelect(false);
    message.success('已删除所选角色');
  };

  const toggleMultiSelect = () => {
    setMultiSelect(current => !current);
    setSelectedIds([]);
  };

  const renderMakeupOptions = () => (
    <div className="studio-makeup-options">
      <section className="studio-control-group">
        <header><span>妆容风格</span></header>
        <div className="studio-chip-grid">
          {studioCatalog.makeupStyles.map(item => (
            <button key={item} type="button" aria-pressed={activeLook.makeup === item} className={activeLook.makeup === item ? 'is-selected' : ''} onClick={() => updateLook({ makeup: item })}>{item}</button>
          ))}
        </div>
      </section>
      <section className="studio-control-group">
        <header><span>口红色号</span><small>{activeLook.makeupColor}</small></header>
        <div className="studio-color-swatches">
          {studioCatalog.lipColors.map(color => (
            <button key={color} type="button" aria-label={`口红色号 ${color}`} aria-pressed={activeLook.makeupColor === color} className={activeLook.makeupColor === color ? 'is-selected' : ''} onClick={() => updateLook({
              makeupColor: color,
              adjustments: activeSection === 'face' && !activeLook.adjustments['口红浓度']
                ? { ...activeLook.adjustments, 口红浓度: 20 }
                : activeLook.adjustments,
            })}><span style={{ backgroundColor: color }} /></button>
          ))}
        </div>
      </section>
    </div>
  );

  const renderLookOptions = () => {
    if (!working) return null;
    if (activeSection === 'basic') {
      return <>
        <section className="studio-control-group">
          <header><span>性别</span><small>{activeLook.gender}</small></header>
          <div className="studio-chip-grid">{['女性', '男性', '中性'].map(item => <button key={item} type="button" className={activeLook.gender === item ? 'is-selected' : ''} onClick={() => updateLook({ gender: item })}>{item}</button>)}</div>
        </section>
        <section className="studio-control-group">
          <header><span>年龄段</span><small>{activeLook.ageGroup}</small></header>
          <div className="studio-chip-grid">{['幼年', '少年', '青年', '中年', '老年'].map(item => <button key={item} type="button" className={activeLook.ageGroup === item ? 'is-selected' : ''} onClick={() => updateLook({ ageGroup: item })}>{item}</button>)}</div>
        </section>
        <section className="studio-control-group">
          <header><span>文化区域</span><small>{activeLook.region}</small></header>
          <div className="studio-chip-grid">{['东亚', '欧美', '中东', '非洲', '其他'].map(item => <button key={item} type="button" className={activeLook.region === item ? 'is-selected' : ''} onClick={() => updateLook({ region: item })}>{item}</button>)}</div>
        </section>
        <section className="studio-control-group">
          <header><span>时代</span><small>{activeLook.era}</small></header>
          <div className="studio-chip-grid">{['古代', '近代', '现代', '未来'].map(item => <button key={item} type="button" className={activeLook.era === item ? 'is-selected' : ''} onClick={() => updateLook({ era: item })}>{item}</button>)}</div>
        </section>
        <section className="studio-control-group">
          <header><span>年龄与体格</span><small>{activeLook.bodyType}</small></header>
          <div className="studio-chip-grid">{['纤细', '标准', '丰满', '健硕'].map(item => <button key={item} type="button" className={activeLook.bodyType === item ? 'is-selected' : ''} onClick={() => updateLook({ bodyType: item })}>{item}</button>)}</div>
        </section>
        <div className="studio-slider-list">
          <SliderField label="肤色" value={activeLook.skinTone} onChange={value => updateLook({ skinTone: value })} />
          <SliderField label="身高" value={activeLook.height} onChange={value => updateLook({ height: value })} />
          <SliderField label="胖瘦" value={activeLook.build} onChange={value => updateLook({ build: value })} />
        </div>
      </>;
    }
    if (activeSection === 'face') {
      return <>
        <div className="studio-panel-icon-tabs" role="group" aria-label="脸部精修分类">
          {Object.keys(studioCatalog.faceRetouch).map(item => {
            const Icon = FACE_GROUP_ICONS.get(item) ?? SmileyIcon;
            return <button key={item} type="button" className={faceGroup === item ? 'is-active' : ''} aria-pressed={faceGroup === item} onClick={() => setFaceGroup(item)}>
              {item === '鼻子' ? <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 3c0 5-2 8-4 12-1 2 1 4 3 3 2 3 5 3 7 0 2 1 4-1 3-3l-2-3" /></svg> : <Icon aria-hidden="true" />}
              <small>{item === '妆造' ? '妆容' : item}</small>
            </button>;
          })}
        </div>
        <div className="studio-slider-list">
          {(studioCatalog.faceRetouch[faceGroup] || studioCatalog.faceRetouch[Object.keys(studioCatalog.faceRetouch)[0]] || []).map(label => <SliderField key={label} label={label} value={activeLook.adjustments[label] || 0} onChange={value => setAdjustment(label, value)} />)}
        </div>
        {faceGroup === '妆造' ? renderMakeupOptions() : null}
      </>;
    }
    if (activeSection === 'features') {
      return <>
        <h4 className="studio-panel-title">纹身 & 疤痕</h4>
        <div className="studio-feature-grid">{visibleFeatureOptions.map((item, index) => <button type="button" key={item} className={activeLook.features.includes(item) ? 'is-selected' : ''} onClick={() => updateLook({ features: activeLook.features.includes(item) ? activeLook.features.filter(value => value !== item) : [...activeLook.features, item] })}>
          <span className={`feature-swatch feature-${index + 1}`} />
          <small>{item}</small>
        </button>)}<button type="button" className="studio-feature-custom" onClick={addCustomFeature}><span><PlusOutlined /></span><small>自定义</small></button></div>
      </>;
    }
    if (activeSection === 'body') {
      return <>
        <div className="studio-slider-list">
          {studioCatalog.bodyRetouch.map(label => <SliderField key={label} label={label} value={activeLook.adjustments[label] || 0} onChange={value => setAdjustment(label, value)} />)}
        </div>
      </>;
    }
    if (activeSection === 'styling') {
      return <>
        <div className="studio-panel-tabs studio-wardrobe-tabs" role="group" aria-label="服装造型工具">
          <button type="button" className={stylingTab === '服装' ? 'is-active' : ''} aria-pressed={stylingTab === '服装'} onClick={() => { setStylingTab('服装'); setPreviewMode('full'); }}><TShirtIcon aria-hidden="true" />服装</button>
          <button type="button" className={stylingTab === '造型' ? 'is-active' : ''} aria-pressed={stylingTab === '造型'} onClick={() => setStylingTab('造型')}><PaintBrushIcon aria-hidden="true" />发型妆容</button>
          <button type="button" className={stylingTab === 'AI 生成' ? 'is-active' : ''} aria-pressed={stylingTab === 'AI 生成'} onClick={() => setStylingTab('AI 生成')}><SparkleIcon aria-hidden="true" />AI 换装</button>
        </div>
        {stylingTab === '造型' ? <>
          <section className="studio-control-group">
            <header><span>发型</span><small>{activeLook.hairstyle}</small></header>
            <div className="studio-chip-grid">{studioCatalog.clothingCategories.map(item => <button key={item} type="button" className={activeLook.era === item || activeLook.outfit === item ? 'is-selected' : ''} onClick={() => updateLook({ era: item === '仙侠' ? '古代' : item === '科幻' ? '未来' : item, outfit: item === '现代' ? activeLook.outfit : item, outfitResourceId: item === '现代' ? activeLook.outfitResourceId : '' })}>{item}</button>)}</div>
            <div className="studio-hair-grid">{studioCatalog.hairstyles.map((item, index) => <button key={item} type="button" className={activeLook.hairstyle === item ? 'is-selected' : ''} onClick={() => updateLook({ hairstyle: item })}>
              <span className={`studio-hair-face hair-${index + 1}`}><img src={working.coverUrl} alt="" /></span><small>{item}</small>
            </button>)}</div>
          </section>
          <section className="studio-control-group">
            <header><span>发色</span><small>{activeLook.hairColor}</small></header>
            <div className="studio-color-swatches">{studioCatalog.hairColors.map((item, index) => <button key={item} type="button" className={activeLook.hairColor === item ? 'is-selected' : ''} title={item} onClick={() => updateLook({ hairColor: item })}><span style={{ background: ['#1d1b1a', '#30231d', '#5b3b29', '#7c5540', '#9a7254', '#b7a68f', '#8e9497', '#667b8c', '#dedbd4'][index] || '#5e5e5e' }} /></button>) }<label className="studio-custom-color" title="自定义发色"><input aria-label="自定义发色" type="color" value={/^#[0-9a-f]{6}$/i.test(activeLook.hairColor) ? activeLook.hairColor : '#5e5e5e'} onChange={event => updateLook({ hairColor: event.target.value })} /><span style={{ background: /^#[0-9a-f]{6}$/i.test(activeLook.hairColor) ? activeLook.hairColor : 'conic-gradient(red,yellow,green,blue,red)' }}><em>＋</em></span></label></div>
          </section>
          {renderMakeupOptions()}
        </> : stylingTab === '服装' ? <>
          <section className="studio-control-group studio-wardrobe-catalog">
            <header><span>服装目录</span>{!garmentPreviewUrl && activeLook.outfit ? <small title={activeLook.outfit}>已选 {activeLook.outfit}</small> : null}</header>
            <div className="studio-chip-grid studio-wardrobe-filters" role="group" aria-label="服装分类">
              {clothingCategories.map(category => <button key={category} type="button" className={outfitCategory === category ? 'is-selected' : ''} aria-pressed={outfitCategory === category} onClick={() => setOutfitCategory(category)}>{category}</button>)}
            </div>
            <div className="studio-clothing-grid">
              {visibleOutfits.map(item => {
                const reference = item.coverUrl || wardrobePresetImage(item.name);
                const selected = !garmentPreviewUrl && (item.id ? item.id === activeLook.outfitResourceId : !activeLook.outfitResourceId && activeLook.outfit === item.name);
                return <button key={item.id || item.name} type="button" className={selected ? 'is-selected' : ''} aria-pressed={selected} aria-label={item.name} onClick={() => {
                  updateLook({ outfit: item.name, outfitResourceId: item.id || '' });
                  setStylingPrompt('');
                  clearGarmentReference();
                  setTryOnMaskUrl('');
                  setPreviewMode('full');
                }}>
                  <span className={reference ? 'studio-outfit-photo' : 'studio-outfit-name'}>{reference
                    ? <img src={reference} alt="" loading="lazy" />
                    : <><TShirtIcon aria-hidden="true" /><em>描述预设</em></>}</span>
                  <small>{item.name}</small>
                </button>;
              })}
              {!visibleOutfits.length ? <p className="studio-wardrobe-empty">此分类暂无服装</p> : null}
            </div>
          </section>
          <details className="studio-tryon-workflow">
            <summary>自定义换装{garmentPreviewUrl ? <small>已上传服装图</small> : null}</summary>
            <input
              ref={garmentInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={event => {
                const file = event.target.files?.[0];
                if (file) void uploadGarmentImage(file);
              }}
            />
            <div className="studio-tryon-assets">
              <button type="button" className="studio-tryon-garment" disabled={garmentBusy} onClick={() => garmentInputRef.current?.click()}>
                {garmentPreviewUrl ? <img src={garmentPreviewUrl} alt="服装参考图" /> : <span><PictureOutlined /></span>}
                <small>{garmentBusy ? '上传中…' : garmentPreviewUrl ? '更换服装图' : '上传服装图'}</small>
              </button>
              <button type="button" className={`studio-tryon-mask${tryOnMaskUrl ? ' is-ready' : ''}`} onClick={() => setTryOnMaskOpen(true)}>
                <span>{tryOnMaskUrl ? '✓' : <ExperimentOutlined />}</span>
                <small>{tryOnMaskUrl ? '遮罩已设置' : '标记换装区域'}</small>
              </button>
            </div>
          </details>
          <section className="studio-control-group">
            <header><span>配饰</span><small>{activeLook.accessory}</small></header>
            <div className="studio-chip-grid">{studioCatalog.accessories.map(item => <button key={item} type="button" className={activeLook.accessory === item ? 'is-selected' : ''} onClick={() => updateLook({ accessory: item })}>{item}</button>)}</div>
          </section>
        </> : <section className="studio-control-group studio-ai-styling">
          <header><span>AI 换装</span><small>描述服装、材质与配色</small></header>
          <textarea aria-label="AI 换装描述" rows={5} value={stylingPrompt} onChange={event => setStylingPrompt(event.target.value)} placeholder="例如：换成剪裁利落的深灰色未来机能风衣，金属拉链，保持人物五官和发型不变" />
          <button type="button" disabled={!stylingPrompt.trim() || createBusy} onClick={() => { updateLook({ outfit: stylingPrompt.trim(), outfitResourceId: '' }); clearGarmentReference(); setStylingTab('服装'); message.success('服装描述已应用，请确认生成查看效果'); }}>应用换装描述</button>
        </section>}
      </>;
    }
    return <>
      <div className="studio-panel-tabs">{['音色库', '我的音色', 'AI 生成'].map(item => <button key={item} type="button" className={voiceTab === item ? 'is-active' : ''} onClick={() => setVoiceTab(item as typeof voiceTab)}>{item}</button>)}</div>
      {voiceTab === 'AI 生成' ? <section className="studio-voice-design">
        <header><span>AI 设计角色音色</span><small>{voiceCatalogStatus === 'loading' ? '正在读取音色服务…' : '根据描述生成专属声线'}</small></header>
        <label>
          <span>TTS Provider</span>
          <select value={designProviderId} onChange={event => setDesignProviderId(event.target.value)}>
            {voiceCatalogs.filter(item => item.supportsDesign).map(item => <option key={item.providerId} value={item.providerId}>{item.providerName} · {item.model || item.platform || '音色设计'}</option>)}
          </select>
        </label>
        <textarea aria-label="AI 音色描述" rows={5} value={voicePrompt} onChange={event => setVoicePrompt(event.target.value)} placeholder="例如：25 岁女性，声音清透柔和，语速中等，表达自然克制，适合生活类短视频" />
        <button type="button" disabled={!voicePrompt.trim() || voiceBusy === 'design' || !voiceCatalogs.some(item => item.supportsDesign)} onClick={() => { void designCharacterVoice(); }}>{voiceBusy === 'design' ? <><LoadingOutlined spin /> 正在生成音色</> : '生成并试听'}</button>
        {voiceCatalogStatus === 'error' ? <small className="studio-voice-note">音色服务连接失败，预设音色仍可使用</small> : null}
        {voiceCatalogStatus === 'ready' && !voiceCatalogs.some(item => item.supportsDesign) ? <small className="studio-voice-note">当前 TTS Provider 不支持 AI 音色设计</small> : null}
      </section> : <>
        <div className="studio-voice-tools"><span>{voiceTab === '我的音色' ? '当前角色绑定的音色' : `${availableVoices.length} 个可用音色`}</span><button type="button" aria-label="停止试听" onClick={stopVoicePreview}>■</button></div>
        <div className="studio-voice-list">{(voiceTab === '我的音色' ? [currentVoice] : availableVoices).map(option => <button key={option.key} type="button" className={currentVoice.key === option.key ? 'is-selected' : ''} onClick={() => chooseVoice(option)}>
          <span className="studio-voice-wave" style={{ color: option.color }}>▮▮▮</span>
          <div><strong>{option.displayName}</strong><small>{option.meta}</small></div>
          <em aria-label={`试听 ${option.displayName}`} onClick={event => {
            event.stopPropagation();
            void previewVoiceOption(option);
          }}>{voiceBusy === option.key ? <LoadingOutlined spin /> : '▷'}</em>
        </button>)}</div>
      </>}
      <div className="studio-voice-range">
        <SliderField label="音调" value={activeLook.pitch} onChange={value => updateLook({ pitch: value })} />
        <SliderField label="语速" value={activeLook.speed} onChange={value => updateLook({ speed: value })} />
      </div>
    </>;
  };

  const openCreate = (mode: CreateMode) => {
    setCreateMode(mode);
    setCreateMenuOpen(false);
    setView('create');
  };

  const goBack = () => {
    if (createMenuOpen) {
      setCreateMenuOpen(false);
      return;
    }
    if (view !== 'library') {
      setCreateMode(null);
      setView('library');
    } else closeWithDraft();
  };

  const scrollRoleGallery = (direction: -1 | 1) => {
    const element = libraryScrollRef.current;
    if (!element) return;
    element.scrollBy({
      left: direction * Math.max(220, element.clientWidth * 0.58),
      behavior: 'smooth',
    });
  };

  const roleCard = (role: StudioRole, gallery = false) => (
    <button
      type="button"
      key={role.id}
      data-role-id={role.id}
      className={`studio-role-card${working?.id === role.id ? ' is-active' : ''}${selectedIds.includes(role.id) ? ' is-checked' : ''}${gallery ? ' is-gallery' : ''}`}
      onClick={() => chooseRole(role)}
      onDoubleClick={() => { chooseRole(role); setView('editor'); }}
    >
      <span className="studio-role-image">
        <img src={presentationImageUrl(role.gallery.find(image => image.label === '全身图')?.url) || presentationImageUrl(role.coverUrl) || role.coverUrl} alt={role.name} />
        {multiSelect ? <i>{selectedIds.includes(role.id) ? <CheckOutlined /> : null}</i> : null}
      </span>
      <strong>{role.name}{working?.id === role.id ? <span
        className="studio-role-assets-trigger"
        role="button"
        tabIndex={-1}
        title="查看角色资产"
        onClick={event => {
          event.stopPropagation();
          chooseRole(role);
          setRoleAssetsOpen(true);
        }}
      ><PictureOutlined /></span> : null}</strong>
    </button>
  );

  return createPortal(
    <div className="character-studio-backdrop" onMouseDown={event => {
      if (event.target === event.currentTarget) closeWithDraft();
    }}>
      <div ref={shellRef} className={`character-studio is-${view}`} role="dialog" aria-modal="true" aria-label="角色造型室" tabIndex={-1}>
        {view === 'library' ? <>
          <button ref={closeRef} type="button" className="studio-window-close" aria-label="关闭角色造型室" onClick={closeWithDraft}><CloseOutlined /></button>
          <header className="studio-library-top">
            <div className="studio-source-tabs">
              <button type="button" className={source === 'mine' ? 'is-active' : ''} onClick={() => switchSource('mine')}>我的角色库</button>
              <i />
              <button type="button" className={source === 'official' ? 'is-active' : ''} onClick={() => switchSource('official')}>官方角色库</button>
            </div>
          </header>
          <div className="studio-library-toolbar">
            <label className="studio-filter-chip"><select aria-label="按性别筛选" value={genderFilter} onChange={event => setGenderFilter(event.target.value)}><option value="">性别</option>{['女性', '男性', '中性'].map(item => <option key={item}>{item}</option>)}</select></label>
            <label className="studio-filter-chip"><select aria-label="按年龄段筛选" value={ageFilter} onChange={event => setAgeFilter(event.target.value)}><option value="">年龄段</option>{['少年', '青年', '中年', '老年'].map(item => <option key={item}>{item}</option>)}</select></label>
            <label className="studio-filter-chip"><select aria-label="按文化区域筛选" value={regionFilter} onChange={event => setRegionFilter(event.target.value)}><option value="">文化区域</option>{['东亚', '欧美', '非洲', '中东'].map(item => <option key={item}>{item}</option>)}</select></label>
            <label className="studio-library-search"><SearchOutlined /><input aria-label="搜索角色名称或描述" value={search} onChange={event => setSearch(event.target.value)} placeholder="搜索角色名称或描述" /></label>
            <div className="studio-library-viewtools">
              <button type="button" className={multiSelect ? 'is-active' : ''} aria-label="多选" aria-pressed={multiSelect} data-tooltip="多选" onClick={toggleMultiSelect}>{multiSelect && selectedIds.length > 0 ? selectedIds.length : <SelectionAllIcon aria-hidden="true" />}</button>
              <button type="button" className={viewMode === 'gallery' ? 'is-active' : ''} aria-label="画廊" aria-pressed={viewMode === 'gallery'} data-tooltip="画廊" onClick={() => setViewMode('gallery')}><CardsIcon aria-hidden="true" /></button>
              <button type="button" className={viewMode === 'grid' ? 'is-active' : ''} aria-label="宫格视图" aria-pressed={viewMode === 'grid'} data-tooltip="宫格视图" onClick={() => setViewMode('grid')}><GridFourIcon aria-hidden="true" /></button>
            </div>
          </div>
          <div className={`studio-library-content is-${viewMode}`}>
            {loading ? <div className="studio-library-empty"><LoadingOutlined spin /><strong>正在加载角色…</strong></div> : <>
              {viewMode === 'grid' ? <>
                <section className="studio-role-section">
                  <h3>我的角色库</h3>
                  <div className="studio-grid-row">
                    <button type="button" className="studio-create-role-card" onClick={() => openCreate('description')}><span className="studio-create-mannequin" aria-hidden="true"><CharacterMannequin /></span><small>创建新角色</small></button>
                    {filteredMine.map(role => roleCard(role))}
                  </div>
                </section>
                <section className="studio-role-section">
                  <h3>官方角色库</h3>
                  <div className="studio-grid-row">{filteredOfficial.map(role => roleCard(role))}</div>
                </section>
              </> : <>
                <section className="studio-gallery-shell">
                  <button type="button" className="studio-gallery-arrow is-prev" aria-label="向左滚动角色列表" onClick={() => scrollRoleGallery(-1)}>‹</button>
                  <div className="studio-gallery-row" ref={libraryScrollRef}>
                    {source === 'mine' ? <button type="button" className="studio-create-role-card" onClick={() => openCreate('description')}><span className="studio-create-mannequin" aria-hidden="true"><CharacterMannequin /></span><small>创建新角色</small></button> : null}
                    {(source === 'mine' ? filteredMine : filteredOfficial).map(role => roleCard(role, true))}
                  </div>
                  <button type="button" className="studio-gallery-arrow is-next" aria-label="向右滚动角色列表" onClick={() => scrollRoleGallery(1)}>›</button>
                </section>
              </>}
              {!filteredMine.length && !filteredOfficial.length ? <div className="studio-library-empty"><UserIcon aria-hidden="true" /><strong>暂无角色</strong><small>换个筛选条件，或创建一个新角色</small></div> : null}
            </>}
          </div>
          <footer className="studio-library-footer">
            <div className="studio-create-wrap">
              {createMenuOpen ? <div className="studio-create-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => openCreate('description')}>生成新角色</button>
                <button type="button" role="menuitem" onClick={() => openCreate('import')}>导入已有角色</button>
              </div> : null}
              <button type="button" className="studio-create-entry" onClick={() => setCreateMenuOpen(value => !value)}><UserPlusIcon aria-hidden="true" /><span>创建新角色</span></button>
            </div>
            <div className="studio-library-actions">
              {multiSelect ? <button type="button" className="studio-danger-action" disabled={!selectedIds.length || source !== 'mine'} onClick={() => { void deleteSelected(); }}><DeleteOutlined />删除所选</button> : null}
              {working && activeState ? <>
                <button type="button" className="studio-secondary-action" onClick={addToCanvas}><PlusOutlined />添加到画布</button>
                <button type="button" className="studio-primary-action" onClick={() => setView('editor')}><EditOutlined />编辑角色</button>
              </> : null}
            </div>
          </footer>
        </> : null}

        {roleAssetsOpen && working ? <div className="studio-role-assets-backdrop" onMouseDown={event => {
          if (event.target === event.currentTarget) setRoleAssetsOpen(false);
        }}>
          <section className="studio-role-assets-dialog" role="dialog" aria-modal="true" aria-label="角色资产">
            <header><div><small>CHARACTER ASSETS</small><h3>{working.name} · 角色资产</h3></div><button type="button" aria-label="关闭角色资产" onClick={() => setRoleAssetsOpen(false)}><CloseOutlined /></button></header>
            <div className="studio-role-assets-grid">
              {(working.gallery.length ? working.gallery : [{ label: '当前角色', url: working.coverUrl }]).map((item, index) => <button type="button" key={`${item.url}-${index}`} className={working.coverUrl === item.url ? 'is-active' : ''} onClick={() => {
                setWorking(current => {
                  if (!current) return current;
                  recordHistory(current);
                  return { ...current, coverUrl: item.url };
                });
                setDirty(true);
                message.success(`已将「${item.label}」设为角色封面`);
              }}>
                <img src={item.url} alt={item.label} />
                <small>{item.label}</small>
              </button>)}
            </div>
            <footer><button type="button" className="studio-secondary-action" onClick={() => setRoleAssetsOpen(false)}>关闭</button><button type="button" className="studio-primary-action" onClick={() => { setRoleAssetsOpen(false); addToCanvas(); }}><PlusOutlined />添加到画布</button></footer>
          </section>
        </div> : null}

        {tryOnMaskOpen && working ? <TryOnMaskDialog
          imageUrl={outfitBaseImage}
          initialMaskUrl={tryOnMaskUrl}
          fullBody={Boolean(fullBodyImage)}
          onClose={() => setTryOnMaskOpen(false)}
          onSave={maskDataUrl => {
            setTryOnMaskUrl(maskDataUrl);
            setDirty(true);
            setTryOnMaskOpen(false);
            message.success('换装遮罩已保存');
          }}
        /> : null}

        {view === 'create' ? <>
          <button type="button" className="studio-window-back" aria-label="返回角色库" onClick={goBack}><span>‹</span></button>
          <button ref={closeRef} type="button" className="studio-window-close" aria-label="关闭角色造型室" onClick={closeWithDraft}><CloseOutlined /></button>
          <div className="studio-create-heading"><h2>创建你的新角色</h2></div>
          <div className="studio-create-stage">
            {createMode === 'assets' ? <div className="studio-create-assets">
              <div className="studio-create-assets-head"><span>资产库</span><div>{([
                ['history', '生成历史'],
                ['saved', '我保存的'],
                ['uploaded', '我上传的'],
              ] as const).map(([key, label]) => <button key={key} type="button" className={assetPickTab === key ? 'is-active' : ''} onClick={() => { setAssetPickTab(key); if (key === 'uploaded') assetsRequestedRef.current = false; }}>{label}</button>)}</div></div>
              <div className="studio-asset-grid">
                {assetsLoading && assetPickTab === 'uploaded' ? <span className="studio-create-loading"><LoadingOutlined spin />正在读取资产库…</span> : null}
                {assetChoices.map((item, index) => <button type="button" key={`${item.url}-${index}`} onClick={() => createRole(item.url, [{ label: item.label, url: item.url }])}><img src={item.url} alt={item.label} /><small>{item.label}</small></button>)}
                {!assetsLoading && !assetChoices.length ? <p>{assetPickTab === 'history' ? '暂无生成历史' : assetPickTab === 'saved' ? '暂无已保存角色' : '暂无上传资产'}</p> : null}
              </div>
            </div> : createMode === 'import' ? <div className="studio-import-stage">
              <input ref={fileInputRef} type="file" accept="image/*" hidden onChange={event => {
                const file = event.target.files?.[0];
                if (file) void uploadRoleImage(file);
              }} />
              <button type="button" className="studio-upload-zone" disabled={createBusy} onClick={() => fileInputRef.current?.click()}>
                {createBusy ? <LoadingOutlined spin /> : <UploadOutlined />}
                <strong>{createBusy ? '正在导入…' : '从本地导入'}</strong>
                <small>支持 JPG、PNG、WebP，最大 20MB</small>
              </button>
              <button type="button" className="studio-upload-zone is-assets" onClick={() => { setCreateMode('assets'); assetsRequestedRef.current = false; }}><PictureOutlined /><strong>从我的资产导入</strong><small>选择资产库中已授权的角色图片</small></button>
            </div> : <div className="studio-mannequin"><CharacterMannequin />
            </div>}
            {createBusy && createMode === 'description' ? <div className="studio-generation-overlay" role="status">
              <span className="studio-generation-orbit"><i /><i /><i /></span>
              <strong>角色生成中 <em>{generationProgress}%</em></strong>
              <small>{generationStage || '正在构建角色…'}</small>
              <div className="studio-generation-track"><i style={{ width: `${generationProgress}%` }} /></div>
            </div> : null}
          </div>
          {createMode === 'description' ? <footer className="studio-create-prompt">
            <button type="button" aria-label="选择参考图" onClick={() => { setCreateMode('import'); }}><PictureOutlined /></button>
            <textarea aria-label="描述你的角色特征" rows={1} value={createPrompt} onChange={event => setCreatePrompt(event.target.value)} placeholder="描述你的角色特征" />
            <button type="button" className="studio-generate-button" aria-label={createBusy ? '正在生成角色' : '生成角色，消耗 14 铼河水滴'} disabled={!createPrompt.trim() || createBusy} onClick={() => { void createFromDescription(); }}>{createBusy ? <LoadingOutlined spin /> : <span className="studio-point-cost"><DropIcon aria-hidden="true" />14</span>}</button>
          </footer> : null}
        </> : null}

        {view === 'editor' && working && activeState ? <>
          <button type="button" className="studio-window-back" aria-label="返回角色库" onClick={goBack}><span>‹</span></button>
          <button ref={closeRef} type="button" className="studio-window-close" aria-label="关闭角色造型室" onClick={closeWithDraft}><CloseOutlined /></button>
          <div className="studio-editor-layout">
            <aside className="studio-editor-sidebar">
              <div className="studio-role-heading-row">
                <input className="studio-role-name-input" aria-label="角色名称" value={working.name} onChange={event => updateMeta({ name: event.target.value })} />
                <button type="button" className="studio-age-version-trigger" title="生成其他年龄版本" aria-label="生成其他年龄版本" onClick={() => {
                  const ages = ['幼年', '少年', '青年', '中年', '老年'];
                  const nextAge = ages[(ages.indexOf(activeLook.ageGroup) + 1) % ages.length];
                  updateLook({ ageGroup: nextAge });
                  message.success(`已切换到${nextAge}版本，确认生成后可保存为独立角色`);
                }}>✦</button>
              </div>
              <p className="studio-role-meta">{activeLook.gender === '男性' ? '♂' : '♀'} · {activeLook.ageGroup} · {activeLook.region} · {activeLook.era}</p>
              <nav className="studio-editor-nav" aria-label="角色编辑分类">{SECTION_META.map(section => <button key={section.key} type="button" className={activeSection === section.key ? 'is-active' : ''} onClick={() => {
                setActiveSection(section.key);
                if (section.key === 'styling') {
                  setStylingTab('服装');
                  setOutfitCategory(selectedOutfit?.category || '现代');
                }
                if (section.key === 'body' || section.key === 'styling') setPreviewMode('full');
                else setPreviewMode('half');
              }}><span>{section.key === 'basic' ? <IdcardOutlined /> : section.key === 'face' ? <SmileOutlined /> : section.key === 'features' ? <ExperimentOutlined /> : section.key === 'body' ? <ManOutlined /> : section.key === 'styling' ? <SkinOutlined /> : <SoundOutlined />}</span><strong>{section.label}</strong>{section.key === 'face' || section.key === 'body' ? <em>限免</em> : null}</button>)}</nav>
              {working.states.length > 1 ? (
                <label className="studio-saved-look">
                  <span>已有造型</span>
                  <select value={activeState.id} onChange={event => switchState(event.target.value)}>
                    {working.states.map(state => <option key={state.id} value={state.id}>{state.name}</option>)}
                  </select>
                </label>
              ) : null}
            </aside>

            <main className={`studio-editor-stage is-${previewMode}`} aria-label="角色预览">
              {activeSection === 'face' ? (
                <FaceMorphPreview
                  src={activeStageImage}
                  adjustments={activeLook.adjustments}
                  lipColor={activeLook.makeupColor}
                  comparing={comparing}
                />
              ) : (
                <img src={comparing ? presentationImageUrl(compareCoverRef.current) || compareCoverRef.current || working.coverUrl : activeStageImage} alt={working.name} style={comparing ? { filter: 'none', transform: 'none' } : previewStyle} />
              )}
              {comparing || createBusy ? <span className={`studio-preview-state${comparing ? ' is-original' : ''}`}>{comparing ? '原图' : generationStage}</span> : null}
              <div className="studio-editor-history">
                <button type="button" aria-label="撤销" disabled={!historyRef.current.past.length} onClick={undo}>↶</button>
                <button type="button" aria-label="恢复" disabled={!historyRef.current.future.length} onClick={redo}>↷</button>
                <button type="button" aria-label="按住对比" aria-pressed={comparing} onPointerDown={() => setComparing(true)} onPointerUp={() => setComparing(false)} onPointerLeave={() => setComparing(false)} onPointerCancel={() => setComparing(false)} onBlur={() => setComparing(false)} onKeyDown={event => {
                  if (event.key === ' ' || event.key === 'Enter') {
                    event.preventDefault();
                    setComparing(true);
                  }
                }} onKeyUp={event => {
                  if (event.key === ' ' || event.key === 'Enter') setComparing(false);
                }}>◐</button>
              </div>
              <div className="studio-editor-preview-mode" role="group" aria-label="预览范围">
                <button type="button" className={previewMode === 'half' ? 'is-active' : ''} aria-pressed={previewMode === 'half'} onClick={() => setPreviewMode('half')}><UserIcon aria-hidden="true" />半身</button>
                <button type="button" className={previewMode === 'full' ? 'is-active' : ''} aria-pressed={previewMode === 'full'} onClick={() => setPreviewMode('full')}><PersonIcon aria-hidden="true" />全身</button>
              </div>
              {createBusy ? <div className="studio-editor-generation" role="status"><LoadingOutlined spin /><strong>{generationStage}</strong><span>{generationProgress}%</span><div><i style={{ width: `${generationProgress}%` }} /></div></div> : null}
            </main>

            <aside className="studio-editor-panel">
              <div className="studio-editor-panel-scroll">{renderLookOptions()}</div>
              <div className="studio-panel-footer-actions">
                <button type="button" className="studio-confirm-generate" disabled={!dirty || createBusy || (activeSection === 'styling' && garmentBusy)} onClick={() => { void confirmLookGeneration(); }}><span>✦</span>{createBusy ? `生成中 ${generationProgress}%` : '确认生成'}</button>
                <button type="button" className="studio-smart-adjust" aria-label="智能调整当前项" title="智能调整当前项" onClick={smartAdjustSection}><span>✦</span><small>智能调整</small></button>
              </div>
            </aside>
          </div>
          <footer className="studio-editor-footer">
            <label className="studio-asset-checkbox"><input type="checkbox" checked={activeLook.generateAssetsOnSave} onChange={event => updateLook({ generateAssetsOnSave: event.target.checked })} /><span>保存时生成角色资产</span><em className="studio-point-cost" aria-label="70 铼河水滴"><DropIcon aria-hidden="true" />70</em></label>
            <div className="studio-editor-save-actions">
              <button type="button" className="studio-secondary-action" onClick={() => { void saveRole(); }}>{saveState === 'saved' ? '已保存' : saveState === 'saving' ? '保存中…' : '保存'}</button>
              <button type="button" className="studio-primary-action" onClick={() => { void saveAndAddToCanvas(); }}>保存并添加到画布</button>
            </div>
          </footer>
        </> : null}
      </div>
    </div>,
    document.body,
  );
}
