const picturedOutfits = [
  '便装', '家居服', '休闲装', '街头潮服', '运动装',
  '连衣裙', '夹克', '晚礼服', '婚纱', '西式礼服',
  '法式复古', '通勤装', '职业西装', 'JK制服', '国潮上衣',
  '新中式套装', '改良旗袍', '民国旗袍', '仙侠长袍', '轻纱礼服',
  '未来机能服', '赛博夹克', '民族织锦', '刺绣长袍', '儿童套装',
  '利落西装', '制服', '军装', '燕尾服', '长衫',
  '圆领袍', '大袖衫', '学生裙装', '学生装', '旗袍',
  '仙服', '羽衣', '道袍', '法袍', '机能装',
  '战甲', '苗族服饰', '蒙古族服饰', '藏族服饰', '游牧风',
  '学院制服', '童装', '儿童校服',
];

export const isFormalOutfit = (name: string) => /礼服|婚纱|燕尾服/.test(name);

export function wardrobePresetImage(name: string) {
  const index = picturedOutfits.indexOf(name);
  return index < 0 ? '' : `/creative-library/wardrobe/${String(index + 1).padStart(2, '0')}.jpg`;
}
