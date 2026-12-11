/**
 * 方舟等厂商的模型 ID 常带日期后缀，例如 glm-5-2-260617、doubao-seed-1-6-250615。
 * 展示时去掉后缀避免干扰，但调用供应商时必须使用完整 ID，所以这里只负责“显示名”。
 */
const DATE_SUFFIX = /-(?:\d{6}|\d{8})$/;

export const formatModelLabel = (model?: string | null) => {
  if (!model) return '';
  const trimmed = model.trim();
  return trimmed.replace(DATE_SUFFIX, '') || trimmed;
};
