import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  AppstoreOutlined,
  ArrowLeftOutlined,
  ArrowRightOutlined,
  CheckOutlined,
  HeartFilled,
  HeartOutlined,
  HistoryOutlined,
  LoadingOutlined,
  PictureOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  ZoomInOutlined,
} from '@ant-design/icons';
import type { CreativeResource, CreativeResourceImage, VoiceProfile } from '../../../../types/creativeResource';
import { resolveCharacterViews } from './characterViews';
import { characterResourceImages } from '../../../../utils/workflowCreativeResource';
import CharacterVoiceManager from './CharacterVoiceManager';
import './character-library-panel.css';

interface CharacterLibraryPanelProps {
  detail: CreativeResource | null;
  onVoiceChanged?: (profile: VoiceProfile) => void;
  items: CreativeResource[];
  selectedId: string | null;
  loading: boolean;
  detailLoading: boolean;
  error: string;
  detailError: string;
  warning: string;
  categories: string[];
  category: string;
  keyword: string;
  scope: 'all' | 'favorites' | 'recent';
  favorites: string[];
  total: number;
  page: number;
  pages: number;
  applying: boolean;
  targetName?: string;
  replacing?: boolean;
  replacementViewLabel?: string;
  isDemo: boolean;
  searchRef: RefObject<HTMLInputElement>;
  onCategoryChange: (category: string) => void;
  onKeywordChange: (keyword: string) => void;
  onScopeChange: (scope: 'all' | 'favorites' | 'recent') => void;
  onSelect: (id: string) => void;
  onFavorite: (id: string) => void;
  onPreviewImage: (image: CreativeResourceImage) => void;
  onApply: () => void;
  onRetry: () => void;
  onPageChange: (page: number) => void;
}

export default function CharacterLibraryPanel(props: CharacterLibraryPanelProps) {
  const {
    detail,
    items,
    loading,
    detailLoading,
    error,
    detailError,
    categories,
    category,
    keyword,
    scope,
    favorites,
    applying,
    targetName,
  } = props;
  const [failedUrls, setFailedUrls] = useState<Set<string>>(() => new Set());
  const [tagFilter, setTagFilter] = useState('');
  const [activeViewKey, setActiveViewKey] = useState('');
  const railRef = useRef<HTMLDivElement>(null);
  const resolved = detail ? resolveCharacterViews(detail.gallery) : null;
  const imageCount = detail ? characterResourceImages(detail).length : 0;
  const applyLabel = props.replacementViewLabel ? '替换当前图片' : props.replacing ? '应用整套角色' : targetName ? '应用并连接' : '应用到画布';
  const emptyLabel = scope === 'favorites' ? '还没有匹配的收藏' : scope === 'recent' ? '还没有使用记录' : '没有找到匹配的角色';
  const shiftRail = (direction: number) => railRef.current?.scrollBy({
    left: direction * 360,
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  });
  const tagOptions = useMemo(() => [...new Set(items.flatMap(item => item.tags).filter(Boolean))]
    .filter(tag => tag !== '虚构成人')
    .slice(0, 12), [items]);
  const filteredItems = useMemo(() => (
    tagFilter ? items.filter(item => item.tags.includes(tagFilter)) : items
  ), [items, tagFilter]);
  const activeView = resolved?.views.find(view => view.key === activeViewKey)
    || resolved?.views.find(view => view.image?.url === detail?.coverUrl)
    || resolved?.views.find(view => view.image);
  const activeImage = activeView?.image;
  const selectedFavorite = Boolean(detail && favorites.includes(detail.id));

  useEffect(() => {
    setActiveViewKey('');
    setFailedUrls(new Set());
  }, [detail?.id]);

  useEffect(() => {
    if (!tagFilter || !filteredItems.length || filteredItems.some(item => item.id === props.selectedId)) return;
    props.onSelect(filteredItems[0].id);
  }, [filteredItems, props.onSelect, props.selectedId, tagFilter]);

  const resetFilters = () => {
    setTagFilter('');
    props.onKeywordChange('');
    props.onCategoryChange('');
    props.onScopeChange('all');
  };

  return <div className="character-library-body">
    <section className="character-library-browser" aria-label="选择角色">
      <div className="character-library-toolbar">
        <div className="character-collection-tabs" aria-label="角色收藏与使用记录">
          <button type="button" aria-pressed={scope === 'all'} onClick={() => props.onScopeChange('all')}>全部角色</button>
          <button type="button" aria-label="我的收藏（本机）" aria-pressed={scope === 'favorites'} onClick={() => props.onScopeChange('favorites')}><HeartOutlined aria-hidden />收藏</button>
          <button type="button" aria-label="最近使用（本机）" aria-pressed={scope === 'recent'} onClick={() => props.onScopeChange('recent')}><HistoryOutlined aria-hidden />最近</button>
        </div>
        <label className="character-filter-pill character-category-filter">
          <span className="character-filter-icon" aria-hidden><AppstoreOutlined /></span>
          <select aria-label="角色分类筛选" value={category} onChange={event => props.onCategoryChange(event.target.value)}>
            <option value="">全部分类</option>
            {categories.map(item => <option key={item}>{item}</option>)}
          </select>
        </label>
        <label className="character-filter-pill character-tag-filter">
          <select aria-label="角色形象筛选" value={tagFilter} onChange={event => setTagFilter(event.target.value)}>
            <option value="">全部形象</option>
            {tagOptions.map(item => <option key={item}>{item}</option>)}
          </select>
        </label>
        <label className="character-search">
          <SearchOutlined aria-hidden />
          <input
            ref={props.searchRef}
            aria-label="搜索创意资源"
            placeholder="搜索角色、标签…"
            value={keyword}
            onChange={event => props.onKeywordChange(event.target.value)}
          />
        </label>
      </div>

      {props.warning ? <div className="creative-inline-warning" role="status">{props.warning}</div> : null}

      <div className="character-browser-heading">
        <div>
          <small>数字演员展示 / CHARACTER SHOWCASE</small>
          <h3>{scope === 'favorites' ? '我的角色收藏' : scope === 'recent' ? '最近使用的角色' : '发现角色'}</h3>
        </div>
        <span>{tagFilter || category ? `${filteredItems.length} 项匹配` : `${props.total} 个角色`}</span>
      </div>

      <div className="character-thumbnail-browser">
        <button className="character-rail-arrow" type="button" aria-label="向前浏览角色" disabled={filteredItems.length < 3} onClick={() => shiftRail(-1)}><ArrowLeftOutlined /></button>
        <div className="character-thumbnail-rail" ref={railRef} aria-label="角色资源列表">
          {filteredItems.map(item => <div className={`character-thumbnail${props.selectedId === item.id ? ' is-selected' : ''}`} key={item.id}>
            <button type="button" className="character-thumbnail-select" aria-label={`查看角色：${item.name}`} aria-pressed={props.selectedId === item.id} onClick={() => props.onSelect(item.id)}>
              <span>
                <img src={item.coverUrl} alt={item.name} loading="lazy" />
                {props.selectedId === item.id ? <i><CheckOutlined aria-hidden /></i> : null}
              </span>
              <strong>{item.name}</strong>
              <small>{item.category} · {item.tags.filter(tag => tag !== '虚构成人').slice(0, 2).join(' / ')}</small>
            </button>
            <button type="button" className="character-thumbnail-favorite" aria-label={`${favorites.includes(item.id) ? '取消收藏' : '收藏'}：${item.name}`} onClick={() => props.onFavorite(item.id)}>{favorites.includes(item.id) ? <HeartFilled /> : <HeartOutlined />}</button>
          </div>)}
          {loading ? Array.from({ length: 5 }, (_, index) => <div className="character-thumbnail character-thumbnail-skeleton" key={index} aria-hidden><span /><strong /><small /></div>) : null}
          {!loading && !filteredItems.length ? <div className="character-rail-empty"><PictureOutlined /><span>{emptyLabel}</span><button type="button" onClick={resetFilters}>浏览全部资源</button></div> : null}
        </div>
        <button className="character-rail-arrow" type="button" aria-label="向后浏览角色" disabled={filteredItems.length < 3} onClick={() => shiftRail(1)}><ArrowRightOutlined /></button>
      </div>

      <div className="character-browser-meta">
        <span>{loading ? '正在整理角色…' : `${props.total} 个角色${props.isDemo ? ' · 本地演示目录' : ' · 已发布资源'}`}</span>
        <span>收藏与最近使用仅保存在当前账户的本机浏览器</span>
        {props.pages > 1 ? <div><button aria-label="上一页资源" disabled={props.page <= 1} onClick={() => props.onPageChange(props.page - 1)}><ArrowLeftOutlined /></button><span>{props.page} / {props.pages}</span><button aria-label="下一页资源" disabled={props.page >= props.pages} onClick={() => props.onPageChange(props.page + 1)}><ArrowRightOutlined /></button></div> : null}
      </div>

      <div className="character-library-dock" aria-label="角色快捷操作">
        <button type="button" aria-label="应用所选角色" disabled={applying || !imageCount} onClick={props.onApply}><PlusOutlined aria-hidden /></button>
        <button type="button" aria-label={selectedFavorite ? '取消所选角色收藏' : '收藏所选角色'} disabled={!detail} onClick={() => { if (detail) props.onFavorite(detail.id); }}>{selectedFavorite ? <HeartFilled /> : <HeartOutlined />}</button>
        <button type="button" aria-label="查看最近使用的角色" onClick={() => props.onScopeChange('recent')}><HistoryOutlined /></button>
        <button type="button" aria-label="查看全部角色" onClick={() => props.onScopeChange('all')}><AppstoreOutlined /></button>
        <button type="button" aria-label="聚焦角色搜索" onClick={() => props.searchRef.current?.focus()}><SearchOutlined /></button>
        <button type="button" aria-label="清空角色筛选" onClick={resetFilters}><ReloadOutlined /></button>
      </div>
    </section>

    <section className="character-set-panel" aria-label="角色完整设定">
      {loading || detailLoading ? <div className="character-set-state" role="status"><LoadingOutlined spin /><span>正在加载角色设定图…</span></div>
        : error || (!detail && detailError) ? <div className="character-set-state" role="alert"><PictureOutlined /><h3>{error ? '资源库暂不可用' : '详情暂不可用'}</h3><p>{error || detailError}</p><button type="button" onClick={props.onRetry}>重新加载</button></div>
          : detail && resolved ? <>
            <div className="character-set-content">
              <header className="character-set-heading">
                <div>
                  <small>数字演员展示 / 角色详情</small>
                  <h3>{detail.name}</h3>
                </div>
                <span className="character-category-chip">{detail.category}</span>
                <button type="button" className="character-set-favorite" aria-label={selectedFavorite ? '取消本机收藏' : '收藏到本机'} aria-pressed={selectedFavorite} onClick={() => props.onFavorite(detail.id)}>{selectedFavorite ? <HeartFilled /> : <HeartOutlined />}</button>
              </header>

              <div className="character-detail-stage">
                <div className="character-detail-hero">
                  {activeImage && !failedUrls.has(activeImage.url) ? <button type="button" aria-label={`放大查看主视图：${detail.name}`} onClick={() => props.onPreviewImage({ ...activeImage, label: `${detail.name} · ${activeView?.label || activeImage.label}` })}>
                    <img
                      src={activeImage.url}
                      alt={`${detail.name} 主视图`}
                      onError={() => setFailedUrls(current => new Set(current).add(activeImage.url))}
                    />
                    <span><ZoomInOutlined aria-hidden />查看大图</span>
                  </button> : <div className="character-hero-missing"><PictureOutlined /><span>主视图暂不可用</span></div>}
                </div>

                <aside className="character-detail-settings" aria-label="可调角色设定">
                  <div className="character-detail-settings-heading"><span>可调设定</span><small>{resolved.views.filter(view => view.image).length}/4</small></div>
                  <div className="character-set-views" aria-label="角色四图设定">
                    {resolved.views.map(view => <figure className={`character-set-view is-${view.shape}${!view.image ? ' is-missing' : ''}${activeView?.key === view.key ? ' is-active' : ''}`} key={view.key}>
                      {view.image && !failedUrls.has(view.image.url) ? <button
                        type="button"
                        aria-label={`放大${view.label}：${detail.name}`}
                        onClick={() => props.onPreviewImage({ label: `${detail.name} · ${view.label}`, url: view.image!.url })}
                        onPointerEnter={() => setActiveViewKey(view.key)}
                        onFocus={() => setActiveViewKey(view.key)}
                      >
                        <img src={view.image.url} alt={`${detail.name} · ${view.label}`} onError={() => setFailedUrls(current => new Set(current).add(view.image!.url))} />
                      </button> : <div className="character-view-missing"><PictureOutlined aria-hidden /><strong>{view.image ? `${view.label}加载失败` : `暂缺${view.label}`}</strong>{view.image ? <button type="button" onClick={() => setFailedUrls(current => new Set([...current].filter(url => url !== view.image!.url)))}>重试图片</button> : null}</div>}
                      <figcaption>{view.label}</figcaption>
                    </figure>)}
                  </div>
                </aside>
              </div>

              <div className="character-detail-identity">
                <div>
                  <h4>{detail.name}</h4>
                  <p>{detail.category} · {detail.tags.filter(tag => tag !== '虚构成人').slice(0, 3).join(' / ')}</p>
                </div>
                <span>官方角色</span>
              </div>

              <CharacterVoiceManager detail={detail} onVoiceChanged={props.onVoiceChanged} />

              {resolved.extras.length ? <div className="character-set-extras"><span>其它已有设定图</span>{resolved.extras.map((image, index) => <button type="button" key={`${image.url}-${index}`} onClick={() => props.onPreviewImage({ ...image, label: `${detail.name} · ${image.label}` })}>{image.label}<ZoomInOutlined aria-hidden /></button>)}</div> : null}
              <details className="character-set-info"><summary>角色说明与授权</summary><p>{detail.description}</p>{resolved.missing.length ? <p className="character-set-missing-note" role="status">此角色尚缺 {resolved.missing.join('、')}；现有图片仍可作为一套资源应用。</p> : null}{detail.licenseNote ? <p>{detail.licenseNote}{detail.author ? ` · ${detail.author}` : ''}</p> : null}</details>
              {detailError ? <div className="creative-inline-warning" role="alert">{detailError}<button onClick={props.onRetry}>重试</button></div> : null}
            </div>
            <footer className="character-set-footer">
              <div><p>{props.replacementViewLabel ? `仅替换当前「${props.replacementViewLabel}」，其它图片保持不变` : `${imageCount} 张设定图可添加到画布`}</p>{targetName ? <small title={targetName}>连接至「{targetName}」</small> : null}</div>
              <button type="button" className="character-apply" aria-label={applying ? '正在应用' : applyLabel} disabled={applying || !imageCount} onClick={props.onApply}>{applying ? <LoadingOutlined spin /> : <PlusOutlined aria-hidden />}{applying ? '正在应用…' : applyLabel}</button>
            </footer>
          </> : <div className="character-set-state"><PictureOutlined /><h3>{emptyLabel}</h3><p>调整搜索或筛选，选择角色查看完整设定。</p></div>}
    </section>
  </div>;
}
