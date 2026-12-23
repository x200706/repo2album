// ==================================================
// 配置設置 - 請直接修改以下配置
// ==================================================
const config = {
  // GitHub 倉庫信息
  repoOwner: 'x200706', // 請修改為你的 GitHub 使用者名稱
  repoName: 'repo2album', // 請修改為你的 GitHub 倉庫名
  branch: 'main', // 部署分支，通常為 main

  // 相簿配置
  albumsPath: 'albums', // 相簿存放的資料夾名稱

  // 支援的圖片格式
  supportedImageFormats: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'],

  // API 請求配置
  apiBaseUrl: 'https://api.github.com',
  rawBaseUrl: 'https://raw.githubusercontent.com',

  // 外觀配置
  siteTitle: 'repo2album', // 網站標題
  siteDescription: '把Github倉庫秒變公開相簿' // 網站描述
};

// ==================================================
// 以下為程式本體
// ==================================================
const $ = (sel) => document.querySelector(sel);

const el = {
  albums: $('#albums-container'),
  details: $('#album-details'),
  title: $('#album-title'),
  count: $('#album-count'),
  photos: $('#photos-container'),
  back: $('#back-to-albums'),
  lb: $('#lightbox'),
  lbImage: $('.lb-image'),
  lbName: $('.lb-name'),
  lbCounter: $('.lb-counter'),
  lbPrev: $('.lb-prev'),
  lbNext: $('.lb-next'),
  lbClose: $('.lb-close')
};

const NO_IMAGE = 'no_image.png';
const cache = new Map(); // 同一路徑只打一次 API（未認證每小時 60 次）

// ---------- 工具 ----------
function escapeHTML(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function encodePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

function rawUrl(path) {
  return `${config.rawBaseUrl}/${config.repoOwner}/${config.repoName}/${config.branch}/${encodePath(path)}`;
}

function isImage(item) {
  if (item.type !== 'file') return false;
  const ext = item.name.split('.').pop().toLowerCase();
  return config.supportedImageFormats.includes(ext);
}

const collator = new Intl.Collator('zh-Hant', { numeric: true, sensitivity: 'base' });
const byName = (a, b) => collator.compare(a.name, b.name);

async function fetchContents(path) {
  if (cache.has(path)) return cache.get(path);
  const url = `${config.apiBaseUrl}/repos/${config.repoOwner}/${config.repoName}/contents/${encodePath(path)}?ref=${encodeURIComponent(config.branch)}`;
  const request = fetch(url).then(async (res) => {
    if (!res.ok) {
      const limited = res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0';
      const err = new Error(limited
        ? 'GitHub API 每小時請求次數已用完，請稍後再試'
        : `GitHub API 回應 ${res.status} ${res.statusText}`);
      err.url = url;
      throw err;
    }
    return res.json();
  });
  cache.set(path, request);
  request.catch(() => cache.delete(path));
  return request;
}

function statusHTML(text, { loading = false } = {}) {
  return `<div class="status">${loading ? '<span class="spinner"></span>' : ''}<p>${escapeHTML(text)}</p></div>`;
}

function errorHTML(error) {
  return `
    <div class="status error">
      <p>載入失敗：${escapeHTML(error.message)}</p>
      <p class="muted">請確認 gallery.js 中的使用者名稱、倉庫名稱與分支是否正確，以及倉庫是否公開。</p>
      ${error.url ? `<p><code>${escapeHTML(error.url)}</code></p>` : ''}
    </div>`;
}

// 縮圖載入完成後再淡入；失敗改顯示預設圖
function thumbImg(src, alt) {
  return `<img src="${escapeHTML(src)}" alt="${escapeHTML(alt)}" loading="lazy" decoding="async"
    onload="this.classList.add('loaded')"
    onerror="this.onerror=null;this.src='${NO_IMAGE}'">`;
}

// ---------- 相簿列表 ----------
async function loadAlbums() {
  el.albums.innerHTML = statusHTML('正在載入相簿…', { loading: true });
  try {
    const items = await fetchContents(config.albumsPath);
    const dirs = items.filter((i) => i.type === 'dir').sort(byName);

    const albums = await Promise.all(dirs.map(async (dir) => {
      try {
        const photos = (await fetchContents(dir.path)).filter(isImage).sort(byName);
        return { name: dir.name, cover: photos[0] || null, count: photos.length };
      } catch {
        return { name: dir.name, cover: null, count: 0 };
      }
    }));

    const visible = albums.filter((a) => a.count > 0);
    if (visible.length === 0) {
      el.albums.innerHTML = statusHTML(`還沒有相簿。在 ${config.albumsPath} 資料夾裡建立子資料夾並放入照片即可。`);
      return;
    }

    el.albums.innerHTML = visible.map((a, i) => `
      <button class="album-card fade-in" type="button" data-album="${escapeHTML(a.name)}" style="animation-delay:${i * 60}ms">
        <span class="thumb">${thumbImg(a.cover ? rawUrl(a.cover.path) : NO_IMAGE, a.name)}</span>
        <span class="meta">
          <span class="name">${escapeHTML(a.name)}</span>
          <span class="count">${a.count} 張</span>
        </span>
      </button>`).join('');
  } catch (error) {
    console.error(error);
    el.albums.innerHTML = errorHTML(error);
  }
}

el.albums.addEventListener('click', (e) => {
  const card = e.target.closest('.album-card');
  if (card) openAlbum(card.dataset.album);
});

// ---------- 相簿內頁 ----------
let currentPhotos = [];

async function openAlbum(name, { push = true } = {}) {
  if (push) {
    const url = new URL(location.href);
    url.searchParams.set('album', name);
    history.pushState({ album: name }, '', url);
  }

  document.title = `${name}｜${config.siteTitle}`;
  el.title.textContent = name;
  el.count.textContent = '';
  el.albums.hidden = true;
  el.details.hidden = false;
  el.photos.innerHTML = statusHTML('正在載入照片…', { loading: true });
  window.scrollTo(0, 0);

  try {
    const photos = (await fetchContents(`${config.albumsPath}/${name}`)).filter(isImage).sort(byName);
    if (el.title.textContent !== name) return; // 載入期間已切換到別本
    currentPhotos = photos.map((p) => ({ name: p.name, url: rawUrl(p.path) }));

    if (currentPhotos.length === 0) {
      el.photos.innerHTML = statusHTML('這本相簿還沒有照片');
      return;
    }

    el.count.textContent = `${currentPhotos.length} 張`;
    el.photos.innerHTML = currentPhotos.map((p, i) => `
      <button class="photo-card fade-in" type="button" data-index="${i}" style="animation-delay:${Math.min(i, 20) * 30}ms" aria-label="${escapeHTML(p.name)}">
        <span class="thumb">${thumbImg(p.url, p.name)}</span>
      </button>`).join('');
  } catch (error) {
    console.error(error);
    el.photos.innerHTML = errorHTML(error);
  }
}

function showAlbumList({ push = true } = {}) {
  if (push) {
    const url = new URL(location.href);
    url.searchParams.delete('album');
    history.pushState({}, '', url);
  }
  closeLightbox();
  document.title = config.siteTitle;
  el.details.hidden = true;
  el.albums.hidden = false;
}

el.photos.addEventListener('click', (e) => {
  const card = e.target.closest('.photo-card');
  if (card) openLightbox(Number(card.dataset.index));
});

el.back.addEventListener('click', () => showAlbumList());

// ---------- 燈箱（含左右切換） ----------
let lbIndex = 0;
let lastFocus = null;

function preload(i) {
  const p = currentPhotos[i];
  if (p) new Image().src = p.url;
}

function showPhoto(i) {
  if (i < 0 || i >= currentPhotos.length) return;
  lbIndex = i;
  const p = currentPhotos[i];

  el.lbImage.classList.add('switching');
  const img = new Image();
  img.onload = img.onerror = () => {
    if (lbIndex !== i) return; // 連按時只顯示最後一張
    el.lbImage.src = p.url;
    el.lbImage.alt = p.name;
    el.lbImage.classList.remove('switching');
  };
  img.src = p.url;

  el.lbName.textContent = p.name;
  el.lbCounter.textContent = `${i + 1} / ${currentPhotos.length}`;
  el.lbPrev.disabled = i === 0;
  el.lbNext.disabled = i === currentPhotos.length - 1;

  preload(i + 1);
  preload(i - 1);
}

function openLightbox(i) {
  lastFocus = document.activeElement;
  const single = currentPhotos.length < 2;
  el.lbPrev.hidden = single;
  el.lbNext.hidden = single;
  el.lb.hidden = false;
  document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => el.lb.classList.add('open'));
  showPhoto(i);
  el.lbClose.focus();
}

function closeLightbox() {
  if (el.lb.hidden) return;
  el.lb.classList.remove('open');
  document.body.style.overflow = '';
  setTimeout(() => {
    el.lb.hidden = true;
    el.lbImage.removeAttribute('src');
  }, 250);
  if (lastFocus) lastFocus.focus();
}

const prev = () => showPhoto(lbIndex - 1);
const next = () => showPhoto(lbIndex + 1);

el.lbPrev.addEventListener('click', prev);
el.lbNext.addEventListener('click', next);
el.lbClose.addEventListener('click', closeLightbox);

// 點黑色背景關閉（點圖片或按鈕不關）
el.lb.addEventListener('click', (e) => {
  if (e.target === el.lb || e.target.classList.contains('lb-figure')) closeLightbox();
});

document.addEventListener('keydown', (e) => {
  if (el.lb.hidden) return;
  if (e.key === 'Escape') closeLightbox();
  else if (e.key === 'ArrowLeft') prev();
  else if (e.key === 'ArrowRight') next();
});

// 手機左右滑動切換
let touchX = null;
let touchY = null;
el.lb.addEventListener('touchstart', (e) => {
  touchX = e.touches[0].clientX;
  touchY = e.touches[0].clientY;
}, { passive: true });
el.lb.addEventListener('touchend', (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  const dy = e.changedTouches[0].clientY - touchY;
  touchX = touchY = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) (dx < 0 ? next : prev)();
});

// ---------- 啟動 ----------
function route() {
  const album = new URLSearchParams(location.search).get('album');
  if (album) openAlbum(album, { push: false });
  else showAlbumList({ push: false });
}

window.addEventListener('popstate', route);

document.addEventListener('DOMContentLoaded', () => {
  $('#site-title').textContent = config.siteTitle;
  $('#site-description').textContent = config.siteDescription;
  document.title = config.siteTitle;
  loadAlbums();
  route();
});
