(function () {
  'use strict';

  var TYPE_MAP = {
    video: ['mp4','avi','mkv','mov','wmv','flv','webm','m4v','rmvb','rm','ts','mpg','mpeg','3gp','vob','f4v'],
    image: ['jpg','jpeg','png','bmp','webp','svg','ico','tiff','tif','psd','raw','cr2','nef','heic'],
    gif: ['gif'],
    audio: ['mp3','wav','flac','aac','ogg','wma','m4a','ape','alac','opus'],
    book: ['txt','pdf'],
    document: ['doc','docx','md','mobi','rtf','ppt','pptx','xls','xlsx','csv'],
    archive: ['zip','rar','7z','tar','gz','bz2','xz','iso','dmg']
  };

  var TYPE_ICONS = {
    video: '🎬', image: '🖼️', gif: '✨', game: '🎮', app: '📱',
    audio: '🎵', book: '📚', document: '📄', archive: '📦', other: '📁'
  };

  var TYPE_NAMES = {
    video: '视频', image: '图片', gif: '动图', game: '游戏', app: '应用',
    audio: '音频', book: '书籍', document: '文档', archive: '压缩包', other: '其他'
  };

  var TYPE_COLORS = {
    video: '#f85149', image: '#58a6ff', gif: '#bc8cff', game: '#3fb950', app: '#79c0ff',
    audio: '#f778ba', book: '#3fb950', document: '#d29922', archive: '#8b949e', other: '#6e7681'
  };

  var THUMBNAIL_EXTS = ['jpg','jpeg','png','gif','webp','bmp'];

  var KEYS = { favorites: 'resbox_fav', recent: 'resbox_recent' };
  var RECENT_MAX = 60;

  var state = {
    files: [],
    typeCounts: {},
    folderTree: null,
    currentView: 'home',
    viewMode: 'grid',
    searchQuery: '',
    sortBy: 'name',
    sortOrder: 'asc',
    favorites: {},
    recent: [],
    selectedFiles: {},
    batchMode: false,
    currentFolder: '',
    mediaFiles: [],
    mediaIndex: 0,
    mediaViewerOpen: false,
    bookCovers: {},
    appCovers: {},
    gameCovers: {},
    videoCovers: {},
    fileTags: {},
    _filtered: null
  };

  var explanationState = {
    files: [],
    currentFile: null,
    content: '',
    loading: false
  };

  var dom = {};

  var zoomState = {
    scale: 1,
    minScale: 1,
    maxScale: 5,
    panX: 0,
    panY: 0,
    isDragging: false,
    dragStartX: 0,
    dragStartY: 0,
    lastPanX: 0,
    lastPanY: 0,
    pinchStartDist: 0,
    pinchStartScale: 1,
    pinchStartPanX: 0,
    pinchStartPanY: 0,
    pinchStartMidX: 0,
    pinchStartMidY: 0
  };

  var THUMB_DB_NAME = 'resbox_thumbnails';
  var THUMB_DB_VERSION = 1;
  var THUMB_STORE = 'thumbs';
  var _thumbDB = null;

  function openThumbDB(callback) {
    if (_thumbDB) { callback(_thumbDB); return; }
    try {
      var req = indexedDB.open(THUMB_DB_NAME, THUMB_DB_VERSION);
      req.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains(THUMB_STORE)) {
          db.createObjectStore(THUMB_STORE);
        }
      };
      req.onsuccess = function (e) {
        _thumbDB = e.target.result;
        callback(_thumbDB);
      };
      req.onerror = function () { callback(null); };
    } catch (e) { callback(null); }
  }

  function getThumbCache(key, callback) {
    openThumbDB(function (db) {
      if (!db) { callback(null); return; }
      try {
        var tx = db.transaction(THUMB_STORE, 'readonly');
        var req = tx.objectStore(THUMB_STORE).get(key);
        req.onsuccess = function () { callback(req.result || null); };
        req.onerror = function () { callback(null); };
      } catch (e) { callback(null); }
    });
  }

  function setThumbCache(key, value) {
    openThumbDB(function (db) {
      if (!db) return;
      try {
        var tx = db.transaction(THUMB_STORE, 'readwrite');
        tx.objectStore(THUMB_STORE).put(value, key);
      } catch (e) {}
    });
  }

  function clearThumbCache(callback) {
    openThumbDB(function (db) {
      if (!db) { if (callback) callback(); return; }
      try {
        var tx = db.transaction(THUMB_STORE, 'readwrite');
        var req = tx.objectStore(THUMB_STORE).clear();
        req.onsuccess = function () { if (callback) callback(); };
        req.onerror = function () { if (callback) callback(); };
      } catch (e) { if (callback) callback(); }
    });
  }

  var VDIM_PREFIX = 'vd_';
  function getVideoDim(key, callback) {
    getThumbCache(VDIM_PREFIX + key, callback);
  }
  function setVideoDim(key, w, h) {
    setThumbCache(VDIM_PREFIX + key, { w: w, h: h });
  }

  var thumbPool = (function () {
    var maxConcurrent = 3;
    var running = 0;
    var queue = [];

    function runNext() {
      if (running >= maxConcurrent || queue.length === 0) return;
      var task = queue.shift();
      running++;
      task(function () {
        running--;
        runNext();
      });
    }

    return {
      enqueue: function (fn) {
        if (running < maxConcurrent) {
          running++;
          fn(function () {
            running--;
            runNext();
          });
        } else {
          queue.push(fn);
        }
      },
      reset: function () {
        queue = [];
        running = 0;
      }
    };
  })();

  function $(id) { return document.getElementById(id); }
  function $$(sel, ctx) { return (ctx || document).querySelectorAll(sel); }

  function escHtml(s) {
    var d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
  }

  function getFileType(ext, path) {
    ext = (ext || '').replace('.', '').toLowerCase();
    if (ext === 'exe' || ext === 'lnk') return 'app';
    if (path) {
      var lower = path.toLowerCase();
      if (lower.indexOf('game/') === 0 || lower.indexOf('game\\') === 0) {
        return 'other';
      }
    }
    if (TYPE_MAP.book.indexOf(ext) !== -1) return 'book';
    for (var type in TYPE_MAP) {
      if (TYPE_MAP[type].indexOf(ext) !== -1) return type;
    }
    return 'other';
  }

  function formatSize(bytes) {
    if (!bytes || bytes === 0) return '0 B';
    var units = ['B','KB','MB','GB','TB'];
    var i = Math.floor(Math.log(bytes) / Math.log(1024));
    return (bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1) + ' ' + units[i];
  }

  function fileId(path) {
    return path.replace(/[^a-zA-Z0-9\u4e00-\u9fff]/g, '_');
  }

  function isImageType(type) { return type === 'image' || type === 'gif'; }
  function canPreview(file) { return THUMBNAIL_EXTS.indexOf(file.ext.replace('.', '')) !== -1; }

  function loadFavorites() {
    try { state.favorites = JSON.parse(localStorage.getItem(KEYS.favorites) || '{}'); }
    catch (e) { state.favorites = {}; }
  }
  function saveFavorites() {
    try { localStorage.setItem(KEYS.favorites, JSON.stringify(state.favorites)); } catch (e) {}
  }
  function loadRecent() {
    try { state.recent = JSON.parse(localStorage.getItem(KEYS.recent) || '[]'); }
    catch (e) { state.recent = []; }
  }
  function saveRecent() {
    try { localStorage.setItem(KEYS.recent, JSON.stringify(state.recent)); } catch (e) {}
  }

  // 通用封面存储工厂 - 合并 book/app/game/video 四种封面存储
  function createCoverStore(storageKey, stateKey) {
    return {
      load: function () {
        try { state[stateKey] = JSON.parse(localStorage.getItem(storageKey) || '{}'); }
        catch (e) { state[stateKey] = {}; }
      },
      save: function () {
        try { localStorage.setItem(storageKey, JSON.stringify(state[stateKey])); } catch (e) {}
      },
      get: function (fileId) { return state[stateKey][fileId] || ''; },
      set: function (fileId, value) { state[stateKey][fileId] = value; this.save(); },
      remove: function (fileId) { delete state[stateKey][fileId]; this.save(); }
    };
  }

  var bookCoverStore = createCoverStore('resbox_novel_covers', 'bookCovers');
  var appCoverStore = createCoverStore('resbox_app_covers', 'appCovers');
  var gameCoverStore = createCoverStore('resbox_game_covers', 'gameCovers');
  var videoCoverStore = createCoverStore('resbox_video_covers', 'videoCovers');

  // 向后兼容的包装函数
  function loadbookCovers() { bookCoverStore.load(); }
  function savebookCovers() { bookCoverStore.save(); }
  function getBookCover(fileId) { return bookCoverStore.get(fileId); }
  function setBookCover(fileId, v) { bookCoverStore.set(fileId, v); }
  function removeBookCover(fileId) { bookCoverStore.remove(fileId); }

  function loadAppCovers() { appCoverStore.load(); }
  function saveAppCovers() { appCoverStore.save(); }
  function getAppCover(fileId) { return appCoverStore.get(fileId); }
  function setAppCover(fileId, v) { appCoverStore.set(fileId, v); }
  function removeAppCover(fileId) { appCoverStore.remove(fileId); }

  function loadGameCovers() { gameCoverStore.load(); }
  function saveGameCovers() { gameCoverStore.save(); }
  function getGameCover(fileId) { return gameCoverStore.get(fileId); }
  function setGameCover(fileId, v) { gameCoverStore.set(fileId, v); }
  function removeGameCover(fileId) { gameCoverStore.remove(fileId); }

  function loadVideoCovers() { videoCoverStore.load(); }
  function saveVideoCovers() { videoCoverStore.save(); }
  function getVideoCover(fileId) { return videoCoverStore.get(fileId); }
  function setVideoCover(fileId, v) { videoCoverStore.set(fileId, v); }
  function removeVideoCover(fileId) { videoCoverStore.remove(fileId); }

  function getSelectImageFiles() {
    return state.files.filter(function (f) {
      if (f.type !== 'image' && f.type !== 'gif') return false;
      var lowerPath = f.path.toLowerCase();
      return lowerPath.indexOf('select image/') !== -1 || lowerPath.indexOf('select image\\') !== -1;
    });
  }

  var appIconCache = {};
  function readDWordLE(buf, offset) {
    return buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16) | (buf[offset + 3] << 24);
  }
  function readWordLE(buf, offset) {
    return buf[offset] | (buf[offset + 1] << 8);
  }
  function rvaToOffset(buf, sectionStart, numSections, rva) {
    for (var i = 0; i < numSections; i++) {
      var s = sectionStart + i * 40;
      var vSize = readDWordLE(buf, s + 8);
      var vAddr = readDWordLE(buf, s + 12);
      var rawSize = readDWordLE(buf, s + 16);
      var rawPtr = readDWordLE(buf, s + 20);
      if (rva >= vAddr && rva < vAddr + Math.max(vSize, rawSize)) {
        return rawPtr + (rva - vAddr);
      }
    }
    return -1;
  }
  function parseResourceDir(buf, offset, resSectionStart, groupIconId) {
    var numNamed = readWordLE(buf, offset + 12);
    var numId = readWordLE(buf, offset + 14);
    var entries = offset + 16;
    var result = null;
    for (var i = 0; i < numNamed + numId; i++) {
      var e = entries + i * 8;
      var nameOrId = readDWordLE(buf, e);
      var dataOrDir = readDWordLE(buf, e + 4);
      if (nameOrId === 14 && !(dataOrDir & 0x80000000)) {
        var dataOffset = resSectionStart + (dataOrDir - readDWordLE(buf, 0));
        var iconGroupData = buf.slice(dataOffset, dataOffset + 6);
        return { type: 'group', data: iconGroupData, dataOffset: dataOffset };
      }
      if (nameOrId === 3 && !(dataOrDir & 0x80000000)) {
        var iconDataOffset = resSectionStart + (dataOrDir - readDWordLE(buf, 0));
        var iconSize = readDWordLE(buf, e + 4);
        var dirOffset = resSectionStart + readDWordLE(buf, 0);
        var dirNumNamed = readWordLE(buf, dirOffset + 12);
        var dirNumId = readWordLE(buf, dirOffset + 14);
        for (var j = 0; j < dirNumNamed + dirNumId; j++) {
          var de = dirOffset + 16 + j * 8;
          var rNameOrId = readDWordLE(buf, de);
          if (rNameOrId === 14) {
            var subDirOff = readDWordLE(buf, de + 4) & 0x7FFFFFFF;
            var subDir = resSectionStart + subDirOff;
            var subNum = readWordLE(buf, subDir + 14);
            for (var k = 0; k < subNum; k++) {
              var se = subDir + 16 + k * 8;
              var langId = readDWordLE(buf, se);
              var langData = readDWordLE(buf, se + 4);
              if (langData & 0x80000000) {
                var langDirOff = langData & 0x7FFFFFFF;
                var langDir = resSectionStart + langDirOff;
                var langDataEntry = readDWordLE(buf, langDir + 16 + 4);
                if (langDataEntry & 0x80000000) continue;
                var finalOffset = resSectionStart + (langDataEntry - readDWordLE(buf, 0));
                var finalSize = readDWordLE(buf, finalOffset - 8 > resSectionStart ? finalOffset - 8 : resSectionStart);
                return { type: 'icon', data: buf.slice(finalOffset, finalOffset + 30000), rva: langDataEntry };
              }
            }
          }
        }
        return { type: 'icon_direct', data: buf.slice(iconDataOffset, iconDataOffset + 30000) };
      }
    }
    return result;
  }
  function extractExeIcon(file) {
    if (appIconCache[file.id]) {
      return Promise.resolve(appIconCache[file.id]);
    }
    var customCover = getAppCover(file.id);
    if (customCover) {
      return Promise.resolve(customCover);
    }
    if (file.size && file.size > 104857600) {
      return Promise.resolve('');
    }
    return fetch(encodeURI(file.path))
      .then(function (res) {
        if (!res.ok) throw new Error('fetch failed');
        return res.arrayBuffer();
      })
      .then(function (buffer) {
        var buf = new Uint8Array(buffer);
        if (buf.length < 64) throw new Error('file too small');
        if (buf[0] !== 0x4D || buf[1] !== 0x5A) throw new Error('not PE');
        var peOff = readDWordLE(buf, 0x3C);
        if (peOff + 4 > buf.length) throw new Error('invalid PE offset');
        if (buf[peOff] !== 0x50 || buf[peOff + 1] !== 0x45) throw new Error('no PE sig');
        var numSections = readWordLE(buf, peOff + 6);
        var sizeOfOpt = readWordLE(buf, peOff + 20);
        var optOff = peOff + 24;
        var magic = readWordLE(buf, optOff);
        var ddStart, numRvaAndSizes;
        if (magic === 0x10B) {
          ddStart = optOff + 96;
          numRvaAndSizes = readDWordLE(buf, optOff + 92);
        } else if (magic === 0x20B) {
          ddStart = optOff + 112;
          numRvaAndSizes = readDWordLE(buf, optOff + 108);
        } else {
          throw new Error('unknown PE magic');
        }
        if (numRvaAndSizes < 3) throw new Error('no resource dir');
        var resRva = readDWordLE(buf, ddStart + 16);
        var resSize = readDWordLE(buf, ddStart + 20);
        if (resRva === 0) throw new Error('no resource RVA');
        var sectionStart = optOff + sizeOfOpt;
        var resFileOff = rvaToOffset(buf, sectionStart, numSections, resRva);
        if (resFileOff === -1) throw new Error('cannot resolve RVA');
        var baseRva = readDWordLE(buf, resFileOff);
        var numNamed = readWordLE(buf, resFileOff + 12);
        var numId = readWordLE(buf, resFileOff + 14);
        var groupIconEntry = null;
        var iconEntries = [];
        var entriesOff = resFileOff + 16;
        for (var i = 0; i < numNamed + numId; i++) {
          var entryOff = entriesOff + i * 8;
          var entryId = readDWordLE(buf, entryOff);
          var entryData = readDWordLE(buf, entryOff + 4);
          if (entryId === 14 && (entryData & 0x80000000)) {
            var subDirOff = resFileOff + (entryData & 0x7FFFFFFF);
            var subNumNamed = readWordLE(buf, subDirOff + 12);
            var subNumId = readWordLE(buf, subDirOff + 14);
            var subEntries = subDirOff + 16;
            for (var j = 0; j < subNumNamed + subNumId; j++) {
              var se = subEntries + j * 8;
              var subEntryData = readDWordLE(buf, se + 4);
              if (subEntryData & 0x80000000) {
                var langDirOff = resFileOff + (subEntryData & 0x7FFFFFFF);
                var langNum = readWordLE(buf, langDirOff + 14);
                var langEntries = langDirOff + 16;
                if (langNum > 0) {
                  var leafData = readDWordLE(buf, langEntries + 4);
                  if (!(leafData & 0x80000000)) {
                    var grpRva = leafData;
                    var grpOffset = rvaToOffset(buf, sectionStart, numSections, grpRva);
                    if (grpOffset !== -1) {
                      groupIconEntry = grpOffset;
                    }
                  }
                }
              }
            }
          }
          if (entryId === 3 && (entryData & 0x80000000)) {
            var iconSubDirOff = resFileOff + (entryData & 0x7FFFFFFF);
            var iconSubNum = readWordLE(buf, iconSubDirOff + 14);
            var iconSubEntries = iconSubDirOff + 16;
            for (var k = 0; k < iconSubNum; k++) {
              var ie = iconSubEntries + k * 8;
              var iconSubData = readDWordLE(buf, ie + 4);
              if (iconSubData & 0x80000000) {
                var iconLangDirOff = resFileOff + (iconSubData & 0x7FFFFFFF);
                var iconLangNum = readWordLE(buf, iconLangDirOff + 14);
                var iconLangEntries = iconLangDirOff + 16;
                if (iconLangNum > 0) {
                  var iconLeafData = readDWordLE(buf, iconLangEntries + 4);
                  if (!(iconLeafData & 0x80000000)) {
                    var iconDataRva = iconLeafData;
                    var iconDataSize = readDWordLE(buf, iconLangEntries);
                    var iconDataOffset = rvaToOffset(buf, sectionStart, numSections, iconDataRva);
                    if (iconDataOffset !== -1 && iconDataOffset + iconDataSize <= buf.length) {
                      iconEntries.push({ offset: iconDataOffset, size: iconDataSize });
                    }
                  }
                }
              }
            }
          }
        }
        if (groupIconEntry !== null) {
          var grpCount = readWordLE(buf, groupIconEntry + 4);
          var bestIdx = 0;
          var bestScore = -1;
          for (var g = 0; g < grpCount; g++) {
            var ge = groupIconEntry + 6 + g * 14;
            var w = buf[ge] || 256;
            var h = buf[ge + 1] || 256;
            var bpp = readWordLE(buf, ge + 6);
            var score = w * h * bpp;
            if (score > bestScore) {
              bestScore = score;
              bestIdx = g;
            }
          }
          var bestEntry = groupIconEntry + 6 + bestIdx * 14;
          var iconNID = readWordLE(buf, bestEntry + 12);
          var bestW = buf[bestEntry] || 256;
          var bestH = buf[bestEntry + 1] || 256;
          for (var m = 0; m < iconEntries.length; m++) {
            var ieData = buf.slice(iconEntries[m].offset, iconEntries[m].offset + iconEntries[m].size);
            if (ieData.length >= 4) {
              var icoW = ieData[0] || 256;
              var icoH = ieData[1] || 256;
              if (icoW === bestW && icoH === bestH) {
                var icoBpp = readWordLE(buf, iconEntries[m].offset + 6);
                if (icoBpp === readWordLE(buf, bestEntry + 6)) {
                  var icoDir = new ArrayBuffer(22);
                  var icoDirView = new Uint8Array(icoDir);
                  icoDirView[0] = 0; icoDirView[1] = 0;
                  icoDirView[2] = 1; icoDirView[3] = 0;
                  icoDirView[4] = 1; icoDirView[5] = 0;
                  icoDirView[6] = bestW < 256 ? bestW : 0;
                  icoDirView[7] = bestH < 256 ? bestH : 0;
                  icoDirView[8] = 0; icoDirView[9] = 0;
                  icoDirView[10] = 1; icoDirView[11] = 0;
                  icoDirView[12] = 32; icoDirView[13] = 0;
                  var payloadSize = iconEntries[m].size;
                  icoDirView[14] = payloadSize & 0xFF;
                  icoDirView[15] = (payloadSize >> 8) & 0xFF;
                  icoDirView[16] = (payloadSize >> 16) & 0xFF;
                  icoDirView[17] = (payloadSize >> 24) & 0xFF;
                  icoDirView[18] = 22; icoDirView[19] = 0; icoDirView[20] = 0; icoDirView[21] = 0;
                  var icoFile = new Uint8Array(22 + payloadSize);
                  icoFile.set(icoDirView);
                  icoFile.set(buf.slice(iconEntries[m].offset, iconEntries[m].offset + payloadSize), 22);
                  var blob = new Blob([icoFile], { type: 'image/x-icon' });
                  var url = URL.createObjectURL(blob);
                  appIconCache[file.id] = url;
                  return url;
                }
              }
            }
          }
        }
        if (iconEntries.length > 0) {
          var largest = iconEntries[0];
          for (var n = 1; n < iconEntries.length; n++) {
            if (iconEntries[n].size > largest.size) largest = iconEntries[n];
          }
          var icoData = buf.slice(largest.offset, largest.offset + largest.size);
          var icoBlob = new Blob([icoData], { type: 'image/x-icon' });
          var icoUrl = URL.createObjectURL(icoBlob);
          appIconCache[file.id] = icoUrl;
          return icoUrl;
        }
        throw new Error('no icon found');
      })
      .catch(function () {
        return '';
      });
  }

  // 通用封面选择器 - 合并 book/app/game 三种封面选择器
  function showCoverPickerGeneric(fileId, type) {
    var configs = {
      book:   { title: '选择封面图片',     get: getBookCover,   set: setBookCover,   remove: removeBookCover,   removeText: '✕ 移除当前封面',     removeMsg: '已移除封面',     setMsg: '封面已设置' },
      app:    { title: '选择应用预览图',   get: getAppCover,    set: setAppCover,    remove: removeAppCover,    removeText: '✕ 移除自定义预览图', removeMsg: '已移除自定义预览图', setMsg: '预览图已设置' },
      game:   { title: '选择游戏预览图',   get: getGameCover,   set: setGameCover,   remove: removeGameCover,   removeText: '✕ 移除自定义预览图', removeMsg: '已移除自定义预览图', setMsg: '预览图已设置' }
    };
    var cfg = configs[type];
    if (!cfg) return;

    var images = getSelectImageFiles();
    if (images.length === 0) {
      toast('select image 文件夹中没有可用的图片', 'error');
      return;
    }

    var overlay = document.createElement('div');
    overlay.className = 'cp-overlay';
    var dialog = document.createElement('div');
    dialog.className = 'cp-dialog';

    function closePicker() {
      if (overlay.parentNode) document.body.removeChild(overlay);
      if (dialog.parentNode) document.body.removeChild(dialog);
    }
    overlay.addEventListener('click', closePicker);

    var header = document.createElement('div');
    header.className = 'cp-header';
    header.innerHTML = '<span>' + cfg.title + '</span>';
    var closeBtn = document.createElement('button');
    closeBtn.className = 'icon-btn';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', closePicker);
    header.appendChild(closeBtn);
    dialog.appendChild(header);

    var currentCover = cfg.get(fileId);
    if (currentCover) {
      var removeRow = document.createElement('div');
      removeRow.className = 'cp-row';
      var removeBtn = document.createElement('button');
      removeBtn.className = 'cp-remove-btn';
      removeBtn.textContent = cfg.removeText;
      removeBtn.addEventListener('click', function () {
        cfg.remove(fileId);
        closePicker();
        renderContent();
        toast(cfg.removeMsg, 'success');
      });
      removeRow.appendChild(removeBtn);
      dialog.appendChild(removeRow);
    }

    var grid = document.createElement('div');
    grid.className = 'cp-grid';
    for (var i = 0; i < images.length; i++) {
      var img = document.createElement('div');
      img.className = 'cp-item';
      if (images[i].path === currentCover) img.classList.add('active');
      img.style.backgroundImage = 'url(' + encodeURI(images[i].path) + ')';
      img.setAttribute('title', images[i].name);
      var label = document.createElement('div');
      label.className = 'cp-item-label';
      label.textContent = images[i].name;
      img.appendChild(label);
      (function (imagePath) {
        img.addEventListener('click', function () {
          cfg.set(fileId, imagePath);
          closePicker();
          renderContent();
          toast(cfg.setMsg, 'success');
        });
      })(images[i].path);
      grid.appendChild(img);
    }
    dialog.appendChild(grid);
    document.body.appendChild(overlay);
    document.body.appendChild(dialog);
  }

  // 向后兼容的包装函数
  function showCoverPicker(fileId) { showCoverPickerGeneric(fileId, 'book'); }
  function showAppCoverPicker(fileId) { showCoverPickerGeneric(fileId, 'app'); }
  function showGameCoverPicker(fileId) { showCoverPickerGeneric(fileId, 'game'); }

  function toast(msg, type) {
    type = type || 'info';
    var el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    dom.toastContainer.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transform = 'translateY(12px)';
      el.style.transition = '.3s ease';
      setTimeout(function () { el.remove(); }, 300);
    }, 2500);
  }

  function processData(rawFiles) {
    state.files = [];
    state.typeCounts = { video:0, image:0, gif:0, game:0, app:0, audio:0, document:0, archive:0, other:0, book:0 };
    var tree = {};

    for (var i = 0; i < rawFiles.length; i++) {
      var f = rawFiles[i];
      var type = getFileType(f.ext, f.path);
      var lp = f.path.toLowerCase();
      var isSelectImage = lp.indexOf('select image/') === 0 || lp.indexOf('select image\\') === 0;
      if (!isSelectImage) {
        state.typeCounts[type] = (state.typeCounts[type] || 0) + 1;
      }

      var parts = f.path.split('/');
      if (parts.length < 2) {
        var bparts = f.path.split('\\');
        if (bparts.length > 1) parts = bparts;
      }
      var folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '/';

      state.files.push({
        path: f.path,
        name: f.name,
        ext: f.ext,
        size: f.size,
        modified: f.modified,
        type: type,
        folder: folder,
        id: fileId(f.path)
      });

      var tp = parts.length > 1 ? parts[0] : '(root)';
      if (!tree[tp]) tree[tp] = {};
      for (var j = 1; j < parts.length - 1; j++) {
        if (!tree[tp][parts[j]]) tree[tp][parts[j]] = {};
        tree[tp] = tree[tp];
      }
    }

    state.folderTree = buildFolderTree(rawFiles);

    var gameCount = 0;
    for (var g = 0; g < state.files.length; g++) {
      if (state.files[g].ext.replace('.', '').toLowerCase() === 'exe') {
        var gl = state.files[g].path.toLowerCase();
        if (gl.indexOf('game/') === 0 || gl.indexOf('game\\') === 0) {
          gameCount++;
        }
      }
    }
    state.typeCounts.game = gameCount;
  }

  function buildFolderTree(rawFiles) {
    var tree = { _name: '全部文件夹', _children: {}, _count: 0 };
    for (var i = 0; i < rawFiles.length; i++) {
      var path = rawFiles[i].path;
      var lp = path.toLowerCase();
      if (lp.indexOf('select image/') === 0 || lp.indexOf('select image\\') === 0) continue;
      var parts = path.split('/');
      if (parts.length <= 1) {
        parts = path.split('\\');
      }
      if (parts.length <= 1) continue;
      var node = tree;
      tree._count++;
      for (var j = 0; j < parts.length - 1; j++) {
        var p = parts[j];
        if (!node._children[p]) {
          node._children[p] = { _name: p, _children: {}, _count: 0, _path: '' };
        }
        node._children[p]._count++;
        var parts2 = parts.slice(0, j + 1);
        node._children[p]._path = parts2.join('/');
        node = node._children[p];
      }
    }
    return tree;
  }

  function getFilteredFiles() {
    var files = state.files.filter(function (f) {
      var lp = f.path.toLowerCase();
      return lp.indexOf('select image/') === -1 && lp.indexOf('select image\\') === -1;
    });

    if (state.searchQuery) {
      var q = state.searchQuery.toLowerCase();
      files = files.filter(function (f) {
        return f.name.toLowerCase().indexOf(q) !== -1 ||
               f.path.toLowerCase().indexOf(q) !== -1;
      });
    }

    // 高级筛选
    if (state._filtered) {
      var filteredIds = {};
      state._filtered.forEach(function (f) { filteredIds[f.id] = true; });
      files = files.filter(function (f) { return filteredIds[f.id]; });
    }

    if (state.currentView !== 'home' && state.currentView !== 'stats' &&
        state.currentView !== 'favorites' && state.currentView !== 'recent' &&
        state.currentView !== 'all') {
      if (state.currentView === 'game') {
        files = files.filter(function (f) {
          if (f.ext.replace('.', '').toLowerCase() !== 'exe') return false;
          var lower = f.path.toLowerCase();
          return lower.indexOf('game/') === 0 || lower.indexOf('game\\') === 0;
        });
      } else if (TYPE_MAP[state.currentView] || state.currentView === 'app' || state.currentView === 'other' || state.currentView === 'book') {
        files = files.filter(function (f) { return f.type === state.currentView; });
      }
    }

    if (state.currentView === 'favorites') {
      files = files.filter(function (f) { return state.favorites[f.id]; });
    }

    if (state.currentView === 'recent') {
      var recentIds = state.recent.map(function (r) { return r.id; });
      files = files.filter(function (f) { return recentIds.indexOf(f.id) !== -1; });
      files.sort(function (a, b) {
        return recentIds.indexOf(a.id) - recentIds.indexOf(b.id);
      });
      return files;
    }

    if (state.currentFolder) {
      var folderPrefix = state.currentFolder;
      files = files.filter(function (f) {
        return f.folder === folderPrefix || f.folder.indexOf(folderPrefix + '/') === 0 || f.folder.indexOf(folderPrefix + '\\') === 0;
      });
    }

    files = sortFiles(files);
    return files;
  }

  function sortFiles(files) {
    var key = state.sortBy;
    var order = state.sortOrder === 'asc' ? 1 : -1;
    files.sort(function (a, b) {
      var va, vb;
      switch (key) {
        case 'size': va = a.size || 0; vb = b.size || 0; return (va - vb) * order;
        case 'modified': va = a.modified || ''; vb = b.modified || ''; return va.localeCompare(vb) * order;
        case 'ext': va = a.ext || ''; vb = b.ext || ''; return va.localeCompare(vb) * order;
        default: va = a.name || ''; vb = b.name || ''; return va.localeCompare(vb, 'zh') * order;
      }
    });
    return files;
  }

  function renderSidebarMeta() {
    var meta = dom.sidebarMeta;
    var gen = window.__FILELIST__ ? window.__FILELIST__.generated : '';
    var total = state.files.length;
    meta.innerHTML = '共 ' + total + ' 个文件' + (gen ? ' · 更新于 ' + escHtml(gen) : '');
  }

  function renderBadges() {
    var allEl = $('badge-all');
    if (allEl) {
      var visibleCount = state.files.filter(function (f) {
        var lp = f.path.toLowerCase();
        return lp.indexOf('select image/') === -1 && lp.indexOf('select image\\') === -1;
      }).length;
      allEl.textContent = visibleCount || '';
    }
    for (var type in state.typeCounts) {
      var el = $('badge-' + type);
      if (el) el.textContent = state.typeCounts[type] || '';
    }
    var favCount = 0;
    for (var k in state.favorites) { if (state.favorites[k]) favCount++; }
    var favEl = $('badge-fav');
    if (favEl) favEl.textContent = favCount || '';
  }

  function renderFolderTree() {
    var container = dom.folderTree;
    container.innerHTML = '';
    if (!state.folderTree) return;

    var children = state.folderTree._children;
    var keys = Object.keys(children).sort();
    for (var i = 0; i < keys.length; i++) {
      var child = children[keys[i]];
      var folderEl = document.createElement('div');
      folderEl.className = 'ft-item';

      var hasChildren = Object.keys(child._children).length > 0;

      var row = document.createElement('div');
      row.className = 'ft-folder';
      row.innerHTML = '<span class="ft-arrow' + (hasChildren ? '' : '') + '">' + (hasChildren ? '▶' : '') + '</span>' +
                      '<span>📂</span><span>' + escHtml(child._name) + '</span>';
      row.setAttribute('data-path', child._path);
      row.setAttribute('data-count', child._count);

      row.addEventListener('click', (function (p, has) {
        return function (e) {
          e.preventDefault();
          navigateToFolder(p);
          if (has) {
            var arrow = this.querySelector('.ft-arrow');
            var childrenEl = this.nextElementSibling;
            if (childrenEl && childrenEl.classList.contains('ft-children')) {
              childrenEl.classList.toggle('open');
              arrow.classList.toggle('open');
            }
          }
        };
      })(child._path, hasChildren));

      folderEl.appendChild(row);

      if (hasChildren) {
        var childContainer = document.createElement('div');
        childContainer.className = 'ft-children';
        var subKeys = Object.keys(child._children).sort();
        for (var j = 0; j < subKeys.length; j++) {
          var sub = child._children[subKeys[j]];
          var subRow = document.createElement('div');
          subRow.className = 'ft-folder';
          subRow.style.paddingLeft = (12 + 12) + 'px';
          subRow.innerHTML = '<span class="ft-arrow">' + (Object.keys(sub._children).length > 0 ? '▶' : '') + '</span>' +
                             '<span>📂</span><span>' + escHtml(sub._name) + '</span>';
          (function (sp) {
            subRow.addEventListener('click', function (e) {
              e.preventDefault();
              navigateToFolder(sp);
            });
          })(sub._path);
          childContainer.appendChild(subRow);
        }
        folderEl.appendChild(childContainer);
      }
      container.appendChild(folderEl);
    }
  }

  function navigateToFolder(path) {
    state.currentFolder = path;
    state.searchQuery = '';
    dom.searchInput.value = '';
    dom.searchClear.style.display = 'none';
    setActiveView('folder');
    renderContent();
  }

  function setActiveView(view) {
    state.currentView = view;
    $$('.nav-item').forEach(function (el) { el.classList.remove('active'); });
    var navItem = document.querySelector('.nav-item[data-view="' + view + '"]');
    if (navItem) navItem.classList.add('active');
  }

  function renderContent() {
    cleanupMosaic();
    var content = dom.content;
    content.innerHTML = '';

    if (state.currentView === 'home') {
      renderHome(content);
      return;
    }
    if (state.currentView === 'stats') {
      renderStats(content);
      return;
    }
    if (state.currentView === 'explanation') {
      renderExplanation(content);
      return;
    }

    var files = getFilteredFiles();

    if (state.currentView === 'folder' && state.currentFolder) {
      var parts = state.currentFolder.split('/');
      if (parts.length <= 1) parts = state.currentFolder.split('\\');
      var bc = document.createElement('div');
      bc.className = 'breadcrumb';
      var accPath = '';
      for (var i = 0; i < parts.length; i++) {
        if (i > 0) accPath += '/';
        var span = document.createElement('span');
        span.className = 'breadcrumb-item';
        span.textContent = parts[i];
        (function (p) {
          span.addEventListener('click', function () { navigateToFolder(p); });
        })(accPath || parts[0]);
        bc.appendChild(span);
        if (i < parts.length - 1) {
          var sep = document.createElement('span');
          sep.className = 'breadcrumb-sep';
          sep.textContent = '›';
          bc.appendChild(sep);
        }
      }
    }

    var header = document.createElement('div');
    header.className = 'section-title';
    var titleText = getViewTitle();
    header.innerHTML = escHtml(titleText) + ' <span class="count">' + files.length + '</span>';

    if (state.currentView === 'video') {
      var genPreviewBtn = document.createElement('button');
      genPreviewBtn.className = 'section-action-btn';
      genPreviewBtn.textContent = '🖼️ 生成预览图';
      genPreviewBtn.addEventListener('click', function () {
        openVideoPreviewModal();
      });
      header.appendChild(genPreviewBtn);
    }

    if (state.currentView === 'folder' && bc) {
      content.appendChild(bc);
    }
    content.appendChild(header);

    if (files.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'empty-folder-hint';
      var icon = state.currentView === 'folder' ? '📂' : '📭';
      var text = state.currentView === 'folder' ? '此文件夹为空' : '没有找到文件';
      var hint = state.currentView === 'folder' ? '该文件夹中没有可显示的文件' : '';
      empty.innerHTML = '<div class="empty-folder-icon">' + icon + '</div>' +
        '<div class="empty-folder-text">' + text + '</div>' +
        (hint ? '<div class="empty-folder-hint-sub">' + hint + '</div>' : '');
      content.appendChild(empty);
      return;
    }

    if (state.viewMode === 'grid') {
      content.appendChild(renderMosaic(files));
    } else {
      content.appendChild(renderList(files));
    }
  }

  function getViewTitle() {
    switch (state.currentView) {
      case 'video': return '视频';
      case 'image': return '图片';
      case 'gif': return '动图';
      case 'game': return '游戏';
      case 'app': return '应用';
      case 'audio': return '音频';
      case 'book': return '书籍';
      case 'other': return '其他';
      case 'favorites': return '收藏夹';
      case 'recent': return '最近浏览';
      case 'explanation': return '说明';
      case 'folder': return state.currentFolder || '文件夹';
      case 'all': return '全部文件';
      default: return '全部文件';
    }
  }

  function renderGrid(files) {
    var grid = document.createElement('div');
    grid.className = 'file-grid';

    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var card = document.createElement('div');
      card.className = 'file-card';
      card.setAttribute('data-id', f.id);

      if (state.batchMode && state.selectedFiles[f.id]) {
        card.classList.add('selected');
      }

      var thumb = document.createElement('div');
      thumb.className = 'fc-thumb';

      var gIconSpan = document.createElement('span');
      gIconSpan.className = 'fc-icon';
      gIconSpan.textContent = TYPE_ICONS[f.type] || '📁';
      thumb.appendChild(gIconSpan);

      var gThumbImg = document.createElement('img');
      gThumbImg.style.display = 'none';
      thumb.appendChild(gThumbImg);

      if (canPreview(f)) {
        gThumbImg.src = f.path;
        gThumbImg.loading = 'lazy';
        gThumbImg.style.display = '';
        gIconSpan.style.display = 'none';
        gThumbImg.onerror = function () {
          this.style.display = 'none';
          gIconSpan.style.display = '';
        };
      } else if (f.type === 'video') {
        var vCover = getVideoCover(f.id);
        if (vCover) {
          gThumbImg.src = vCover;
          gThumbImg.loading = 'lazy';
          gThumbImg.style.display = '';
          gIconSpan.style.display = 'none';
          gThumbImg.onerror = function () {
            this.style.display = 'none';
            gIconSpan.style.display = '';
          };
        }
      } else if (f.type === 'audio') {
        extractAudioCover(f, gThumbImg, function () {});
      } else if (f.type === 'book') {
        var nCover = getBookCover(f.id);
        if (nCover) {
          gThumbImg.src = nCover;
          gThumbImg.loading = 'lazy';
          gThumbImg.style.display = '';
          gIconSpan.style.display = 'none';
          gThumbImg.onerror = function () {
            this.style.display = 'none';
            gIconSpan.style.display = '';
          };
        }
      } else if (f.type === 'app') {
        var aCover = getAppCover(f.id);
        if (aCover) {
          gThumbImg.src = aCover;
          gThumbImg.loading = 'lazy';
          gThumbImg.style.display = '';
          gIconSpan.style.display = 'none';
          gThumbImg.onerror = function () {
            this.style.display = 'none';
            gIconSpan.style.display = '';
          };
        }
      } else if (f.type === 'game') {
        var gCover = getGameCover(f.id);
        if (gCover) {
          gThumbImg.src = gCover;
          gThumbImg.loading = 'lazy';
          gThumbImg.style.display = '';
          gIconSpan.style.display = 'none';
          gThumbImg.onerror = function () {
            this.style.display = 'none';
            gIconSpan.style.display = '';
          };
        }
      }

      var typeBadge = document.createElement('span');
      typeBadge.className = 'fc-type-badge';
      typeBadge.textContent = f.ext.replace('.', '').toUpperCase();
      thumb.appendChild(typeBadge);

      if (state.batchMode) {
        var check = document.createElement('div');
        check.className = 'fc-check' + (state.selectedFiles[f.id] ? ' checked' : '');
        check.textContent = state.selectedFiles[f.id] ? '✓' : '';
        check.addEventListener('click', (function (fid) {
          return function (ev) {
            ev.stopPropagation();
            toggleSelection(fid);
          };
        })(f.id));
        thumb.appendChild(check);
      } else {
        var favBtn = document.createElement('button');
        favBtn.className = 'fc-fav' + (state.favorites[f.id] ? ' active' : '');
        favBtn.textContent = state.favorites[f.id] ? '⭐' : '☆';
        favBtn.addEventListener('click', (function (fid) {
          return function (ev) {
            ev.stopPropagation();
            toggleFavorite(fid);
          };
        })(f.id));
        thumb.appendChild(favBtn);
      }

      var body = document.createElement('div');
      body.className = 'fc-body';
      body.innerHTML = '<div class="fc-name" title="' + escHtml(f.name) + '">' + escHtml(f.name) + '</div>' +
                       '<div class="fc-meta"><span>' + escHtml(TYPE_NAMES[f.type] || '其他') + '</span><span>' + formatSize(f.size) + '</span></div>';

      card.appendChild(thumb);
      card.appendChild(body);

      card.addEventListener('click', (function (file, idx, allFiles) {
        return function () {
          if (state.batchMode) {
            toggleSelection(file.id);
          } else {
            openFile(file, allFiles, idx);
          }
        };
      })(f, i, files));

      grid.appendChild(card);
    }

    return grid;
  }

  function renderList(files) {
    var list = document.createElement('div');
    list.className = 'file-list';

    var header = document.createElement('div');
    header.className = 'fl-header';
    if (state.batchMode) {
      header.innerHTML = '<span></span><span>名称</span><span>类型</span><span>大小</span><span>日期</span>';
    } else {
      header.innerHTML = '<span></span><span>名称</span><span>路径</span><span>大小</span><span>日期</span>';
    }
    list.appendChild(header);

    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var row = document.createElement('div');
      row.className = 'fl-row';
      row.setAttribute('data-id', f.id);

      if (state.batchMode && state.selectedFiles[f.id]) {
        row.classList.add('selected');
      }

      var iconHtml;
      if (canPreview(f)) {
        iconHtml = '<img class="list-item-thumb" src="' + encodeURI(f.path) + '" alt="" loading="lazy">';
      } else if (f.type === 'video') {
        var vc = getVideoCover(f.id);
        if (vc) {
          iconHtml = '<img class="list-item-thumb" src="' + vc + '" alt="" loading="lazy">';
        } else {
          iconHtml = '<span class="list-thumb-placeholder">' + (TYPE_ICONS[f.type] || '📁') + '</span>';
        }
      } else {
        iconHtml = '<span class="list-thumb-placeholder">' + (TYPE_ICONS[f.type] || '📁') + '</span>';
      }

      if (state.batchMode) {
        var checkEl = document.createElement('span');
        checkEl.className = 'fl-check' + (state.selectedFiles[f.id] ? ' checked' : '');
        checkEl.textContent = state.selectedFiles[f.id] ? '✓' : '';

        var nameEl = document.createElement('span');
        nameEl.className = 'fl-name';
        nameEl.innerHTML = '<span title="' + escHtml(f.name) + '">' + escHtml(f.name) + '</span>' +
                           (state.favorites[f.id] ? '<span class="fl-fav">⭐</span>' : '');

        var typeEl = document.createElement('span');
        typeEl.textContent = f.ext;
        typeEl.style.color = 'var(--text-muted)';

        var sizeEl = document.createElement('span');
        sizeEl.className = 'fl-size';
        sizeEl.textContent = formatSize(f.size);

        var dateEl = document.createElement('span');
        dateEl.className = 'fl-date';
        dateEl.textContent = f.modified ? f.modified.split(' ')[0] : '';

        row.innerHTML = iconHtml;
        row.appendChild(checkEl);
        row.appendChild(nameEl);
        row.appendChild(typeEl);
        row.appendChild(sizeEl);
        row.appendChild(dateEl);

        checkEl.addEventListener('click', (function (fid) {
          return function (ev) {
            ev.stopPropagation();
            toggleSelection(fid);
          };
        })(f.id));
      } else {
        var favStar = state.favorites[f.id] ? '<span class="fl-fav">⭐</span>' : '';
        row.innerHTML = iconHtml +
          '<span class="fl-name"><span title="' + escHtml(f.name) + '">' + escHtml(f.name) + '</span>' + favStar + '</span>' +
          '<span class="fl-path" title="' + escHtml(f.folder) + '">' + escHtml(f.folder) + '</span>' +
          '<span class="fl-size">' + formatSize(f.size) + '</span>' +
          '<span class="fl-date">' + (f.modified ? f.modified.split(' ')[0] : '') + '</span>';
      }

      row.addEventListener('click', (function (file, idx, allFiles) {
        return function () {
          if (state.batchMode) {
            toggleSelection(file.id);
          } else {
            openFile(file, allFiles, idx);
          }
        };
      })(f, i, files));

      list.appendChild(row);
    }

    return list;
  }

  var mosaicResizeHandler = null;
  var mosaicObserver = null;

  function cleanupMosaic() {
    if (mosaicResizeHandler) {
      window.removeEventListener('resize', mosaicResizeHandler);
      mosaicResizeHandler = null;
    }
    if (mosaicObserver) {
      mosaicObserver.disconnect();
      mosaicObserver = null;
    }
  }

  function isMosaicView(view) {
    return view === 'image' || view === 'gif' || view === 'video' || view === 'book';
  }

  function getMosaicColumns(width) {
    if (width >= 1200) return 5;
    if (width >= 992) return 4;
    if (width >= 768) return 3;
    if (width >= 480) return 2;
    return 1;
  }

  function renderMosaic(files) {
    cleanupMosaic();

    var container = document.createElement('div');
    container.className = 'mosaic-container';

    var gap = 12;
    var parentWidth = dom.content.clientWidth - 40;
    if (parentWidth < 100) parentWidth = dom.content.clientWidth || 300;
    var cols = getMosaicColumns(parentWidth);
    var colWidth = (parentWidth - (cols - 1) * gap) / cols;

    var items = [];

    for (var i = 0; i < files.length; i++) {
      var item = createMosaicItem(files[i], i, files, colWidth);
      container.appendChild(item.el);
      items.push(item);
    }

    var relayout = debounce(function () {
      performMosaicLayout(container, items, gap);
    }, 120);

    function onItemReady(idx, w, h) {
      items[idx].nw = w || 400;
      items[idx].nh = h || 300;
      items[idx].loaded = true;
      relayout();
    }

    var immediateItems = [];
    var lazyItems = [];

    for (var j = 0; j < items.length; j++) {
      if (items[j].file.type === 'video') {
        lazyItems.push(j);
      } else if (items[j].hasPreview && items[j].file.type !== 'book' && items[j].file.type !== 'app') {
        immediateItems.push(j);
      } else if (items[j].file.type === 'book' && items[j].coverPath) {
        immediateItems.push(j);
      } else if (items[j].file.type === 'app' && items[j].coverPath) {
        immediateItems.push(j);
      } else if (items[j].hasExeIcon) {
        immediateItems.push(j);
      } else if (items[j].file.type === 'audio') {
        lazyItems.push(j);
      } else {
        items[j].nw = 400;
        items[j].nh = 280;
        items[j].loaded = true;
      }
    }

    function loadImmediateItem(idx) {
      if (items[idx].hasPreview && items[idx].file.type !== 'book' && items[idx].file.type !== 'app') {
        var img = new Image();
        img.onload = img.onerror = function () {
          onItemReady(idx, img.naturalWidth, img.naturalHeight);
        };
        img.src = items[idx].file.path;
      } else if (items[idx].file.type === 'book' && items[idx].coverPath) {
        var img2 = new Image();
        img2.onload = img2.onerror = function () {
          onItemReady(idx, img2.naturalWidth, img2.naturalHeight);
        };
        img2.src = items[idx].coverPath;
      } else if (items[idx].file.type === 'app' && items[idx].coverPath) {
        var img3 = new Image();
        img3.onload = img3.onerror = function () {
          onItemReady(idx, img3.naturalWidth, img3.naturalHeight);
        };
        img3.src = items[idx].coverPath;
      } else if (items[idx].file.type === 'video' && items[idx].coverPath) {
        var imgV = new Image();
        imgV.onload = imgV.onerror = function () {
          onItemReady(idx, imgV.naturalWidth, imgV.naturalHeight);
        };
        imgV.src = items[idx].coverPath;
      } else if (items[idx].hasExeIcon) {
        var domImg = items[idx].el.querySelector('img');
        extractExeIcon(items[idx].file).then(function (url) {
          if (url && domImg) {
            domImg.src = url;
            domImg.style.display = '';
            var iconEl = domImg.previousElementSibling;
            if (iconEl && iconEl.classList.contains('fc-icon')) iconEl.style.display = 'none';
            var tempImg = new Image();
            tempImg.onload = tempImg.onerror = function () {
              onItemReady(idx, tempImg.naturalWidth || 256, tempImg.naturalHeight || 256);
            };
            tempImg.src = url;
          } else {
            onItemReady(idx, 256, 256);
          }
        });
      }
    }

    function loadLazyItem(idx, done) {
      var domImg = items[idx].el.querySelector('img');
      if (items[idx].file.type === 'video') {
        extractVideoThumbnail(items[idx].file, domImg, function (w, h) {
          onItemReady(idx, w || 1920, h || 1080);
          if (done) done();
        });
      } else if (items[idx].file.type === 'audio') {
        extractAudioCover(items[idx].file, domImg, function (w, h) {
          onItemReady(idx, w || 300, h || 300);
          if (done) done();
        });
      } else {
        if (done) done();
      }
    }

    for (var k = 0; k < immediateItems.length; k++) {
      loadImmediateItem(immediateItems[k]);
    }

    for (var m = 0; m < lazyItems.length; m++) {
      items[lazyItems[m]].el.setAttribute('data-idx', lazyItems[m]);
    }

    if (lazyItems.length > 0) {
      mosaicObserver = new IntersectionObserver(function (entries) {
        for (var n = 0; n < entries.length; n++) {
          if (entries[n].isIntersecting) {
            (function (entry) {
              var idx = parseInt(entry.getAttribute('data-idx'));
              if (idx >= 0 && !items[idx].loaded) {
                thumbPool.enqueue(function (done) {
                  loadLazyItem(idx, done);
                });
              }
              mosaicObserver.unobserve(entry);
            })(entries[n].target);
          }
        }
      }, { rootMargin: '300px' });

      for (var p = 0; p < lazyItems.length; p++) {
        mosaicObserver.observe(items[lazyItems[p]].el);
      }
    }

    setTimeout(function () {
      performMosaicLayout(container, items, gap);
    }, 0);

    var onResize = debounce(function () {
      var pw = dom.content.clientWidth - 40;
      var newCols = getMosaicColumns(pw);
      var newColWidth = (pw - (newCols - 1) * gap) / newCols;
      for (var r = 0; r < items.length; r++) {
        items[r].el.style.width = newColWidth + 'px';
      }
      performMosaicLayout(container, items, gap);
    }, 150);

    window.addEventListener('resize', onResize);
    mosaicResizeHandler = onResize;

    return container;
  }

  function createMosaicItem(file, index, allFiles, colWidth) {
    var el = document.createElement('div');
    el.className = 'mosaic-item';
    el.style.width = colWidth + 'px';

    var card = document.createElement('div');
    card.className = 'mosaic-card';
    if (state.batchMode && state.selectedFiles[file.id]) {
      card.classList.add('selected');
    }

    var preview = document.createElement('div');
    preview.className = 'mosaic-preview';

    var hasPreview = canPreview(file);
    var isExe = file.ext.replace('.', '').toLowerCase() === 'exe';
    var coverPath = (file.type === 'book') ? getBookCover(file.id) : ((file.type === 'app') ? getAppCover(file.id) : ((file.type === 'game') ? getGameCover(file.id) : ((file.type === 'video') ? getVideoCover(file.id) : '')));

    var iconSpan = document.createElement('span');
    iconSpan.className = 'fc-icon';
    iconSpan.textContent = TYPE_ICONS[file.type] || '📁';
    preview.appendChild(iconSpan);

    var thumbImg = document.createElement('img');
    thumbImg.style.display = 'none';
    preview.appendChild(thumbImg);

    if (hasPreview) {
      thumbImg.src = file.path;
      thumbImg.loading = 'lazy';
      thumbImg.alt = file.name;
      thumbImg.style.display = '';
      iconSpan.style.display = 'none';
      thumbImg.onerror = function () {
        this.style.display = 'none';
        iconSpan.style.display = '';
      };
    } else if (coverPath) {
      thumbImg.src = coverPath;
      thumbImg.loading = 'lazy';
      thumbImg.alt = file.name;
      thumbImg.style.display = '';
      iconSpan.style.display = 'none';
      thumbImg.onerror = function () {
        this.style.display = 'none';
        iconSpan.style.display = '';
      };
    }

    var badge = document.createElement('span');
    badge.className = 'fc-type-badge';
    badge.textContent = file.ext.replace('.', '').toUpperCase();
    preview.appendChild(badge);

    if (file.type === 'video') {
      var playOverlay = document.createElement('div');
      playOverlay.className = 'mosaic-play';
      var playIcon = document.createElement('div');
      playIcon.className = 'mosaic-play-icon';
      playIcon.textContent = '▶';
      playOverlay.appendChild(playIcon);
      preview.appendChild(playOverlay);
    }

    if (state.batchMode) {
      var check = document.createElement('div');
      check.className = 'fc-check' + (state.selectedFiles[file.id] ? ' checked' : '');
      check.textContent = state.selectedFiles[file.id] ? '✓' : '';
      check.addEventListener('click', (function (fid) {
        return function (ev) {
          ev.stopPropagation();
          toggleSelection(fid);
        };
      })(file.id));
      preview.appendChild(check);
    } else {
      var favBtn = document.createElement('button');
      favBtn.className = 'fc-fav' + (state.favorites[file.id] ? ' active' : '');
      favBtn.textContent = state.favorites[file.id] ? '⭐' : '☆';
      favBtn.addEventListener('click', (function (fid) {
        return function (ev) {
          ev.stopPropagation();
          toggleFavorite(fid);
        };
      })(file.id));
      preview.appendChild(favBtn);

      if (file.type === 'book') {
        var coverBtn = document.createElement('button');
        coverBtn.className = 'fc-fav';
        coverBtn.style.left = '38px';
        coverBtn.textContent = '🎨';
        coverBtn.title = '设置封面';
        coverBtn.addEventListener('click', (function (fid) {
          return function (ev) {
            ev.stopPropagation();
            showCoverPicker(fid);
          };
        })(file.id));
        preview.appendChild(coverBtn);
      }
      if (file.type === 'app') {
        var appCoverBtn = document.createElement('button');
        appCoverBtn.className = 'fc-fav';
        appCoverBtn.style.left = '38px';
        appCoverBtn.textContent = '🎨';
        appCoverBtn.title = '设置预览图';
        appCoverBtn.addEventListener('click', (function (fid) {
          return function (ev) {
            ev.stopPropagation();
            showAppCoverPicker(fid);
          };
        })(file.id));
        preview.appendChild(appCoverBtn);
      }
      if (file.type === 'game') {
        var gameCoverBtn = document.createElement('button');
        gameCoverBtn.className = 'fc-fav';
        gameCoverBtn.style.left = '38px';
        gameCoverBtn.textContent = '🎨';
        gameCoverBtn.title = '设置预览图';
        gameCoverBtn.addEventListener('click', (function (fid) {
          return function (ev) {
            ev.stopPropagation();
            showGameCoverPicker(fid);
          };
        })(file.id));
        preview.appendChild(gameCoverBtn);
      }
      if (state.currentView === 'recent') {
        var recentDelBtn = document.createElement('button');
        recentDelBtn.className = 'fc-fav fc-recent-del';
        recentDelBtn.textContent = '✕';
        recentDelBtn.title = '移除浏览记录';
        recentDelBtn.addEventListener('click', (function (fid) {
          return function (ev) {
            ev.stopPropagation();
            removeRecent(fid);
          };
        })(file.id));
        preview.appendChild(recentDelBtn);
      }
    }

    var info = document.createElement('div');
    info.className = 'mosaic-info';
    info.innerHTML = '<div class="fc-name" title="' + escHtml(file.name) + '">' + escHtml(file.name) + '</div>' +
                     '<div class="fc-meta"><span>' + escHtml(TYPE_NAMES[file.type] || '其他') + '</span><span>' + formatSize(file.size) + '</span></div>';

    card.appendChild(preview);
    card.appendChild(info);

    card.addEventListener('click', (function (f, idx, af) {
      return function () {
        if (state.batchMode) {
          toggleSelection(f.id);
        } else {
          openFile(f, af, idx);
        }
      };
    })(file, index, allFiles));

    el.appendChild(card);

    var isPreviewable = hasPreview || !!coverPath;
    var needsExeIcon = isExe && !coverPath;
    return {
      el: el,
      file: file,
      hasPreview: isPreviewable,
      hasExeIcon: needsExeIcon,
      coverPath: coverPath,
      nw: isPreviewable ? 0 : 400,
      nh: isPreviewable ? 0 : 280,
      loaded: !isPreviewable && !needsExeIcon && file.type !== 'video' && file.type !== 'audio'
    };
  }

  function performMosaicLayout(container, items, gap) {
    var pw = dom.content.clientWidth - 40;
    if (pw <= 0) return;
    var cols = getMosaicColumns(pw);
    var colWidth = (pw - (cols - 1) * gap) / cols;
    var colHeights = [];
    for (var c = 0; c < cols; c++) colHeights.push(0);

    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var imgH;
      if (item.nw > 0 && item.nh > 0) {
        imgH = (colWidth / item.nw) * item.nh;
      } else {
        imgH = colWidth * 0.75;
      }
      imgH = Math.max(imgH, 80);

      var infoH = 44;
      var totalH = imgH + infoH;

      var shortest = 0;
      for (var s = 1; s < cols; s++) {
        if (colHeights[s] < colHeights[shortest]) shortest = s;
      }

      var x = shortest * (colWidth + gap);
      var y = colHeights[shortest];

      item.el.style.left = x + 'px';
      item.el.style.top = y + 'px';
      item.el.style.width = colWidth + 'px';

      var previewEl = item.el.querySelector('.mosaic-preview');
      if (previewEl) {
        previewEl.style.height = imgH + 'px';
      }

      colHeights[shortest] += totalH + gap;
    }

    var maxH2 = 0;
    for (var m = 0; m < colHeights.length; m++) {
      if (colHeights[m] > maxH2) maxH2 = colHeights[m];
    }
    container.style.height = maxH2 + 'px';
  }

  function debounce(fn, wait) {
    var timer = null;
    return function () {
      if (timer) clearTimeout(timer);
      timer = setTimeout(fn, wait);
    };
  }

  function applyThumbToEl(imgEl, dataUrl) {
    if (!imgEl || !dataUrl) return;
    imgEl.src = dataUrl;
    imgEl.style.display = '';
    var iconEl = imgEl.previousElementSibling;
    if (iconEl && iconEl.classList.contains('fc-icon')) iconEl.style.display = 'none';
  }

  function extractVideoThumbnail(file, imgEl, callback, customTime, forceFresh) {
    var cacheKey = 'vt_' + file.path;

    if (!forceFresh) {
      getThumbCache(cacheKey, function (cached) {
        if (cached) {
          applyThumbToEl(imgEl, cached);
          getVideoDim(cacheKey, function (dim) {
            if (dim && dim.w > 0 && dim.h > 0) {
              callback(dim.w, dim.h);
            } else {
              var img = new Image();
              img.onload = function () { callback(img.naturalWidth, img.naturalHeight); };
              img.onerror = function () { callback(0, 0); };
              img.src = cached;
            }
          });
          return;
        }
        doExtractVideo(file, imgEl, cacheKey, callback, customTime);
      });
    } else {
      doExtractVideo(file, imgEl, cacheKey, callback, customTime);
    }
  }

  function doExtractVideo(file, imgEl, cacheKey, callback, customTime) {
    var video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    var done = false;
    function finish(w, h, dataUrl) {
      if (done) return;
      done = true;
      try { video.removeAttribute('src'); video.load(); } catch (e) {}
      if (dataUrl) {
        applyThumbToEl(imgEl, dataUrl);
        setThumbCache(cacheKey, dataUrl);
        if (w > 0 && h > 0) setVideoDim(cacheKey, w, h);
      }
      callback(w, h, dataUrl);
    }

    var timeout = setTimeout(function () {
      finish(0, 0, null);
    }, 10000);

    var seekDone = false;
    function trySeek() {
      if (seekDone) return;
      if (video.readyState >= 2) {
        seekDone = true;
        var seekTime;
        if (typeof customTime === 'number' && customTime >= 0) {
          seekTime = Math.min(customTime, video.duration > 0 ? video.duration - 0.1 : customTime);
        } else {
          seekTime = Math.min(0.5, (video.duration > 0 ? video.duration : 1) * 0.1);
        }
        try {
          video.currentTime = seekTime;
        } catch (e) {
          try {
            video.currentTime = 0;
          } catch (e2) {
            finish(0, 0, null);
          }
        }
      }
    }

    video.addEventListener('loadeddata', trySeek);
    video.addEventListener('canplay', trySeek);

    video.addEventListener('seeked', function () {
      clearTimeout(timeout);
      try {
        var w = video.videoWidth;
        var h = video.videoHeight;
        if (!w || !h) { finish(0, 0, null); return; }
        var maxW = 480, maxH = 270;
        var scale = Math.min(maxW / w, maxH / h, 1);
        var cw = Math.round(w * scale);
        var ch = Math.round(h * scale);
        var canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        canvas.getContext('2d').drawImage(video, 0, 0, cw, ch);
        var dataUrl = canvas.toDataURL('image/jpeg', 0.6);
        finish(w, h, dataUrl);
      } catch (e) {
        finish(0, 0, null);
      }
    });

    video.addEventListener('error', function () {
      clearTimeout(timeout);
      finish(0, 0, null);
    });

    try {
      video.src = encodeURI(file.path);
    } catch (e) {
      clearTimeout(timeout);
      finish(0, 0, null);
    }
  }

  /* ===== Video Preview Generation Modal ===== */
  function openVideoPreviewModal(preselectedFileId) {
    var videoFiles = state.files.filter(function (f) { return f.type === 'video'; });
    if (videoFiles.length === 0) {
      toast('没有可操作的视频文件', 'warning');
      return;
    }

    var overlay = $('vp-overlay');
    var dialog = $('vp-dialog');
    var list = $('vp-list');
    var timeInput = $('vp-time-input');
    var selectedCountEl = $('vp-selected-count');
    var progressSection = $('vp-progress-section');
    var progressFill = $('vp-progress-fill');
    var progressText = $('vp-progress-text');
    var progressStatus = $('vp-progress-status');
    var confirmBtn = $('vp-confirm');
    var selectAllCb = $('vp-select-all-cb');

    list.innerHTML = '';
    timeInput.value = '1';
    progressSection.style.display = 'none';
    confirmBtn.disabled = false;
    confirmBtn.textContent = '✓ 确定生成';
    if (selectAllCb) selectAllCb.checked = false;

    var selectedMap = {};

    for (var i = 0; i < videoFiles.length; i++) {
      var f = videoFiles[i];
      var item = document.createElement('div');
      item.className = 'vp-video-item';

      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = preselectedFileId ? (f.id === preselectedFileId) : false;
      if (cb.checked) selectedMap[f.id] = true;

      (function (fid, checkbox) {
        checkbox.addEventListener('change', function () {
          if (checkbox.checked) { selectedMap[fid] = true; }
          else { delete selectedMap[fid]; }
          updateVpSelectedCount();
        });
      })(f.id, cb);
      item.appendChild(cb);

      var thumbEl = document.createElement('span');
      thumbEl.className = 'vp-video-thumb';
      var cover = getVideoCover(f.id);
      if (cover) {
        var coverImg = document.createElement('img');
        coverImg.src = cover;
        coverImg.onerror = function () { this.style.display = 'none'; };
        thumbEl.appendChild(coverImg);
      } else {
        thumbEl.textContent = '🎬';
      }
      item.appendChild(thumbEl);

      var nameSpan = document.createElement('span');
      nameSpan.className = 'vp-video-name';
      nameSpan.textContent = f.name;
      nameSpan.title = f.name;
      item.appendChild(nameSpan);

      var statusSpan = document.createElement('span');
      statusSpan.className = 'vp-video-status';
      statusSpan.textContent = '';
      statusSpan.id = 'vp-status-' + f.id;
      item.appendChild(statusSpan);

      item.addEventListener('click', function (e) {
        if (e.target === cb || e.target.tagName === 'INPUT') return;
        cb.checked = !cb.checked;
        if (cb.checked) { selectedMap[f.id] = true; }
        else { delete selectedMap[f.id]; }
        updateVpSelectedCount();
      });

      list.appendChild(item);
    }

    function updateVpSelectedCount() {
      var count = Object.keys(selectedMap).length;
      selectedCountEl.textContent = '已选 ' + count + ' 个';
    }
    updateVpSelectedCount();

    if (selectAllCb) {
      selectAllCb.addEventListener('change', function () {
        var checked = selectAllCb.checked;
        var cbs = list.querySelectorAll('input[type="checkbox"]');
        for (var k = 0; k < cbs.length; k++) {
          cbs[k].checked = checked;
          var vid = videoFiles[k].id;
          if (checked) { selectedMap[vid] = true; }
          else { delete selectedMap[vid]; }
        }
        updateVpSelectedCount();
      });
    }

    function closeVpModal() {
      overlay.style.display = 'none';
      dialog.style.display = 'none';
    }

    $('vp-close').onclick = closeVpModal;
    $('vp-cancel').onclick = closeVpModal;
    overlay.onclick = closeVpModal;

    confirmBtn.onclick = function () {
      var selectedIds = Object.keys(selectedMap);
      if (selectedIds.length === 0) {
        toast('请至少选择一个视频', 'warning');
        return;
      }

      var timeVal = parseFloat(timeInput.value);
      if (isNaN(timeVal) || timeVal < 0) {
        toast('请输入有效的时间点（≥ 0 秒）', 'error');
        timeInput.focus();
        return;
      }

      var selectedFiles = [];
      for (var s = 0; s < videoFiles.length; s++) {
        if (selectedMap[videoFiles[s].id]) {
          selectedFiles.push(videoFiles[s]);
        }
      }

      progressSection.style.display = '';
      confirmBtn.disabled = true;
      confirmBtn.textContent = '⏳ 生成中...';
      if (selectAllCb) selectAllCb.disabled = true;
      var total = selectedFiles.length;
      var completed = 0;
      var errors = 0;

      progressFill.style.width = '0%';
      progressText.textContent = '0 / ' + total;
      progressStatus.textContent = '正在提取第 1 个视频的帧...';

      function processNext() {
        if (completed >= total) {
          progressFill.style.width = '100%';
          progressText.textContent = total + ' / ' + total;
          progressStatus.textContent = errors > 0 ?
            '完成，' + errors + ' 个失败' : '全部完成！';
          confirmBtn.disabled = false;
          confirmBtn.textContent = '✓ 确定生成';
          if (selectAllCb) selectAllCb.disabled = false;
          if (errors === 0) {
            toast('预览图全部生成成功！', 'success');
          } else {
            toast(errors + ' 个视频预览图生成失败', 'error');
          }
          renderContent();
          return;
        }

        var file = selectedFiles[completed];
        var statusEl = $('vp-status-' + file.id);
        if (statusEl) {
          statusEl.textContent = '⏳';
          statusEl.style.color = 'var(--accent)';
        }
        progressStatus.textContent = '正在提取 ' + (completed + 1) + '/' + total + '：' + file.name;

        var cacheKey = 'vt_' + file.path;
        doExtractVideo(file, null, cacheKey, function (w, h, dataUrl) {
          if (dataUrl) {
            setVideoCover(file.id, dataUrl);
            if (statusEl) {
              statusEl.textContent = '✓ 完成';
              statusEl.style.color = '#3fb950';
            }
          } else {
            errors++;
            if (statusEl) {
              statusEl.textContent = '✗ 失败';
              statusEl.style.color = '#f85149';
            }
          }
          completed++;
          progressFill.style.width = Math.round((completed / total) * 100) + '%';
          progressText.textContent = completed + ' / ' + total;
          processNext();
        }, timeVal);
      }

      processNext();
    };

    overlay.style.display = '';
    dialog.style.display = '';
  }

  function parseID3FromBuffer(data) {
    if (data.length < 10) return null;
    if (data[0] !== 0x49 || data[1] !== 0x44 || data[2] !== 0x33) return null;

    var version = data[3];
    var headerSize = ((data[6] & 0x7F) << 21) | ((data[7] & 0x7F) << 14) | ((data[8] & 0x7F) << 7) | (data[9] & 0x7F);
    var offset = 10;
    var end = Math.min(10 + headerSize, data.length);

    while (offset + 10 <= end) {
      if (data[offset] === 0) break;
      var frameId = String.fromCharCode(data[offset], data[offset + 1], data[offset + 2], data[offset + 3]);
      var frameSize;
      if (version === 4) {
        frameSize = ((data[offset + 4] & 0x7F) << 21) | ((data[offset + 5] & 0x7F) << 14) | ((data[offset + 6] & 0x7F) << 7) | (data[offset + 7] & 0x7F);
      } else {
        frameSize = (data[offset + 4] << 24) | (data[offset + 5] << 16) | (data[offset + 6] << 8) | data[offset + 7];
      }
      if (frameSize <= 0 || offset + 10 + frameSize > end) break;

      if (frameId === 'APIC') {
        var p = offset + 10;
        var pEnd = p + frameSize;
        var encoding = data[p++];
        var mimeStart = p;
        while (p < pEnd && data[p] !== 0) p++;
        var mime = '';
        for (var mi = mimeStart; mi < p; mi++) mime += String.fromCharCode(data[mi]);
        p++;
        p++;
        if (encoding === 0 || encoding === 3) {
          while (p < pEnd && data[p] !== 0) p++;
          p++;
        } else {
          while (p < pEnd - 1 && !(data[p] === 0 && data[p + 1] === 0)) p += 2;
          p += 2;
        }
        if (p >= pEnd) return null;
        var blob = new Blob([data.slice(p, pEnd)], { type: mime || 'image/jpeg' });
        return { dataUrl: URL.createObjectURL(blob) };
      }

      offset += 10 + frameSize;
    }
    return null;
  }

  function extractAudioCover(file, imgEl, callback) {
    var ext = file.ext.replace('.', '').toLowerCase();
    if (ext !== 'mp3') {
      callback(0, 0);
      return;
    }

    fetch(encodeURI(file.path))
      .then(function (res) { return res.arrayBuffer(); })
      .then(function (buffer) {
        var result = parseID3FromBuffer(new Uint8Array(buffer));
        if (!result) {
          callback(0, 0);
          return;
        }
        if (imgEl) {
          imgEl.src = result.dataUrl;
          imgEl.style.display = '';
          var iconEl = imgEl.previousElementSibling;
          if (iconEl && iconEl.classList.contains('fc-icon')) iconEl.style.display = 'none';
        }
        var img = new Image();
        img.onload = function () {
          callback(img.naturalWidth, img.naturalHeight);
        };
        img.onerror = function () {
          callback(300, 300);
        };
        img.src = result.dataUrl;
      })
      .catch(function () {
        callback(0, 0);
      });
  }

  function renderHome(container) {
    var totalSize = 0;
    var totalFiles = 0;
    for (var i = 0; i < state.files.length; i++) {
      var lp = state.files[i].path.toLowerCase();
      if (lp.indexOf('select image/') === -1 && lp.indexOf('select image\\') === -1) {
        totalFiles++;
        totalSize += state.files[i].size || 0;
      }
    }

    var hero = document.createElement('div');
    hero.className = 'home-hero';
    hero.innerHTML = '<h2>📦 欢迎使用资源盒</h2><p>管理和浏览你 TF 卡上的所有资源文件</p>';
    container.appendChild(hero);

    var cards = document.createElement('div');
    cards.className = 'stat-cards';
    var cardData = [
      { icon: '📁', value: totalFiles, label: '总文件数' },
      { icon: '💾', value: formatSize(totalSize), label: '总大小' },
      { icon: '🎬', value: state.typeCounts.video || 0, label: '视频' },
      { icon: '🖼️', value: state.typeCounts.image || 0, label: '图片' },
      { icon: '✨', value: state.typeCounts.gif || 0, label: '动图' },
      { icon: '🎮', value: state.typeCounts.game || 0, label: '游戏' },
      { icon: '📚', value: state.typeCounts.book || 0, label: '书籍' }
    ];
    for (var j = 0; j < cardData.length; j++) {
      var cd = cardData[j];
      var sc = document.createElement('div');
      sc.className = 'stat-card';
      sc.innerHTML = '<div class="sc-icon">' + cd.icon + '</div><div class="sc-value">' + cd.value + '</div><div class="sc-label">' + cd.label + '</div>';
      cards.appendChild(sc);
    }
    container.appendChild(cards);

    var qaTitle = document.createElement('div');
    qaTitle.className = 'section-title';
    qaTitle.textContent = '快捷访问';
    container.appendChild(qaTitle);

    var qaGrid = document.createElement('div');
    qaGrid.className = 'quick-access';
    var qaData = [
      { view: 'video', icon: '🎬', label: '视频', count: state.typeCounts.video },
      { view: 'image', icon: '🖼️', label: '图片', count: state.typeCounts.image },
      { view: 'gif', icon: '✨', label: '动图', count: state.typeCounts.gif },
      { view: 'game', icon: '🎮', label: '游戏', count: state.typeCounts.game },
      { view: 'app', icon: '📱', label: '应用', count: state.typeCounts.app },
      { view: 'book', icon: '📚', label: '书籍', count: state.typeCounts.book },
      { view: 'audio', icon: '🎵', label: '音频', count: state.typeCounts.audio },
      { view: 'other', icon: '📁', label: '其他', count: state.typeCounts.other }
    ];
    for (var k = 0; k < qaData.length; k++) {
      var qd = qaData[k];
      var qa = document.createElement('div');
      qa.className = 'qa-btn';
      qa.innerHTML = '<span class="qa-icon">' + qd.icon + '</span><div class="qa-info"><div class="qa-label">' + qd.label + '</div><div class="qa-count">' + (qd.count || 0) + ' 个文件</div></div>';
      (function (view) {
        qa.addEventListener('click', function () {
          state.currentFolder = '';
          state.searchQuery = '';
          setActiveView(view);
          renderContent();
          closeSidebar();
        });
      })(qd.view);
      qaGrid.appendChild(qa);
    }
    container.appendChild(qaGrid);

    if (state.recent.length > 0) {
      var recTitle = document.createElement('div');
      recTitle.className = 'section-title';
      recTitle.textContent = '最近浏览';
      container.appendChild(recTitle);

      var recentFiles = [];
      for (var r = 0; r < Math.min(8, state.recent.length); r++) {
        var rf = findFileById(state.recent[r].id);
        if (rf) recentFiles.push(rf);
      }
      if (recentFiles.length > 0) {
        container.appendChild(renderMosaic(recentFiles));
      }
    }
  }

  function renderStats(container) {
    var totalSize = 0;
    var totalFiles = 0;
    for (var i = 0; i < state.files.length; i++) {
      var lp = state.files[i].path.toLowerCase();
      if (lp.indexOf('select image/') === -1 && lp.indexOf('select image\\') === -1) {
        totalFiles++;
        totalSize += state.files[i].size || 0;
      }
    }

    var grid = document.createElement('div');
    grid.className = 'stats-grid';

    var typeCard = document.createElement('div');
    typeCard.className = 'stats-card';
    typeCard.innerHTML = '<h3>📊 文件类型分布</h3>';
    var barChart = document.createElement('div');
    barChart.className = 'bar-chart';
    var maxCount = 0;
    for (var t in state.typeCounts) {
      if (state.typeCounts[t] > maxCount) maxCount = state.typeCounts[t];
    }
    var typeOrder = ['video','image','gif','game','app','book','audio','document','archive','other'];
    for (var j = 0; j < typeOrder.length; j++) {
      var tp = typeOrder[j];
      var count = state.typeCounts[tp] || 0;
      if (count === 0) continue;
      var pct = maxCount > 0 ? (count / maxCount * 100) : 0;
      var row = document.createElement('div');
      row.className = 'bar-row';
      row.innerHTML = '<span class="bar-label">' + (TYPE_NAMES[tp] || tp) + '</span>' +
                      '<div class="bar-track"><div class="bar-fill type-color-' + tp + '" style="width:' + pct + '%"><span>' + count + '</span></div></div>';
      barChart.appendChild(row);
    }
    typeCard.appendChild(barChart);
    grid.appendChild(typeCard);

    var topFolders = {};
    for (var k = 0; k < state.files.length; k++) {
      var folder = state.files[k].folder;
      topFolders[folder] = (topFolders[folder] || 0) + 1;
    }
    var folderArr = Object.keys(topFolders).map(function (f) { return { name: f, count: topFolders[f] }; });
    folderArr.sort(function (a, b) { return b.count - a.count; });
    var topFolderCard = document.createElement('div');
    topFolderCard.className = 'stats-card';
    topFolderCard.innerHTML = '<h3>📂 热门文件夹 (Top 10)</h3>';
    var topList = document.createElement('div');
    topList.className = 'top-list';
    for (var fi = 0; fi < Math.min(10, folderArr.length); fi++) {
      var fItem = folderArr[fi];
      var rankClass = fi < 3 ? ' top-rank r' + (fi + 1) : '';
      var tr = document.createElement('div');
      tr.className = 'top-item';
      tr.innerHTML = '<span class="top-rank' + rankClass + '">' + (fi + 1) + '</span>' +
                     '<div class="top-info"><div class="top-name">' + escHtml(fItem.name) + '</div></div>' +
                     '<span class="top-count">' + fItem.count + ' 个文件</span>';
      (function (fn) {
        tr.addEventListener('click', function () { navigateToFolder(fn); });
      })(fItem.name);
      topList.appendChild(tr);
    }
    topFolderCard.appendChild(topList);
    grid.appendChild(topFolderCard);

    var sizeCard = document.createElement('div');
    sizeCard.className = 'stats-card';
    sizeCard.innerHTML = '<h3>💾 空间占用</h3>';
    var sizeBarChart = document.createElement('div');
    sizeBarChart.className = 'bar-chart';
    var typeSizes = {};
    for (var si = 0; si < state.files.length; si++) {
      var sf = state.files[si];
      typeSizes[sf.type] = (typeSizes[sf.type] || 0) + (sf.size || 0);
    }
    var maxSize = 0;
    for (var st in typeSizes) { if (typeSizes[st] > maxSize) maxSize = typeSizes[st]; }
    for (var si2 = 0; si2 < typeOrder.length; si2++) {
      var stp = typeOrder[si2];
      var sz = typeSizes[stp] || 0;
      if (sz === 0) continue;
      var spct = maxSize > 0 ? (sz / maxSize * 100) : 0;
      var srow = document.createElement('div');
      srow.className = 'bar-row';
      srow.innerHTML = '<span class="bar-label">' + (TYPE_NAMES[stp] || stp) + '</span>' +
                       '<div class="bar-track"><div class="bar-fill type-color-' + stp + '" style="width:' + spct + '%"><span>' + formatSize(sz) + '</span></div></div>';
      sizeBarChart.appendChild(srow);
    }
    sizeCard.appendChild(sizeBarChart);
    grid.appendChild(sizeCard);

    var sizeDetail = document.createElement('div');
    sizeDetail.className = 'stats-card';
    sizeDetail.innerHTML = '<h3>📋 概览</h3>';
    var overviewHtml = '<div style="display:flex;flex-direction:column;gap:8px;">';
    overviewHtml += '<div class="di-row"><span class="di-label">总文件数</span><span class="di-value">' + totalFiles + '</span></div>';
    overviewHtml += '<div class="di-row"><span class="di-label">总大小</span><span class="di-value">' + formatSize(totalSize) + '</span></div>';
    overviewHtml += '<div class="di-row"><span class="di-label">文件夹数</span><span class="di-value">' + Object.keys(topFolders).length + '</span></div>';
    overviewHtml += '<div class="di-row"><span class="di-label">最大文件</span><span class="di-value">' + escHtml(getLargestFile()) + '</span></div>';
    overviewHtml += '</div>';
    sizeDetail.innerHTML += overviewHtml;
    grid.appendChild(sizeDetail);

    container.appendChild(grid);
  }

  function getLargestFile() {
    var max = null;
    for (var i = 0; i < state.files.length; i++) {
      if (!max || (state.files[i].size || 0) > (max.size || 0)) {
        max = state.files[i];
      }
    }
    return max ? max.name + ' (' + formatSize(max.size) + ')' : '-';
  }

  function findFileById(id) {
    for (var i = 0; i < state.files.length; i++) {
      if (state.files[i].id === id) return state.files[i];
    }
    return null;
  }

  function findRecentIndex(id) {
    for (var i = 0; i < state.recent.length; i++) {
      if (state.recent[i].id === id) return i;
    }
    return -1;
  }

  function removeRecent(id) {
    var idx = findRecentIndex(id);
    if (idx !== -1) {
      state.recent.splice(idx, 1);
      saveRecent();
      renderContent();
      toast('已移除浏览记录', 'success');
    }
  }

  /* ============ EXPLANATION / MARKDOWN ============ */
  function parseMarkdown(md) {
    var lines = md.replace(/\r\n/g, '\n').split('\n');
    var html = '';
    var inCodeBlock = false;
    var codeLang = '';
    var codeContent = '';
    var inList = false;
    var listType = '';
    var inBlockquote = false;
    var blockquoteContent = '';

    function escapeInline(s) {
      return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    function processInline(s) {
      s = escapeInline(s);
      s = s.replace(/`([^`]+)`/g, '<code class="md-inline-code">$1</code>');
      s = s.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
      s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/\*(.+?)\*/g, '<em>$1</em>');
      s = s.replace(/~~(.+?)~~/g, '<del>$1</del>');
      s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, function (m, alt, url) {
        return '<img src="' + sanitizeUrl(url) + '" alt="' + alt + '" class="md-image">';
      });
      s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (m, text, url) {
        return '<a href="' + sanitizeUrl(url) + '" target="_blank" rel="noopener" class="md-link">' + text + '</a>';
      });
      return s;
    }

    function sanitizeUrl(url) {
      var trimmed = (url || '').trim();
      if (/^javascript:/i.test(trimmed) || /^data:/i.test(trimmed) || /^vbscript:/i.test(trimmed)) {
        return '#blocked';
      }
      return trimmed;
    }

    function closeList() {
      if (inList) {
        html += listType === 'ul' ? '</ul>\n' : '</ol>\n';
        inList = false;
        listType = '';
      }
    }

    function closeBlockquote() {
      if (inBlockquote) {
        html += '<blockquote class="md-blockquote">' + blockquoteContent + '</blockquote>\n';
        inBlockquote = false;
        blockquoteContent = '';
      }
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];

      if (inCodeBlock) {
        if (line.trim() === '```') {
          var langAttr = codeLang ? ' class="language-' + escapeInline(codeLang) + '"' : '';
          html += '<pre class="md-code-block"><code' + langAttr + '>' + escapeInline(codeContent) + '</code></pre>\n';
          inCodeBlock = false;
          codeLang = '';
          codeContent = '';
        } else {
          codeContent += (codeContent ? '\n' : '') + line;
        }
        continue;
      }

      if (line.trim().startsWith('```')) {
        closeList();
        closeBlockquote();
        inCodeBlock = true;
        codeLang = line.trim().slice(3).trim();
        codeContent = '';
        continue;
      }

      var hrMatch = line.trim().match(/^([-*_])\1{2,}\s*$/);
      if (hrMatch) {
        closeList();
        closeBlockquote();
        html += '<hr class="md-hr">\n';
        continue;
      }

      var headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        closeList();
        closeBlockquote();
        var level = headingMatch[1].length;
        html += '<h' + level + ' class="md-h' + level + '">' + processInline(headingMatch[2]) + '</h' + level + '>\n';
        continue;
      }

      var ulMatch = line.match(/^(\s*)[-*+]\s+(.+)$/);
      var olMatch = line.match(/^(\s*)\d+\.\s+(.+)$/);

      if (ulMatch) {
        closeBlockquote();
        if (!inList || listType !== 'ul') {
          closeList();
          html += '<ul class="md-list">\n';
          inList = true;
          listType = 'ul';
        }
        html += '<li>' + processInline(ulMatch[2]) + '</li>\n';
        continue;
      }

      if (olMatch) {
        closeBlockquote();
        if (!inList || listType !== 'ol') {
          closeList();
          html += '<ol class="md-list">\n';
          inList = true;
          listType = 'ol';
        }
        html += '<li>' + processInline(olMatch[2]) + '</li>\n';
        continue;
      }

      if (line.match(/^>\s?(.*)$/)) {
        closeList();
        var bqText = line.replace(/^>\s?/, '');
        if (!inBlockquote) {
          inBlockquote = true;
          blockquoteContent = '';
        }
        blockquoteContent += processInline(bqText) + '<br>';
        continue;
      }

      closeList();
      closeBlockquote();

      if (line.trim() === '') {
        html += '\n';
        continue;
      }

      html += '<p class="md-paragraph">' + processInline(line) + '</p>\n';
    }

    closeList();
    closeBlockquote();

    if (inCodeBlock && codeContent) {
      var langAttr2 = codeLang ? ' class="language-' + escapeInline(codeLang) + '"' : '';
      html += '<pre class="md-code-block"><code' + langAttr2 + '>' + escapeInline(codeContent) + '</code></pre>\n';
    }

    return html;
  }

  function fetchExplanationList(callback) {
    fetch('/api/explanation-list')
      .then(function (res) { return res.json(); })
      .then(function (files) {
        explanationState.files = files || [];
        callback(null, files);
      })
      .catch(function (err) {
        callback(err);
      });
  }

  function fetchExplanationFile(fileName, callback) {
    fetch('explanation/' + encodeURIComponent(fileName))
      .then(function (res) {
        if (!res.ok) throw new Error('文件加载失败');
        return res.text();
      })
      .then(function (text) {
        callback(null, text);
      })
      .catch(function (err) {
        callback(err);
      });
  }

  function renderExplanation(container) {
    if (explanationState.currentFile) {
      renderExplanationDetail(container);
    } else {
      renderExplanationList(container);
    }
  }

  function renderExplanationList(container) {
    var header = document.createElement('div');
    header.className = 'section-title';
    header.innerHTML = '📖 说明文档';
    container.appendChild(header);

    var loadingEl = document.createElement('div');
    loadingEl.className = 'empty-state';
    loadingEl.innerHTML = '<div class="es-icon">⏳</div><p>加载中...</p>';
    container.appendChild(loadingEl);

    fetchExplanationList(function (err, files) {
      if (loadingEl.parentNode) loadingEl.parentNode.removeChild(loadingEl);

      if (err) {
        var errorEl = document.createElement('div');
        errorEl.className = 'empty-state';
        errorEl.innerHTML = '<div class="es-icon">❌</div><p>无法加载说明文件列表</p><p class="hint small">请确认 explanation 文件夹存在且服务器正在运行</p>';
        container.appendChild(errorEl);
        return;
      }

      if (!files || files.length === 0) {
        var emptyEl = document.createElement('div');
        emptyEl.className = 'empty-state';
        emptyEl.innerHTML = '<div class="es-icon">📭</div><p>暂无说明文档</p><p class="hint small">请在 explanation 文件夹中添加 .md 格式的文件</p>';
        container.appendChild(emptyEl);
        return;
      }

      var listEl = document.createElement('div');
      listEl.className = 'explanation-list';

      for (var i = 0; i < files.length; i++) {
        var file = files[i];
        var item = document.createElement('div');
        item.className = 'explanation-item';
        item.innerHTML =
          '<div class="explanation-item-icon">📄</div>' +
          '<div class="explanation-item-info">' +
            '<div class="explanation-item-name">' + escHtml(file.name.replace(/\.md$/i, '')) + '</div>' +
            '<div class="explanation-item-meta">' + escHtml(file.name) + ' · ' + escHtml(file.modified) + '</div>' +
          '</div>' +
          '<div class="explanation-item-arrow">›</div>';

        (function (fileName) {
          item.addEventListener('click', function () {
            explanationState.currentFile = fileName;
            renderContent();
          });
        })(file.name);

        listEl.appendChild(item);
      }

      container.appendChild(listEl);
    });
  }

  function renderExplanationDetail(container) {
    var header = document.createElement('div');
    header.className = 'explanation-detail-header';

    var backBtn = document.createElement('button');
    backBtn.className = 'explanation-back-btn';
    backBtn.innerHTML = '← 返回列表';
    backBtn.addEventListener('click', function () {
      explanationState.currentFile = null;
      explanationState.content = '';
      renderContent();
    });
    header.appendChild(backBtn);

    var titleEl = document.createElement('span');
    titleEl.className = 'explanation-detail-title';
    titleEl.textContent = explanationState.currentFile.replace(/\.md$/i, '');
    header.appendChild(titleEl);

    container.appendChild(header);

    if (explanationState.content) {
      var bodyEl = document.createElement('div');
      bodyEl.className = 'explanation-md-body';
      bodyEl.innerHTML = parseMarkdown(explanationState.content);
      container.appendChild(bodyEl);
      return;
    }

    var loadingEl = document.createElement('div');
    loadingEl.className = 'empty-state';
    loadingEl.innerHTML = '<div class="es-icon">⏳</div><p>加载中...</p>';
    container.appendChild(loadingEl);

    fetchExplanationFile(explanationState.currentFile, function (err, text) {
      if (loadingEl.parentNode) loadingEl.parentNode.removeChild(loadingEl);

      if (err) {
        var errorEl = document.createElement('div');
        errorEl.className = 'empty-state';
        errorEl.innerHTML = '<div class="es-icon">❌</div><p>无法加载文件内容</p>';
        container.appendChild(errorEl);
        return;
      }

      explanationState.content = text;
      var bodyEl = document.createElement('div');
      bodyEl.className = 'explanation-md-body';
      bodyEl.innerHTML = parseMarkdown(text);
      container.appendChild(bodyEl);
    });
  }

  /* ============ AUDIO PLAYER ============ */
  var audioState = {
    audio: null,
    playlist: [],
    currentIndex: -1,
    playing: false,
    volume: 0.8
  };

  var audioDom = {};

  function initAudioPlayer() {
    audioDom.player = $('audio-player');
    audioDom.play = $('ap-play');
    audioDom.prev = $('ap-prev');
    audioDom.next = $('ap-next');
    audioDom.title = $('ap-title');
    audioDom.time = $('ap-time');
    audioDom.progressWrap = $('ap-progress-wrap');
    audioDom.progressFill = $('ap-progress-fill');
    audioDom.cover = $('ap-cover');
    audioDom.coverIcon = audioDom.cover.querySelector('.ap-cover-icon');
    audioDom.coverImg = $('ap-cover-img');
    audioDom.volume = $('ap-volume');
    audioDom.volumeBtn = $('ap-volume-btn');
    audioDom.closeBtn = $('ap-close-player');
    audioDom.minimizeBtn = $('ap-minimize');
    audioDom.floatBtn = $('ap-float-btn');

    audioState.audio = new Audio();
    audioState.audio.volume = audioState.volume;
    audioState.audio.preload = 'auto';

    var audio = audioState.audio;

    audio.addEventListener('timeupdate', function () {
      if (!audio.duration) return;
      var pct = (audio.currentTime / audio.duration) * 100;
      audioDom.progressFill.style.width = pct + '%';
      audioDom.time.textContent = formatTime(audio.currentTime) + ' / ' + formatTime(audio.duration);
    });

    audio.addEventListener('ended', function () {
      audioPlayNext();
    });

    audio.addEventListener('error', function () {
      if (audioState.currentIndex < 0 || !audio.src) return;
      toast('播放失败，无法加载音频文件', 'error');
      audioStop();
    });

    audioDom.play.addEventListener('click', function () {
      if (audioState.currentIndex < 0) return;
      if (audioState.playing) {
        audioPause();
      } else {
        audioResume();
      }
    });

    audioDom.prev.addEventListener('click', function () {
      audioPlayPrev();
    });

    audioDom.next.addEventListener('click', function () {
      audioPlayNext();
    });

    audioDom.progressWrap.addEventListener('click', function (e) {
      if (!audio.duration) return;
      var rect = this.getBoundingClientRect();
      var pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      audio.currentTime = pct * audio.duration;
    });

    audioDom.volume.addEventListener('input', function () {
      var val = parseInt(this.value) / 100;
      audioState.volume = val;
      audio.volume = val;
      updateVolumeIcon();
    });

    audioDom.volumeBtn.addEventListener('click', function () {
      if (audio.volume > 0) {
        audioState._prevVol = audio.volume;
        audio.volume = 0;
        audioDom.volume.value = 0;
      } else {
        audio.volume = audioState._prevVol || 0.8;
        audioDom.volume.value = Math.round(audio.volume * 100);
      }
      updateVolumeIcon();
    });

    audioDom.cover.addEventListener('click', function () {
      if (audioState.currentIndex < 0) return;
      openImmersive();
    });
    audioDom.cover.style.cursor = 'pointer';

    audioDom.closeBtn.addEventListener('click', function () {
      audioStop();
    });

    audioDom.minimizeBtn.addEventListener('click', function () {
      audioDom.player.style.display = 'none';
      audioDom.floatBtn.style.display = 'flex';
    });

    audioDom.floatBtn.addEventListener('click', function () {
      audioDom.floatBtn.style.display = 'none';
      if (audioState.currentIndex >= 0) {
        audioDom.player.style.display = 'grid';
      }
    });
  }

  function formatTime(sec) {
    if (!sec || !isFinite(sec)) return '0:00';
    var m = Math.floor(sec / 60);
    var s = Math.floor(sec % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function updateVolumeIcon() {
    var vol = audioState.audio.volume;
    if (vol === 0) audioDom.volumeBtn.textContent = '🔇';
    else if (vol < 0.3) audioDom.volumeBtn.textContent = '🔈';
    else if (vol < 0.7) audioDom.volumeBtn.textContent = '🔉';
    else audioDom.volumeBtn.textContent = '🔊';
  }

  function getAudioFilesFromContext() {
    if (state.currentView === 'audio') {
      return getFilteredFiles().filter(function (f) { return f.type === 'audio'; });
    }
    var audioFiles = state.files.filter(function (f) { return f.type === 'audio'; });
    if (state.currentFolder) {
      audioFiles = audioFiles.filter(function (f) {
        return f.folder === state.currentFolder || f.folder.indexOf(state.currentFolder + '/') === 0 || f.folder.indexOf(state.currentFolder + '\\') === 0;
      });
    }
    return sortFiles(audioFiles);
  }

  function playAudioFile(file, playlist) {
    var list = playlist || getAudioFilesFromContext();
    if (list.length === 0) list = [file];

    var idx = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === file.id) { idx = i; break; }
    }
    if (idx === -1) {
      list.unshift(file);
      idx = 0;
    }

    audioState.playlist = list;
    audioState.currentIndex = idx;

    audioPlayAt(idx);
  }

  function audioPlayAt(idx) {
    if (idx < 0 || idx >= audioState.playlist.length) return;
    audioState.currentIndex = idx;
    var file = audioState.playlist[idx];

    var audio = audioState.audio;
    audio.src = encodeURI(file.path);
    audio.load();

    audioDom.player.style.display = 'grid';
    audioDom.title.textContent = file.name;
    audioDom.progressFill.style.width = '0%';
    audioDom.time.textContent = '0:00 / 0:00';

    audioDom.coverIcon.style.display = '';
    audioDom.coverImg.style.display = 'none';
    audioDom.coverImg.src = '';

    if (file.type === 'audio') {
      var ext = file.ext.replace('.', '').toLowerCase();
      if (ext === 'mp3') {
        fetch(encodeURI(file.path))
          .then(function (res) { return res.arrayBuffer(); })
          .then(function (buffer) {
            var result = parseID3FromBuffer(new Uint8Array(buffer));
            if (result && result.dataUrl) {
              audioDom.coverImg.src = result.dataUrl;
              audioDom.coverImg.style.display = '';
              audioDom.coverIcon.style.display = 'none';
            }
          })
          .catch(function () {});
      }
    }

    audio.play().then(function () {
      audioState.playing = true;
      audioDom.play.textContent = '⏸';
      audioDom.play.title = '暂停';
      updateVolumeIcon();
      addToRecent(file);
      if (immState.open) {
        updateImmersiveCarousel();
        syncImmersiveUI();
        syncImmersivePlayBtn();
      }
    }).catch(function () {
      audioState.playing = false;
      audioDom.play.textContent = '▶';
      audioDom.play.title = '播放';
    });
  }

  function audioResume() {
    if (!audioState.audio.src) return;
    audioState.audio.play().then(function () {
      audioState.playing = true;
      audioDom.play.textContent = '⏸';
      audioDom.play.title = '暂停';
    }).catch(function () {});
  }

  function audioPause() {
    audioState.audio.pause();
    audioState.playing = false;
    audioDom.play.textContent = '▶';
    audioDom.play.title = '播放';
  }

  function audioStop() {
    audioState.audio.pause();
    audioState.audio.removeAttribute('src');
    audioState.audio.load();
    audioState.playing = false;
    audioState.currentIndex = -1;
    audioState.playlist = [];
    audioDom.player.style.display = 'none';
    audioDom.floatBtn.style.display = 'none';
    audioDom.play.textContent = '▶';
    audioDom.play.title = '播放';
    audioDom.progressFill.style.width = '0%';
    audioDom.title.textContent = '未在播放';
    audioDom.time.textContent = '0:00 / 0:00';
    audioDom.coverIcon.style.display = '';
    audioDom.coverImg.style.display = 'none';
  }

  function audioPlayNext() {
    if (audioState.playlist.length === 0) return;
    var next = audioState.currentIndex + 1;
    if (next >= audioState.playlist.length) next = 0;
    audioPlayAt(next);
  }

  function audioPlayPrev() {
    if (audioState.playlist.length === 0) return;
    if (audioState.audio.currentTime > 3) {
      audioState.audio.currentTime = 0;
      return;
    }
    var prev = audioState.currentIndex - 1;
    if (prev < 0) prev = audioState.playlist.length - 1;
    audioPlayAt(prev);
  }

  /* ============ IMMERSIVE MUSIC PAGE ============ */
  var immDom = {};
  var immState = { open: false, coverCache: {} };

  /* ============ GRADIENT BACKGROUND MANAGER ============ */
  var defaultGradientPresets = [
    { id: 'gp1', name: '森林', colors: ['#1a2e1a', '#050a05'], direction: 'radial' },
    { id: 'gp2', name: '海洋', colors: ['#0c2340', '#050a14'], direction: 'to bottom' },
    { id: 'gp3', name: '日落', colors: ['#2d1b3d', '#1a0a1e'], direction: 'to bottom right' },
    { id: 'gp4', name: '极光', colors: ['#0a2e3e', '#1a0a2e'], direction: 'to top' },
    { id: 'gp5', name: '暮光', colors: ['#1e1233', '#0a0614'], direction: 'to right' }
  ];

  var gradientState = {
    presets: [],
    currentIndex: 0,
    editingIndex: -1
  };

  var gradDom = {};

  function loadGradientPresets() {
    try {
      var saved = localStorage.getItem('imm_gradient_presets');
      if (saved) {
        gradientState.presets = JSON.parse(saved);
      } else {
        gradientState.presets = JSON.parse(JSON.stringify(defaultGradientPresets));
      }
    } catch (e) {
      gradientState.presets = JSON.parse(JSON.stringify(defaultGradientPresets));
    }
    try {
      var idx = parseInt(localStorage.getItem('imm_gradient_index'), 10);
      gradientState.currentIndex = isNaN(idx) ? 0 : idx;
    } catch (e) {
      gradientState.currentIndex = 0;
    }
    if (gradientState.currentIndex >= gradientState.presets.length) {
      gradientState.currentIndex = 0;
    }
  }

  function saveGradientPresets() {
    try {
      localStorage.setItem('imm_gradient_presets', JSON.stringify(gradientState.presets));
      localStorage.setItem('imm_gradient_index', String(gradientState.currentIndex));
    } catch (e) {}
  }

  function buildGradientCSS(preset) {
    if (!preset || !preset.colors || preset.colors.length < 2) return '';
    var stops = preset.colors.join(', ');
    if (preset.direction === 'radial') {
      return 'radial-gradient(ellipse at center, ' + stops + ')';
    }
    return 'linear-gradient(' + preset.direction + ', ' + stops + ')';
  }

  function applyCurrentGradient(animate) {
    if (!immDom.bg) return;
    if (gradientState.presets.length === 0) {
      immDom.bg.style.background = '';
      return;
    }
    var preset = gradientState.presets[gradientState.currentIndex % gradientState.presets.length];
    var css = buildGradientCSS(preset);
    if (animate) {
      immDom.bg.style.transition = 'opacity 0.5s ease';
      immDom.bg.style.opacity = '0';
      setTimeout(function () {
        immDom.bg.style.background = css;
        immDom.bg.style.opacity = '';
        setTimeout(function () { immDom.bg.style.transition = ''; }, 550);
      }, 280);
    } else {
      immDom.bg.style.background = css;
    }
  }

  function cycleGradient() {
    if (gradientState.presets.length === 0) return;
    gradientState.currentIndex = (gradientState.currentIndex + 1) % gradientState.presets.length;
    saveGradientPresets();
    applyCurrentGradient(true);
  }

  function getDirectionLabel(dir) {
    var map = {
      'to right': '水平 →', 'to left': '水平 ←',
      'to bottom': '垂直 ↓', 'to top': '垂直 ↑',
      'to bottom right': '对角线 ↘', 'to bottom left': '对角线 ↙',
      'to top right': '对角线 ↗', 'to top left': '对角线 ↖',
      'radial': '径向 ◉'
    };
    return map[dir] || dir;
  }

  function renderGradientPresets() {
    var list = gradDom.presetList;
    list.innerHTML = '';
    var presets = gradientState.presets;

    for (var i = 0; i < presets.length; i++) {
      (function (idx) {
        var preset = presets[idx];
        var item = document.createElement('div');
        item.className = 'gradient-preset-item' + (idx === gradientState.currentIndex ? ' active-preset' : '');

        var swatch = document.createElement('div');
        swatch.className = 'gradient-preset-swatch';
        swatch.style.background = buildGradientCSS(preset);
        item.appendChild(swatch);

        var info = document.createElement('div');
        info.className = 'gradient-preset-info';
        var nameEl = document.createElement('div');
        nameEl.className = 'gradient-preset-name';
        nameEl.textContent = preset.name || ('渐变 #' + (idx + 1));
        info.appendChild(nameEl);
        var dirEl = document.createElement('div');
        dirEl.className = 'gradient-preset-dir';
        dirEl.textContent = getDirectionLabel(preset.direction) + ' · ' + preset.colors.length + '色';
        info.appendChild(dirEl);
        item.appendChild(info);

        var actions = document.createElement('div');
        actions.className = 'gradient-preset-actions';

        var upBtn = document.createElement('button');
        upBtn.title = '上移';
        upBtn.textContent = '↑';
        upBtn.disabled = idx === 0;
        upBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          moveGradientPreset(idx, -1);
        });
        actions.appendChild(upBtn);

        var downBtn = document.createElement('button');
        downBtn.title = '下移';
        downBtn.textContent = '↓';
        downBtn.disabled = idx === presets.length - 1;
        downBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          moveGradientPreset(idx, 1);
        });
        actions.appendChild(downBtn);

        var editBtn = document.createElement('button');
        editBtn.title = '编辑';
        editBtn.textContent = '✏️';
        editBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          startEditGradient(idx);
        });
        actions.appendChild(editBtn);

        var delBtn = document.createElement('button');
        delBtn.className = 'gradient-del-btn';
        delBtn.title = '删除';
        delBtn.textContent = '✕';
        delBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          deleteGradientPreset(idx);
        });
        actions.appendChild(delBtn);

        item.appendChild(actions);

        item.addEventListener('click', function () {
          gradientState.currentIndex = idx;
          saveGradientPresets();
          applyCurrentGradient(true);
          renderGradientPresets();
        });

        list.appendChild(item);
      })(i);
    }
  }

  function moveGradientPreset(idx, direction) {
    var newIdx = idx + direction;
    if (newIdx < 0 || newIdx >= gradientState.presets.length) return;
    var temp = gradientState.presets[idx];
    gradientState.presets[idx] = gradientState.presets[newIdx];
    gradientState.presets[newIdx] = temp;
    if (gradientState.currentIndex === idx) {
      gradientState.currentIndex = newIdx;
    } else if (gradientState.currentIndex === newIdx) {
      gradientState.currentIndex = idx;
    }
    saveGradientPresets();
    renderGradientPresets();
  }

  function deleteGradientPreset(idx) {
    if (gradientState.presets.length <= 1) {
      toast('至少保留一个渐变预设', 'error');
      return;
    }
    gradientState.presets.splice(idx, 1);
    if (gradientState.currentIndex >= gradientState.presets.length) {
      gradientState.currentIndex = 0;
    } else if (gradientState.currentIndex === idx) {
      gradientState.currentIndex = Math.min(idx, gradientState.presets.length - 1);
    } else if (gradientState.currentIndex > idx) {
      gradientState.currentIndex--;
    }
    saveGradientPresets();
    applyCurrentGradient(false);
    renderGradientPresets();
  }

  function startAddGradient() {
    gradientState.editingIndex = -1;
    gradDom.edit.style.display = '';
    gradDom.nameInput.value = '';
    setDirectionBtn('to right');
    gradDom.colors.innerHTML = '';
    addColorInput('#667eea');
    addColorInput('#764ba2');
    updateGradientColorCount();
    updateGradientPreview();
  }

  function startEditGradient(idx) {
    gradientState.editingIndex = idx;
    var preset = gradientState.presets[idx];
    gradDom.edit.style.display = '';
    gradDom.nameInput.value = preset.name || '';
    setDirectionBtn(preset.direction);
    gradDom.colors.innerHTML = '';
    for (var i = 0; i < preset.colors.length; i++) {
      addColorInput(preset.colors[i]);
    }
    updateGradientColorCount();
    updateGradientPreview();
    gradDom.edit.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function setDirectionBtn(dir) {
    var btns = gradDom.directionSelect.querySelectorAll('.gradient-dir-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-dir') === dir);
    }
  }

  function getActiveDirection() {
    var btn = gradDom.directionSelect.querySelector('.gradient-dir-btn.active');
    return btn ? btn.getAttribute('data-dir') : 'to right';
  }

  function addColorInput(color) {
    var item = document.createElement('div');
    item.className = 'gradient-color-item';
    var input = document.createElement('input');
    input.type = 'color';
    input.value = color || '#ffffff';
    input.addEventListener('input', updateGradientPreview);
    item.appendChild(input);
    var removeBtn = document.createElement('button');
    removeBtn.className = 'gradient-color-remove';
    removeBtn.textContent = '✕';
    removeBtn.addEventListener('click', function () {
      if (gradDom.colors.children.length <= 2) {
        toast('至少需要两种颜色', 'error');
        return;
      }
      item.remove();
      updateGradientColorCount();
      updateGradientPreview();
    });
    item.appendChild(removeBtn);
    gradDom.colors.appendChild(item);
    updateGradientColorCount();
  }

  function addGradientColor() {
    if (gradDom.colors.children.length >= 8) {
      toast('最多支持8种颜色', 'error');
      return;
    }
    var rc = '#' + Math.floor(Math.random() * 16777215).toString(16).padStart(6, '0');
    addColorInput(rc);
    updateGradientPreview();
  }

  function getGradientColorsFromForm() {
    var inputs = gradDom.colors.querySelectorAll('input[type="color"]');
    var colors = [];
    for (var i = 0; i < inputs.length; i++) colors.push(inputs[i].value);
    return colors;
  }

  function updateGradientColorCount() {
    var count = gradDom.colors.children.length;
    gradDom.colorCount.textContent = '(' + count + '/8)';
    gradDom.addColor.disabled = count >= 8;
  }

  function updateGradientPreview() {
    var colors = getGradientColorsFromForm();
    var dir = getActiveDirection();
    if (colors.length < 2) {
      gradDom.preview.style.background = colors[0] || '#333';
      return;
    }
    var stops = colors.join(', ');
    var css = dir === 'radial'
      ? 'radial-gradient(ellipse at center, ' + stops + ')'
      : 'linear-gradient(' + dir + ', ' + stops + ')';
    gradDom.preview.style.background = css;
  }

  function saveGradientPreset() {
    var colors = getGradientColorsFromForm();
    if (colors.length < 2) {
      toast('至少需要两种颜色', 'error');
      return;
    }
    var name = gradDom.nameInput.value.trim();
    var dir = getActiveDirection();
    var preset = { id: 'gp_' + Date.now(), name: name, colors: colors, direction: dir };

    if (gradientState.editingIndex >= 0) {
      gradientState.presets[gradientState.editingIndex] = preset;
    } else {
      gradientState.presets.push(preset);
    }
    saveGradientPresets();
    gradDom.edit.style.display = 'none';
    gradientState.editingIndex = -1;
    renderGradientPresets();
    applyCurrentGradient(true);
  }

  function cancelGradientEdit() {
    gradDom.edit.style.display = 'none';
    gradientState.editingIndex = -1;
  }

  function openGradientSettings() {
    renderGradientPresets();
    gradDom.overlay.style.display = '';
    gradDom.modal.style.display = '';
  }

  function closeGradientSettings() {
    gradDom.overlay.style.display = 'none';
    gradDom.modal.style.display = 'none';
    gradDom.edit.style.display = 'none';
    gradientState.editingIndex = -1;
  }

  function initGradientManager() {
    gradDom.overlay = $('gradient-overlay');
    gradDom.modal = $('gradient-modal');
    gradDom.close = $('gradient-close');
    gradDom.presetList = $('gradient-preset-list');
    gradDom.addBtn = $('gradient-add-btn');
    gradDom.edit = $('gradient-edit');
    gradDom.nameInput = $('gradient-name-input');
    gradDom.directionSelect = $('gradient-direction-select');
    gradDom.colors = $('gradient-colors');
    gradDom.addColor = $('gradient-add-color');
    gradDom.colorCount = $('gradient-color-count');
    gradDom.preview = $('gradient-preview');
    gradDom.save = $('gradient-save');
    gradDom.cancel = $('gradient-cancel');
    gradDom.immBtn = $('imm-gradient-btn');

    loadGradientPresets();

    gradDom.immBtn.addEventListener('click', openGradientSettings);
    gradDom.close.addEventListener('click', closeGradientSettings);
    gradDom.overlay.addEventListener('click', closeGradientSettings);
    gradDom.addBtn.addEventListener('click', startAddGradient);
    gradDom.addColor.addEventListener('click', addGradientColor);
    gradDom.save.addEventListener('click', saveGradientPreset);
    gradDom.cancel.addEventListener('click', cancelGradientEdit);

    var dirBtns = gradDom.directionSelect.querySelectorAll('.gradient-dir-btn');
    for (var i = 0; i < dirBtns.length; i++) {
      dirBtns[i].addEventListener('click', function () {
        var allBtns = gradDom.directionSelect.querySelectorAll('.gradient-dir-btn');
        for (var j = 0; j < allBtns.length; j++) allBtns[j].classList.remove('active');
        this.classList.add('active');
        updateGradientPreview();
      });
    }
  }

  function initImmersivePage() {
    immDom.page = $('immersive-page');
    immDom.bg = $('imm-bg');
    immDom.carousel = $('imm-carousel');
    immDom.title = $('imm-track-title');
    immDom.artist = $('imm-artist-name');
    immDom.progressWrap = $('imm-progress-wrap');
    immDom.progressFill = $('imm-progress-fill');
    immDom.timeCurrent = $('imm-time-current');
    immDom.timeTotal = $('imm-time-total');
    immDom.play = $('imm-play');
    immDom.prev = $('imm-prev');
    immDom.next = $('imm-next');
    immDom.dots = $('imm-dots');
    immDom.close = $('imm-close');

    immDom.close.addEventListener('click', closeImmersive);

    immDom.play.addEventListener('click', function () {
      if (audioState.currentIndex < 0) return;
      if (audioState.playing) {
        audioPause();
      } else {
        audioResume();
      }
      syncImmersivePlayBtn();
    });

    immDom.prev.addEventListener('click', function () {
      audioPlayPrev();
      syncImmersiveAfterNav();
    });

    immDom.next.addEventListener('click', function () {
      audioPlayNext();
      syncImmersiveAfterNav();
    });

    immDom.progressWrap.addEventListener('click', function (e) {
      if (!audioState.audio.duration) return;
      var rect = this.getBoundingClientRect();
      var pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      audioState.audio.currentTime = pct * audioState.audio.duration;
    });

    var touchStartX = 0;
    immDom.page.addEventListener('touchstart', function (e) {
      touchStartX = e.changedTouches[0].clientX;
    });
    immDom.page.addEventListener('touchend', function (e) {
      var diff = e.changedTouches[0].clientX - touchStartX;
      if (Math.abs(diff) > 60) {
        if (diff > 0) immGoPrev();
        else immGoNext();
      }
    });
  }

  function openImmersive() {
    if (audioState.currentIndex < 0) return;
    immState.open = true;
    immDom.page.classList.add('open');
    document.body.style.overflow = 'hidden';
    buildImmersiveCarousel();
    syncImmersiveUI();
    syncImmersivePlayBtn();
    applyCurrentGradient(false);
  }

  function closeImmersive() {
    immState.open = false;
    immDom.page.classList.remove('open');
    document.body.style.overflow = '';
  }

  function buildImmersiveCarousel() {
    immDom.carousel.innerHTML = '';
    immDom.dots.innerHTML = '';
    var list = audioState.playlist;
    if (!list || list.length === 0) return;

    for (var i = 0; i < list.length; i++) {
      var file = list[i];
      var card = document.createElement('div');
      card.className = 'imm-album-card';
      card.setAttribute('data-index', i);

      var hasCover = immState.coverCache[file.id];

      if (hasCover) {
        var img = document.createElement('img');
        img.src = hasCover;
        img.alt = file.name;
        card.appendChild(img);
      } else {
        var inner = document.createElement('div');
        inner.className = 'imm-card-inner';
        var icon = document.createElement('span');
        icon.className = 'imm-card-icon';
        icon.textContent = '🎵';
        inner.appendChild(icon);
        card.appendChild(inner);

        loadImmersiveCover(file, card);
      }

      var label = document.createElement('div');
      label.className = 'imm-card-label';
      label.innerHTML = '<h4>' + escHtml(file.name) + '</h4>';
      card.appendChild(label);

      (function (idx) {
        card.addEventListener('click', function () {
          if (idx === audioState.currentIndex) return;
          audioPlayAt(idx);
          syncImmersiveAfterNav();
        });
      })(i);

      immDom.carousel.appendChild(card);

      var dot = document.createElement('div');
      dot.className = 'imm-dot';
      (function (idx) {
        dot.addEventListener('click', function () {
          audioPlayAt(idx);
          syncImmersiveAfterNav();
        });
      })(i);
      immDom.dots.appendChild(dot);
    }

    updateImmersiveCarousel();
  }

  function loadImmersiveCover(file, cardEl) {
    if (file.type !== 'audio') return;
    var ext = file.ext.replace('.', '').toLowerCase();
    if (ext !== 'mp3') return;

    fetch(encodeURI(file.path))
      .then(function (res) { return res.arrayBuffer(); })
      .then(function (buffer) {
        var result = parseID3FromBuffer(new Uint8Array(buffer));
        if (result && result.dataUrl) {
          immState.coverCache[file.id] = result.dataUrl;
          var existing = cardEl.querySelector('.imm-card-inner');
          if (existing) {
            var img = document.createElement('img');
            img.src = result.dataUrl;
            img.alt = file.name;
            cardEl.replaceChild(img, existing);
          }
        }
      })
      .catch(function () {});
  }

  function updateImmersiveCarousel() {
    var cards = immDom.carousel.querySelectorAll('.imm-album-card');
    var dots = immDom.dots.querySelectorAll('.imm-dot');
    var list = audioState.playlist;
    var total = list.length;
    var current = audioState.currentIndex;

    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      card.className = 'imm-album-card';

      var diff = i - current;
      var offset = diff;
      if (diff > total / 2) offset = diff - total;
      if (diff < -total / 2) offset = diff + total;

      if (offset === 0) {
        card.classList.add('active');
      } else if (offset === -1 || offset === total - 1) {
        card.classList.add('prev-1');
      } else if (offset === 1 || offset === -(total - 1)) {
        card.classList.add('next-1');
      } else if (offset === -2 || offset === total - 2) {
        card.classList.add('prev-2');
      } else if (offset === 2 || offset === -(total - 2)) {
        card.classList.add('next-2');
      } else {
        card.classList.add('hidden-card');
      }
    }

    for (var j = 0; j < dots.length; j++) {
      dots[j].classList.toggle('active', j === current);
    }
  }

  function syncImmersiveUI() {
    var file = audioState.playlist[audioState.currentIndex];
    if (!file) return;

    immDom.title.style.opacity = '0';
    immDom.artist.style.opacity = '0';

    setTimeout(function () {
      immDom.title.textContent = file.name;
      immDom.artist.textContent = escHtml(TYPE_NAMES[file.type] || '音频') + ' · ' + escHtml(file.folder);
      immDom.title.style.opacity = '1';
      immDom.artist.style.opacity = '1';
    }, 180);

    if (audioState.audio.duration) {
      immDom.timeTotal.textContent = formatTime(audioState.audio.duration);
    }
  }

  function syncImmersivePlayBtn() {
    immDom.play.textContent = audioState.playing ? '⏸' : '▶';
    immDom.play.title = audioState.playing ? '暂停' : '播放';
  }

  function syncImmersiveAfterNav() {
    updateImmersiveCarousel();
    syncImmersiveUI();
    syncImmersivePlayBtn();
    if (gradientState.presets.length > 0) {
      cycleGradient();
    }
  }

  function immGoPrev() {
    if (audioState.playlist.length === 0) return;
    audioPlayPrev();
    syncImmersiveAfterNav();
  }

  function immGoNext() {
    if (audioState.playlist.length === 0) return;
    audioPlayNext();
    syncImmersiveAfterNav();
  }

  function syncImmersiveProgress() {
    if (!immState.open) return;
    var audio = audioState.audio;
    if (!audio.duration) return;
    var pct = (audio.currentTime / audio.duration) * 100;
    immDom.progressFill.style.width = pct + '%';
    immDom.timeCurrent.textContent = formatTime(audio.currentTime);
    immDom.timeTotal.textContent = formatTime(audio.duration);
  }

  var origTimeUpdateHandler = null;

  function patchAudioTimeUpdate() {
    if (!audioState.audio) return;
    var original = null;
    var listeners = audioState.audio._immListeners;
    if (!listeners) {
      audioState.audio._immListeners = true;
      audioState.audio.addEventListener('timeupdate', function () {
        syncImmersiveProgress();
      });
      audioState.audio.addEventListener('ended', function () {
        if (immState.open) {
          syncImmersiveAfterNav();
        }
      });
      audioState.audio.addEventListener('play', function () {
        syncImmersivePlayBtn();
      });
      audioState.audio.addEventListener('pause', function () {
        syncImmersivePlayBtn();
      });
    }
  }

  function openFile(file, allFiles, idx) {
    addToRecent(file);

    if (file.type === 'book') {
      openBookReader(file);
      return;
    }

    if (isImageType(file.type)) {
      openMediaViewer(allFiles || [file], idx || 0, 'image');
      return;
    }
    if (file.type === 'video') {
      openMediaViewer(allFiles || [file], idx || 0, 'video');
      return;
    }
    if (file.type === 'audio') {
      playAudioFile(file, allFiles ? allFiles.filter(function (f) { return f.type === 'audio'; }) : null);
      return;
    }

    showFileDetail(file);
  }

  function addToRecent(file) {
    var idx = findRecentIndex(file.id);
    if (idx !== -1) {
      state.recent.splice(idx, 1);
    }
    state.recent.unshift({ id: file.id, name: file.name, time: new Date().toISOString() });
    if (state.recent.length > RECENT_MAX) {
      state.recent = state.recent.slice(0, RECENT_MAX);
    }
    saveRecent();
  }

  function toggleFavorite(id) {
    state.favorites[id] = !state.favorites[id];
    saveFavorites();
    renderBadges();
    renderContent();
    toast(state.favorites[id] ? '已添加到收藏' : '已取消收藏', 'success');
  }

  function toggleSelection(id) {
    if (state.selectedFiles[id]) {
      delete state.selectedFiles[id];
    } else {
      state.selectedFiles[id] = true;
    }
    renderBatchBar();
    renderContent();
  }

  function renderBatchBar() {
    var count = Object.keys(state.selectedFiles).length;
    dom.batchCount.textContent = '已选 ' + count + ' 项';
    dom.selectAll.checked = count > 0 && count === getFilteredFiles().length;
    dom.batchExport.disabled = count === 0;
  }

  function openExportModal() {
    var ids = Object.keys(state.selectedFiles);
    var files = [];
    for (var i = 0; i < ids.length; i++) {
      var f = findFileById(ids[i]);
      if (f) files.push({ name: f.name, path: f.path });
    }
    if (files.length === 0) return;

    dom.exportOverlay.style.display = 'block';
    dom.exportModal.style.display = 'flex';
    dom.exportProgressSection.style.display = 'block';
    dom.exportResultSection.style.display = 'none';
    dom.exportResultClose.style.display = 'none';
    dom.exportProgressIcon.textContent = '⏳';
    dom.exportProgressText.textContent = '正在准备导出...';
    dom.exportProgressFill.style.width = '0%';
    dom.exportProgressDetail.textContent = '0 / ' + files.length;

    fetch('/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: files })
    }).then(function (res) { return res.json(); })
      .then(function (data) {
        dom.exportProgressSection.style.display = 'none';
        dom.exportResultSection.style.display = 'block';
        dom.exportResultClose.style.display = 'inline-flex';
        if (data.ok) {
          dom.exportResultIcon.textContent = '✅';
          dom.exportResultText.textContent = '导出完成';
          var detail = '成功: ' + data.copied + ' / ' + data.total + ' 个文件';
          if (data.destDir) detail += '\n目标位置: ' + data.destDir;
          if (data.errors && data.errors.length > 0) {
            detail += '\n\n失败文件:';
            for (var j = 0; j < data.errors.length; j++) {
              detail += '\n• ' + data.errors[j].file + ': ' + data.errors[j].reason;
            }
          }
          dom.exportResultDetail.textContent = detail;
        } else {
          dom.exportResultIcon.textContent = '❌';
          dom.exportResultText.textContent = '导出失败';
          dom.exportResultDetail.textContent = data.error || '未知错误';
        }
      }).catch(function (err) {
        dom.exportProgressSection.style.display = 'none';
        dom.exportResultSection.style.display = 'block';
        dom.exportResultClose.style.display = 'inline-flex';
        dom.exportResultIcon.textContent = '❌';
        dom.exportResultText.textContent = '导出失败';
        dom.exportResultDetail.textContent = err.message || '网络错误';
      });
  }

  function closeExportModal() {
    dom.exportOverlay.style.display = 'none';
    dom.exportModal.style.display = 'none';
  }

  function toggleBatchMode() {
    state.batchMode = !state.batchMode;
    state.selectedFiles = {};
    dom.batchBar.style.display = state.batchMode ? 'flex' : 'none';
    dom.batchToggle.classList.toggle('active', state.batchMode);
    renderBatchBar();
    renderContent();
  }

  function openRenameDialog(files) {
    var overlay = document.createElement('div');
    overlay.className = 'rename-overlay';

    var dialog = document.createElement('div');
    dialog.className = 'rename-dialog';

    var header = document.createElement('div');
    header.className = 'rename-dialog-header';
    var title = document.createElement('span');
    title.className = 'rename-dialog-title';
    title.textContent = files.length > 1 ? '批量重命名 (' + files.length + ' 个文件)' : '重命名';
    var closeBtn = document.createElement('button');
    closeBtn.className = 'icon-btn';
    closeBtn.textContent = '✕';
    header.appendChild(title);
    header.appendChild(closeBtn);
    dialog.appendChild(header);

    var body = document.createElement('div');
    body.className = 'rename-dialog-body';

    var sortedFiles = files.slice().sort(function (a, b) { return (a.size || 0) - (b.size || 0); });

    var previewList = document.createElement('div');
    previewList.className = 'rename-file-list';

    function updatePreview() {
      var val = input.value.trim();
      previewList.innerHTML = '';
      for (var i = 0; i < sortedFiles.length; i++) {
        var item = document.createElement('div');
        item.className = 'rename-file-item';
        var icon = document.createElement('span');
        icon.className = 'r-icon';
        icon.textContent = TYPE_ICONS[sortedFiles[i].type] || '📁';
        var nameSpan = document.createElement('span');
        nameSpan.className = 'r-name';
        nameSpan.textContent = sortedFiles[i].name;
        item.appendChild(icon);
        item.appendChild(nameSpan);
        if (val) {
          var arrow = document.createElement('span');
          arrow.className = 'r-arrow';
          arrow.textContent = ' → ';
          var newName = document.createElement('span');
          newName.className = 'r-new-name';
          if (files.length === 1) {
            newName.textContent = val + sortedFiles[i].ext;
          } else {
            newName.textContent = val + (i + 1) + sortedFiles[i].ext;
          }
          item.appendChild(arrow);
          item.appendChild(newName);
        }
        previewList.appendChild(item);
      }
    }

    var inputGroup = document.createElement('div');
    inputGroup.className = 'rename-input-group';
    var inputLabel = document.createElement('label');
    inputLabel.className = 'rename-input-label';
    inputLabel.textContent = '输入新文件名:';
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'rename-input';
    input.placeholder = '请输入文件名';
    var hint = document.createElement('div');
    hint.className = 'rename-hint';
    hint.textContent = files.length > 1
      ? '将按文件大小升序排列，自动添加序号（如：输入"测试" → 测试1.jpg、测试2.jpg...）'
      : '将文件重命名为输入的名称（保留原扩展名）';
    input.addEventListener('input', updatePreview);
    inputGroup.appendChild(inputLabel);
    inputGroup.appendChild(input);
    inputGroup.appendChild(hint);

    body.appendChild(previewList);
    body.appendChild(inputGroup);
    dialog.appendChild(body);

    var actions = document.createElement('div');
    actions.className = 'rename-dialog-actions';
    var cancelBtn = document.createElement('button');
    cancelBtn.className = 'settings-btn danger-btn';
    cancelBtn.textContent = '取消';
    var confirmBtn = document.createElement('button');
    confirmBtn.className = 'settings-btn primary-btn';
    confirmBtn.textContent = '确认重命名';
    actions.appendChild(cancelBtn);
    actions.appendChild(confirmBtn);
    dialog.appendChild(actions);

    document.body.appendChild(overlay);
    document.body.appendChild(dialog);
    input.focus();

    function closeDialog() {
      overlay.remove();
      dialog.remove();
    }

    closeBtn.addEventListener('click', closeDialog);
    overlay.addEventListener('click', closeDialog);
    cancelBtn.addEventListener('click', closeDialog);

    confirmBtn.addEventListener('click', function () {
      var newName = input.value.trim();
      if (!newName) { toast('请输入文件名', 'error'); return; }
      confirmBtn.disabled = true;
      confirmBtn.textContent = '重命名中...';

      var tasks = [];
      for (var i = 0; i < sortedFiles.length; i++) {
        (function (file, index) {
          var finalName;
          if (sortedFiles.length === 1) {
            finalName = newName + file.ext;
          } else {
            finalName = newName + (index + 1) + file.ext;
          }
          var oldPath = file.path.startsWith('/') || file.path.match(/^[A-Z]:\\/i)
            ? file.path
            : (window.__FILELIST__.rootPath + '/' + file.path).replace(/\\/g, '/');
          tasks.push({
            oldPath: oldPath,
            newName: finalName,
            file: file,
            index: index
          });
        })(sortedFiles[i], i);
      }

      var done = 0;
      var errors = [];
      var total = tasks.length;

      function finishCheck() {
        done++;
        if (done === total) {
          if (errors.length > 0) {
            toast('部分文件重命名失败: ' + errors[0], 'error');
          } else {
            toast('成功重命名 ' + total + ' 个文件', 'success');
          }
          closeDialog();
          state.batchMode = false;
          state.selectedFiles = {};
          dom.batchBar.style.display = 'none';
          dom.batchToggle.classList.remove('active');
          renderBatchBar();
          renderContent();
        }
      }

      for (var j = 0; j < tasks.length; j++) {
        (function (task) {
          fetch('/rename', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ oldPath: task.oldPath, newName: task.newName })
          }).then(function (res) { return res.json(); })
            .then(function (data) {
              if (data.ok) {
                var oldId = task.file.id;
                var oldPath = task.file.path;
                var oldName = task.file.name;
                var oldFolder = task.file.folder;
                task.file.name = task.newName;
                task.file.path = oldFolder + '/' + task.newName;
                task.file.id = fileId(task.file.path);
                task.file.ext = task.file.name.substring(task.file.name.lastIndexOf('.'));
                if (state.favorites[oldId]) {
                  delete state.favorites[oldId];
                  state.favorites[task.file.id] = true;
                  saveFavorites();
                }
                var rIdx = findRecentIndex(oldId);
                if (rIdx !== -1) {
                  state.recent[rIdx].id = task.file.id;
                  state.recent[rIdx].name = task.file.name;
                  saveRecent();
                }
                if (state.selectedFiles[oldId]) {
                  delete state.selectedFiles[oldId];
                  state.selectedFiles[task.file.id] = true;
                }
              } else {
                errors.push(data.error || '未知错误');
              }
              finishCheck();
            }).catch(function () {
              errors.push('网络错误');
              finishCheck();
            });
        })(tasks[j]);
      }
    });

    document.addEventListener('keydown', function escHandler(e) {
      if (e.key === 'Escape') {
        closeDialog();
        document.removeEventListener('keydown', escHandler);
      }
    });
  }

  function openMediaViewer(files, index, mediaType) {
    state.mediaFiles = files;
    state.mediaIndex = index;
    state.mediaViewerOpen = true;
    var viewer = dom.mediaViewer;
    viewer.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    resetZoom();
    updateMediaViewer();
    // 设置倍速按钮（视频模式下）
    setTimeout(setupVideoSpeed, 100);
  }

  function closeMediaViewer() {
    dom.mediaViewer.style.display = 'none';
    state.mediaViewerOpen = false;
    document.body.style.overflow = '';
    resetZoom();
    var content = dom.mvContent;
    content.innerHTML = '';
  }

  function updateMediaViewer() {
    var file = state.mediaFiles[state.mediaIndex];
    if (!file) { closeMediaViewer(); return; }

    var isVideo = file.type === 'video';
    state.isVideoPreview = isVideo;

    dom.mvTitle.textContent = file.name;
    dom.mvCounter.textContent = (state.mediaIndex + 1) + ' / ' + state.mediaFiles.length;

    if (dom.mvZoomControls) {
      dom.mvZoomControls.style.display = isVideo ? 'none' : '';
    }

    var content = dom.mvContent;
    var body = dom.mvBody;
    content.innerHTML = '';

    if (isVideo) {
      body.classList.remove('zoom-mode', 'can-pan');
      content.style.transform = '';
      var video = document.createElement('video');
      video.src = file.path;
      video.controls = true;
      video.autoplay = true;
      video.style.maxWidth = '100%';
      video.style.maxHeight = 'calc(100vh - 120px)';
      content.appendChild(video);
    } else {
      body.classList.add('zoom-mode');
      content.style.transform = 'translate(0px,0px) scale(1)';
      var img = document.createElement('img');
      img.src = file.path;
      img.alt = file.name;
      img.addEventListener('load', function () {
        centerContent();
        clampPan();
        applyZoomTransform();
      });
      content.appendChild(img);
    }

    addToRecent(file);
  }

  function navigateMedia(dir) {
    state.mediaIndex += dir;
    if (state.mediaIndex < 0) state.mediaIndex = state.mediaFiles.length - 1;
    if (state.mediaIndex >= state.mediaFiles.length) state.mediaIndex = 0;
    resetZoom();
    updateMediaViewer();
  }

  function resetZoom() {
    zoomState.scale = 1;
    zoomState.panX = 0;
    zoomState.panY = 0;
    centerContent();
    updateZoomUI();
  }

  function centerContent() {
    var body = dom.mvBody;
    var el = dom.mvContent;
    if (!body || !el) return;
    var bodyRect = body.getBoundingClientRect();
    var elW = el.offsetWidth;
    var elH = el.offsetHeight;
    zoomState.panX = (bodyRect.width - elW) / 2;
    zoomState.panY = (bodyRect.height - elH) / 2;
    applyZoomTransform();
  }

  function clampPan() {
    var el = dom.mvContent;
    if (!el) return;
    var body = dom.mvBody;
    var bodyRect = body.getBoundingClientRect();
    var scaledW = el.offsetWidth * zoomState.scale;
    var scaledH = el.offsetHeight * zoomState.scale;
    var bodyW = bodyRect.width;
    var bodyH = bodyRect.height;
    var minPanX, maxPanX, minPanY, maxPanY;
    if (scaledW <= bodyW) {
      minPanX = (bodyW - scaledW) / 2;
      maxPanX = minPanX;
    } else {
      minPanX = bodyW - scaledW;
      maxPanX = 0;
    }
    if (scaledH <= bodyH) {
      minPanY = (bodyH - scaledH) / 2;
      maxPanY = minPanY;
    } else {
      minPanY = bodyH - scaledH;
      maxPanY = 0;
    }
    if (zoomState.panX < minPanX) zoomState.panX = minPanX;
    if (zoomState.panX > maxPanX) zoomState.panX = maxPanX;
    if (zoomState.panY < minPanY) zoomState.panY = minPanY;
    if (zoomState.panY > maxPanY) zoomState.panY = maxPanY;
  }

  function applyZoomTransform() {
    var el = dom.mvContent;
    if (!el) return;
    if (!dom.mvBody.classList.contains('zoom-mode')) return;
    el.style.transform = 'translate(' + zoomState.panX + 'px,' + zoomState.panY + 'px) scale(' + zoomState.scale + ')';
    if (zoomState.scale > 1) {
      dom.mvBody.classList.add('can-pan');
    } else {
      dom.mvBody.classList.remove('can-pan');
    }
  }

  function updateZoomUI() {
    if (dom.mvZoomLevel) {
      dom.mvZoomLevel.textContent = Math.round(zoomState.scale * 100) + '%';
    }
  }

  function zoomAtPoint(newScale, clientX, clientY) {
    newScale = Math.max(zoomState.minScale, Math.min(zoomState.maxScale, newScale));
    if (newScale === zoomState.scale) return;
    var rect = dom.mvBody.getBoundingClientRect();
    var pointX = clientX - rect.left;
    var pointY = clientY - rect.top;
    var ratio = newScale / zoomState.scale;
    zoomState.panX = pointX - ratio * (pointX - zoomState.panX);
    zoomState.panY = pointY - ratio * (pointY - zoomState.panY);
    zoomState.scale = newScale;
    clampPan();
    applyZoomTransform();
    updateZoomUI();
  }

  function zoomCenter(newScale) {
    var rect = dom.mvBody.getBoundingClientRect();
    zoomAtPoint(newScale, rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  function setupZoomEvents() {
    var body = dom.mvBody;
    var content = dom.mvContent;

    body.addEventListener('wheel', function (e) {
      if (dom.mediaViewer.style.display !== 'flex') return;
      if (state.isVideoPreview) return;
      if (e.target.closest('.mv-toolbar')) return;
      e.preventDefault();
      var delta = -e.deltaY;
      var factor = delta > 0 ? 1.1 : 1 / 1.1;
      var newScale = zoomState.scale * factor;
      zoomAtPoint(newScale, e.clientX, e.clientY);
    }, { passive: false });

    body.addEventListener('mousedown', function (e) {
      if (dom.mediaViewer.style.display !== 'flex') return;
      if (state.isVideoPreview) return;
      if (zoomState.scale <= 1) return;
      if (e.button !== 0) return;
      if (e.target.closest('.mv-toolbar') || e.target.closest('.mv-zoom-controls')) return;
      zoomState.isDragging = true;
      zoomState.dragStartX = e.clientX;
      zoomState.dragStartY = e.clientY;
      zoomState.lastPanX = zoomState.panX;
      zoomState.lastPanY = zoomState.panY;
      e.preventDefault();
    });

    document.addEventListener('mousemove', function (e) {
      if (!zoomState.isDragging) return;
      var dx = e.clientX - zoomState.dragStartX;
      var dy = e.clientY - zoomState.dragStartY;
      zoomState.panX = zoomState.lastPanX + dx;
      zoomState.panY = zoomState.lastPanY + dy;
      clampPan();
      applyZoomTransform();
    });

    document.addEventListener('mouseup', function () {
      zoomState.isDragging = false;
    });

    var touchState = {
      startDist: 0,
      startScale: 1,
      startPanX: 0,
      startPanY: 0,
      startMidX: 0,
      startMidY: 0,
      startTouchX: 0,
      startTouchY: 0,
      isPinching: false,
      isPanning: false,
      tapTime: 0
    };

    function getTouchDist(t1, t2) {
      var dx = t1.clientX - t2.clientX;
      var dy = t1.clientY - t2.clientY;
      return Math.sqrt(dx * dx + dy * dy);
    }

    function getTouchMid(t1, t2) {
      return { x: (t1.clientX + t2.clientX) / 2, y: (t1.clientY + t2.clientY) / 2 };
    }

    body.addEventListener('touchstart', function (e) {
      if (dom.mediaViewer.style.display !== 'flex') return;
      if (state.isVideoPreview) return;
      if (e.target.closest('.mv-toolbar') || e.target.closest('.mv-zoom-controls')) return;

      if (e.touches.length === 2) {
        e.preventDefault();
        touchState.isPinching = true;
        touchState.isPanning = false;
        touchState.startDist = getTouchDist(e.touches[0], e.touches[1]);
        touchState.startScale = zoomState.scale;
        touchState.startPanX = zoomState.panX;
        touchState.startPanY = zoomState.panY;
        var mid = getTouchMid(e.touches[0], e.touches[1]);
        touchState.startMidX = mid.x;
        touchState.startMidY = mid.y;
      } else if (e.touches.length === 1 && zoomState.scale > 1) {
        touchState.isPanning = true;
        touchState.isPinching = false;
        touchState.startTouchX = e.touches[0].clientX;
        touchState.startTouchY = e.touches[0].clientY;
        touchState.startPanX = zoomState.panX;
        touchState.startPanY = zoomState.panY;
        e.preventDefault();
      }
    }, { passive: false });

    body.addEventListener('touchmove', function (e) {
      if (dom.mediaViewer.style.display !== 'flex') return;
      if (state.isVideoPreview) return;

      if (touchState.isPinching && e.touches.length === 2) {
        e.preventDefault();
        var dist = getTouchDist(e.touches[0], e.touches[1]);
        var ratio = dist / touchState.startDist;
        var newScale = touchState.startScale * ratio;
        newScale = Math.max(zoomState.minScale, Math.min(zoomState.maxScale, newScale));
        var mid = getTouchMid(e.touches[0], e.touches[1]);
        var rect = body.getBoundingClientRect();
        var midX = mid.x - rect.left;
        var midY = mid.y - rect.top;
        var scaleRatio = newScale / touchState.startScale;
        zoomState.panX = midX - scaleRatio * (touchState.startMidX - rect.left - touchState.startPanX) + (mid.x - touchState.startMidX);
        zoomState.panY = midY - scaleRatio * (touchState.startMidY - rect.top - touchState.startPanY) + (mid.y - touchState.startMidY);
        zoomState.scale = newScale;
        clampPan();
        applyZoomTransform();
        updateZoomUI();
      } else if (touchState.isPanning && e.touches.length === 1 && zoomState.scale > 1) {
        e.preventDefault();
        var dx = e.touches[0].clientX - touchState.startTouchX;
        var dy = e.touches[0].clientY - touchState.startTouchY;
        zoomState.panX = touchState.startPanX + dx;
        zoomState.panY = touchState.startPanY + dy;
        clampPan();
        applyZoomTransform();
      }
    }, { passive: false });

    body.addEventListener('touchend', function (e) {
      if (e.touches.length < 2) {
        touchState.isPinching = false;
      }
      if (e.touches.length === 0) {
        touchState.isPanning = false;
      }
    });

    body.addEventListener('dblclick', function (e) {
      if (dom.mediaViewer.style.display !== 'flex') return;
      if (state.isVideoPreview) return;
      if (e.target.closest('.mv-toolbar') || e.target.closest('.mv-zoom-controls')) return;
      e.preventDefault();
      if (zoomState.scale > 1) {
        resetZoom();
      } else {
        zoomAtPoint(2, e.clientX, e.clientY);
      }
    });

    dom.mvZoomIn.addEventListener('click', function () {
      zoomCenter(zoomState.scale * 1.25);
    });

    dom.mvZoomOut.addEventListener('click', function () {
      zoomCenter(zoomState.scale / 1.25);
    });

    dom.mvZoomReset.addEventListener('click', function () {
      resetZoom();
    });
  }

  function showFileDetail(file) {
    var panel = dom.fileDetail;
    var backdrop = $('detail-backdrop');
    var mainEl = $('main');
    var sidebarEl = $('sidebar');
    panel.style.display = 'flex';
    backdrop.style.display = 'block';
    mainEl.classList.add('detail-blur');
    sidebarEl.classList.add('detail-blur');

    dom.detailName.textContent = file.name;

    var preview = dom.detailPreview;
    preview.innerHTML = '';
    if (canPreview(file)) {
      var img = document.createElement('img');
      img.src = file.path;
      img.onerror = function () { preview.innerHTML = '<span class="dp-icon">' + (TYPE_ICONS[file.type] || '📁') + '</span>'; };
      preview.appendChild(img);
    } else if (file.type === 'video') {
      var vCover = getVideoCover(file.id);
      if (vCover) {
        var vImg = document.createElement('img');
        vImg.src = vCover;
        vImg.onerror = function () { preview.innerHTML = '<span class="dp-icon">' + (TYPE_ICONS[file.type] || '📁') + '</span>'; };
        preview.appendChild(vImg);
      } else {
        preview.innerHTML = '<span class="dp-icon">' + (TYPE_ICONS[file.type] || '📁') + '</span>';
      }
    } else if (file.type === 'book') {
      var nCover = getBookCover(file.id);
      if (nCover) {
        var nImg = document.createElement('img');
        nImg.src = nCover;
        nImg.onerror = function () { preview.innerHTML = '<span class="dp-icon">' + (TYPE_ICONS[file.type] || '📁') + '</span>'; };
        preview.appendChild(nImg);
      } else {
        preview.innerHTML = '<span class="dp-icon">' + (TYPE_ICONS[file.type] || '📁') + '</span>';
      }
    } else if (file.type === 'app') {
      var aCover = getAppCover(file.id);
      if (aCover) {
        var aImg = document.createElement('img');
        aImg.src = aCover;
        aImg.onerror = function () { preview.innerHTML = '<span class="dp-icon">' + (TYPE_ICONS[file.type] || '📁') + '</span>'; };
        preview.appendChild(aImg);
      } else {
        var dpIcon = document.createElement('span');
        dpIcon.className = 'dp-icon';
        dpIcon.textContent = TYPE_ICONS[file.type] || '📁';
        preview.appendChild(dpIcon);
        extractExeIcon(file).then(function (url) {
          if (url && preview) {
            dpIcon.style.display = 'none';
            var exeImg = document.createElement('img');
            exeImg.src = url;
            exeImg.onerror = function () { dpIcon.style.display = ''; exeImg.remove(); };
            preview.insertBefore(exeImg, preview.firstChild);
          }
        });
      }
    } else if (file.type === 'game') {
      var gCover = getGameCover(file.id);
      if (gCover) {
        var gImg = document.createElement('img');
        gImg.src = gCover;
        gImg.onerror = function () { preview.innerHTML = '<span class="dp-icon">' + (TYPE_ICONS[file.type] || '📁') + '</span>'; };
        preview.appendChild(gImg);
      } else {
        var dpIcon = document.createElement('span');
        dpIcon.className = 'dp-icon';
        dpIcon.textContent = TYPE_ICONS[file.type] || '📁';
        preview.appendChild(dpIcon);
        extractExeIcon(file).then(function (url) {
          if (url && preview) {
            dpIcon.style.display = 'none';
            var exeImg = document.createElement('img');
            exeImg.src = url;
            exeImg.onerror = function () { dpIcon.style.display = ''; exeImg.remove(); };
            preview.insertBefore(exeImg, preview.firstChild);
          }
        });
      }
    } else {
      preview.innerHTML = '<span class="dp-icon">' + (TYPE_ICONS[file.type] || '📁') + '</span>';
    }

    var info = dom.detailInfo;
    var rows = [
      ['文件名', file.name],
      ['类型', TYPE_NAMES[file.type] || '其他'],
      ['大小', formatSize(file.size)],
      ['扩展名', file.ext],
      ['修改日期', file.modified || '未知'],
      ['路径', file.folder],
      ['收藏', state.favorites[file.id] ? '⭐ 已收藏' : '未收藏']
    ];
    var fileTags = getFileTags(file.id);
    if (fileTags.length > 0) {
      rows.push(['标签', fileTags.map(function (t) { return '<span class="file-tag-small">' + escHtml(t) + '</span>'; }).join(' ')]);
    }
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var isTagRow = rows[i][0] === '标签';
      html += '<div class="di-row"><span class="di-label">' + escHtml(rows[i][0]) + '</span><span class="di-value">' + (isTagRow ? rows[i][1] : escHtml(rows[i][1])) + '</span></div>';
    }
    info.innerHTML = html;

    var actions = dom.detailActions;
    actions.innerHTML = '';

    var favBtn = document.createElement('button');
    favBtn.className = 'da-btn';
    favBtn.textContent = state.favorites[file.id] ? '☆ 取消收藏' : '⭐ 收藏';
    favBtn.addEventListener('click', function () {
      toggleFavorite(file.id);
      showFileDetail(file);
    });
    actions.appendChild(favBtn);

    if (file.type === 'app') {
      var launchBtn = document.createElement('button');
      launchBtn.className = 'da-btn primary';
      launchBtn.textContent = '🚀 启动';
      launchBtn.addEventListener('click', function () {
        launchBtn.textContent = '⏳ 启动中...';
        launchBtn.disabled = true;
        fetch('/launch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: file.path })
        }).then(function (res) { return res.json(); })
          .then(function (data) {
            if (data.ok) {
              toast('已启动 ' + file.name, 'success');
            } else {
              toast('启动失败: ' + (data.error || '未知错误'), 'error');
            }
            launchBtn.textContent = '🚀 启动';
            launchBtn.disabled = false;
          }).catch(function () {
            toast('无法连接到服务器，请确认服务已启动', 'error');
            launchBtn.textContent = '🚀 启动';
            launchBtn.disabled = false;
          });
      });
      actions.appendChild(launchBtn);
    }

    if (file.type === 'video' || isImageType(file.type)) {
      var viewBtn = document.createElement('button');
      viewBtn.className = 'da-btn primary';
      viewBtn.textContent = '▶ 预览';
      viewBtn.addEventListener('click', function () {
        closeFileDetail();
        openMediaViewer([file], 0, file.type);
      });
      actions.appendChild(viewBtn);
    }

    if (file.type === 'video') {
      var genPrevBtn = document.createElement('button');
      genPrevBtn.className = 'da-btn';
      genPrevBtn.textContent = '🖼️ 生成预览图';
      genPrevBtn.addEventListener('click', function () {
        closeFileDetail();
        openVideoPreviewModal(file.id);
      });
      actions.appendChild(genPrevBtn);
    }

    if (file.type === 'book') {
      var openBookBtn = document.createElement('button');
      openBookBtn.className = 'da-btn primary';
      openBookBtn.textContent = '📖 阅读';
      openBookBtn.addEventListener('click', function () {
        closeFileDetail();
        openBookReader(file);
      });
      actions.appendChild(openBookBtn);

      var coverBtn = document.createElement('button');
      coverBtn.className = 'da-btn';
      coverBtn.textContent = '🎨 ' + (getBookCover(file.id) ? '更换封面' : '设置封面');
      coverBtn.addEventListener('click', function () {
        closeFileDetail();
        showCoverPicker(file.id);
      });
      actions.appendChild(coverBtn);
    }

    if (file.type === 'app') {
      var appCoverBtn = document.createElement('button');
      appCoverBtn.className = 'da-btn';
      appCoverBtn.textContent = '🎨 ' + (getAppCover(file.id) ? '更换预览图' : '设置预览图');
      appCoverBtn.addEventListener('click', function () {
        closeFileDetail();
        showAppCoverPicker(file.id);
      });
      actions.appendChild(appCoverBtn);
    }

    if (file.type === 'game') {
      var gameCoverBtn = document.createElement('button');
      gameCoverBtn.className = 'da-btn';
      gameCoverBtn.textContent = '🎨 ' + (getGameCover(file.id) ? '更换预览图' : '设置预览图');
      gameCoverBtn.addEventListener('click', function () {
        closeFileDetail();
        showGameCoverPicker(file.id);
      });
      actions.appendChild(gameCoverBtn);
    }

    var copyBtn = document.createElement('button');
    copyBtn.className = 'da-btn';
    copyBtn.textContent = '📋 复制路径';
    copyBtn.addEventListener('click', function () {
      copyToClipboard(file.path);
    });
    actions.appendChild(copyBtn);

    var tagBtn = document.createElement('button');
    tagBtn.className = 'da-btn';
    var tags = getFileTags(file.id);
    tagBtn.textContent = tags.length > 0 ? '🏷️ 标签 (' + tags.length + ')' : '🏷️ 添加标签';
    tagBtn.addEventListener('click', function () {
      closeFileDetail();
      showTagModal(file.id);
    });
    actions.appendChild(tagBtn);
  }

  function closeFileDetail() {
    dom.fileDetail.style.display = 'none';
    var backdrop = $('detail-backdrop');
    backdrop.style.display = 'none';
    var mainEl = $('main');
    mainEl.classList.remove('detail-blur');
    var sidebarEl = $('sidebar');
    sidebarEl.classList.remove('detail-blur');
  }

  function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast('路径已复制到剪贴板', 'success');
      });
    } else {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('路径已复制到剪贴板', 'success'); }
      catch (e) { toast('复制失败，请手动复制', 'error'); }
      document.body.removeChild(ta);
    }
  }

  function closeSidebar() {
    dom.sidebar.classList.remove('open');
    dom.sidebarMask.classList.remove('show');
  }

  function setupEvents() {
    dom.menuToggle.addEventListener('click', function () {
      dom.sidebar.classList.add('open');
      dom.sidebarMask.classList.add('show');
    });
    dom.sidebarClose.addEventListener('click', closeSidebar);
    dom.sidebarMask.addEventListener('click', closeSidebar);

    $$('.nav-item').forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.preventDefault();
        var view = this.getAttribute('data-view');
        state.currentFolder = '';
        state.searchQuery = '';
        dom.searchInput.value = '';
        dom.searchClear.style.display = 'none';
        if (view === 'explanation') {
          explanationState.currentFile = null;
          explanationState.content = '';
        }
        setActiveView(view);
        renderContent();
        closeSidebar();
      });
    });

    dom.searchInput.addEventListener('input', function () {
      state.searchQuery = this.value.trim();
      dom.searchClear.style.display = this.value ? 'block' : 'none';
      if (state.currentView === 'home' || state.currentView === 'stats') {
        setActiveView('all');
      }
      renderContent();
    });

    dom.searchClear.addEventListener('click', function () {
      dom.searchInput.value = '';
      state.searchQuery = '';
      this.style.display = 'none';
      renderContent();
    });

    dom.btnGrid.addEventListener('click', function () {
      state.viewMode = 'grid';
      dom.btnGrid.classList.add('active');
      dom.btnList.classList.remove('active');
      renderContent();
    });

    dom.btnList.addEventListener('click', function () {
      state.viewMode = 'list';
      dom.btnList.classList.add('active');
      dom.btnGrid.classList.remove('active');
      renderContent();
    });

    dom.sortSelect.addEventListener('change', function () {
      state.sortBy = this.value;
      renderContent();
    });

    dom.sortOrder.addEventListener('click', function () {
      state.sortOrder = state.sortOrder === 'asc' ? 'desc' : 'asc';
      this.textContent = state.sortOrder === 'asc' ? '↑' : '↓';
      this.title = state.sortOrder === 'asc' ? '升序' : '降序';
      renderContent();
    });

    dom.batchToggle.addEventListener('click', toggleBatchMode);

    dom.selectAll.addEventListener('change', function () {
      var files = getFilteredFiles();
      if (this.checked) {
        for (var i = 0; i < files.length; i++) {
          state.selectedFiles[files[i].id] = true;
        }
      } else {
        state.selectedFiles = {};
      }
      renderBatchBar();
      renderContent();
    });

    dom.batchFav.addEventListener('click', function () {
      var ids = Object.keys(state.selectedFiles);
      for (var i = 0; i < ids.length; i++) {
        state.favorites[ids[i]] = true;
      }
      saveFavorites();
      renderBadges();
      toast('已批量收藏 ' + ids.length + ' 个文件', 'success');
      toggleBatchMode();
    });

    dom.batchUnfav.addEventListener('click', function () {
      var ids = Object.keys(state.selectedFiles);
      for (var i = 0; i < ids.length; i++) {
        delete state.favorites[ids[i]];
      }
      saveFavorites();
      renderBadges();
      toast('已取消收藏 ' + ids.length + ' 个文件', 'success');
      toggleBatchMode();
    });

    dom.batchRename.addEventListener('click', function () {
      var ids = Object.keys(state.selectedFiles);
      if (ids.length === 0) { toast('请先选择文件', 'info'); return; }
      var files = [];
      for (var i = 0; i < ids.length; i++) {
        var f = findFileById(ids[i]);
        if (f) files.push(f);
      }
      if (files.length === 0) return;
      openRenameDialog(files);
    });

    dom.batchCopy.addEventListener('click', function () {
      var ids = Object.keys(state.selectedFiles);
      var paths = [];
      for (var i = 0; i < ids.length; i++) {
        var f = findFileById(ids[i]);
        if (f) paths.push(f.path);
      }
      copyToClipboard(paths.join('\n'));
    });

    dom.batchExport.addEventListener('click', openExportModal);
    dom.exportClose.addEventListener('click', closeExportModal);
    dom.exportResultClose.addEventListener('click', closeExportModal);
    dom.exportOverlay.addEventListener('click', closeExportModal);

    dom.batchCancel.addEventListener('click', toggleBatchMode);

    dom.mvClose.addEventListener('click', closeMediaViewer);
    dom.mvPrev.addEventListener('click', function () { navigateMedia(-1); });
    dom.mvNext.addEventListener('click', function () { navigateMedia(1); });
    dom.mediaViewer.querySelector('.mv-overlay').addEventListener('click', closeMediaViewer);

    dom.detailClose.addEventListener('click', closeFileDetail);

    $('detail-backdrop').addEventListener('click', closeFileDetail);

    document.addEventListener('keydown', function (e) {
      if (dom.mediaViewer.style.display === 'flex') {
        if (e.key === 'Escape') closeMediaViewer();
        if (e.key === 'ArrowLeft') navigateMedia(-1);
        if (e.key === 'ArrowRight') navigateMedia(1);
        if (!state.isVideoPreview) {
          if (e.key === '+' || e.key === '=') {
            e.preventDefault();
            zoomCenter(zoomState.scale * 1.25);
          }
          if (e.key === '-' || e.key === '_') {
            e.preventDefault();
            zoomCenter(zoomState.scale / 1.25);
          }
          if (e.key === '0') {
            e.preventDefault();
            resetZoom();
          }
        }
        return;
      }
      if (dom.fileDetail.style.display === 'flex') {
        if (e.key === 'Escape') closeFileDetail();
        return;
      }
      if ($('settings-modal').style.display === 'flex') {
        if (e.key === 'Escape') closeSettingsModal();
        return;
      }
      if ($('gradient-modal').style.display !== 'none') {
        if (e.key === 'Escape') closeGradientSettings();
        return;
      }
      if (immState.open) {
        if (e.key === 'Escape') closeImmersive();
        if (e.key === 'ArrowLeft') immGoPrev();
        if (e.key === 'ArrowRight') immGoNext();
        if (e.key === ' ') {
          e.preventDefault();
          immDom.play.click();
        }
        return;
      }
    });

    var touchStartX = 0;
    var touchStartTime = 0;
    dom.mediaViewer.addEventListener('touchstart', function (e) {
      if (e.touches.length === 1) {
        touchStartX = e.changedTouches[0].screenX;
        touchStartTime = Date.now();
      }
    });
    dom.mediaViewer.addEventListener('touchend', function (e) {
      if (zoomState.scale > 1) return;
      var diff = e.changedTouches[0].screenX - touchStartX;
      var elapsed = Date.now() - touchStartTime;
      if (Math.abs(diff) > 50 && elapsed < 500) {
        navigateMedia(diff > 0 ? -1 : 1);
      }
    });
  }

  /* ============ BEAUTIFY SETTINGS ============ */
  var BEAUTIFY_KEY = 'resbox_beautify';

  var LINE_PRESETS = [
    '#30363d', '#21262d', '#58a6ff', '#f0f6fc', '#8b949e',
    '#c9d1d9', '#484f58', '#0d1117', '#da3633', '#3fb950',
    '#d29922', '#a371f7', '#f778ba', '#79c0ff', '#56d364',
    '#e3b341'
  ];

  var LINE_DEFAULTS = {
    border: '#30363d',
    divider: '#21262d',
    accent: '#58a6ff'
  };

  var beautifyDefaults = {
    mode: 'split',
    sidebar: { color: '#161b22', image: '' },
    topbar: { color: '#161b22', image: '' },
    main: { color: '#0d1117', image: '' },
    detail: { color: '#161b22', image: '' },
    unified: { color: '#0d1117', image: '' },
    lines: {
      border: LINE_DEFAULTS.border,
      divider: LINE_DEFAULTS.divider,
      accent: LINE_DEFAULTS.accent
    },
    linesUnified: {
      border: LINE_DEFAULTS.border,
      divider: LINE_DEFAULTS.divider,
      accent: LINE_DEFAULTS.accent
    }
  };

  var beautifyState = JSON.parse(JSON.stringify(beautifyDefaults));

  function loadBeautifySettings() {
    try {
      var saved = JSON.parse(localStorage.getItem(BEAUTIFY_KEY) || 'null');
      if (saved) {
        beautifyState = Object.assign({}, beautifyDefaults, saved);
        beautifyState.sidebar = Object.assign({}, beautifyDefaults.sidebar, saved.sidebar || {});
        beautifyState.topbar = Object.assign({}, beautifyDefaults.topbar, saved.topbar || {});
        beautifyState.main = Object.assign({}, beautifyDefaults.main, saved.main || {});
        beautifyState.detail = Object.assign({}, beautifyDefaults.detail, saved.detail || {});
        beautifyState.unified = Object.assign({}, beautifyDefaults.unified, saved.unified || {});
        beautifyState.lines = Object.assign({}, beautifyDefaults.lines, saved.lines || {});
        beautifyState.linesUnified = Object.assign({}, beautifyDefaults.linesUnified, saved.linesUnified || {});
      }
    } catch (e) {
      beautifyState = JSON.parse(JSON.stringify(beautifyDefaults));
    }
  }

  function saveBeautifySettings() {
    try { localStorage.setItem(BEAUTIFY_KEY, JSON.stringify(beautifyState)); } catch (e) {}
  }

  function applyBeautify() {
    var sidebar = dom.sidebar;
    var topbar = dom.topbar || $('topbar');
    var main = dom.content;
    var mainWrap = dom.mainWrap || $('main');
    var detail = $('file-detail');

    sidebar.style.removeProperty('background');
    sidebar.style.removeProperty('border-right-color');
    sidebar.classList.remove('beautify-active');

    topbar.style.removeProperty('background');
    topbar.style.removeProperty('border-bottom-color');
    topbar.classList.remove('beautify-active');

    mainWrap.style.removeProperty('background');
    mainWrap.classList.remove('beautify-active');

    main.style.removeProperty('background');
    main.classList.remove('beautify-active');

    if (detail) {
      detail.style.removeProperty('background');
      detail.classList.remove('beautify-active');
    }

    document.body.style.removeProperty('background');
    document.body.style.removeProperty('background-size');
    document.body.style.removeProperty('background-position');
    document.body.style.removeProperty('background-repeat');
    document.body.classList.remove('beautify-active');

    if (beautifyState.mode === 'unified') {
      var uColor = beautifyState.unified.color;
      var uImage = beautifyState.unified.image;

      sidebar.style.background = 'transparent';
      topbar.style.background = 'transparent';
      mainWrap.style.background = 'transparent';
      if (detail) {
        detail.style.background = 'rgba(0,0,0,0.45)';
        detail.classList.add('beautify-active');
      }

      document.body.style.background = uImage ? 'url(' + uImage + ')' : uColor;
      document.body.style.backgroundSize = uImage ? 'cover' : '';
      document.body.style.backgroundPosition = uImage ? 'center' : '';
      document.body.style.backgroundRepeat = uImage ? 'no-repeat' : '';
      document.body.classList.add('beautify-active');
    } else {
      var sColor = beautifyState.sidebar.color;
      var sImage = beautifyState.sidebar.image;
      if (sImage) {
        sidebar.style.background = 'url(' + sImage + ')';
        sidebar.style.backgroundSize = 'cover';
        sidebar.style.backgroundPosition = 'center';
      } else if (sColor) {
        sidebar.style.background = sColor;
      }

      var tColor = beautifyState.topbar.color;
      var tImage = beautifyState.topbar.image;
      if (tImage) {
        topbar.style.background = 'url(' + tImage + ')';
        topbar.style.backgroundSize = 'cover';
        topbar.style.backgroundPosition = 'center';
      } else if (tColor) {
        topbar.style.background = tColor;
      }

      var mColor = beautifyState.main.color;
      var mImage = beautifyState.main.image;
      if (mImage) {
        mainWrap.style.background = 'url(' + mImage + ')';
        mainWrap.style.backgroundSize = 'cover';
        mainWrap.style.backgroundPosition = 'center';
      } else if (mColor) {
        mainWrap.style.background = mColor;
      }

      if (detail) {
        var dColor = beautifyState.detail.color;
        var dImage = beautifyState.detail.image;
        if (dImage) {
          detail.style.background = 'url(' + dImage + ')';
          detail.style.backgroundSize = 'cover';
          detail.style.backgroundPosition = 'center';
        } else if (dColor) {
          detail.style.background = dColor;
        }
      }
    }

    var linesSrc = beautifyState.mode === 'unified' ? beautifyState.linesUnified : beautifyState.lines;
    var root = document.documentElement;
    root.style.setProperty('--border', linesSrc.border);
    root.style.setProperty('--divider-color', linesSrc.divider);
    root.style.setProperty('--accent-line', linesSrc.accent);
  }

  function openSettingsModal() {
    var overlay = $('settings-overlay');
    var modal = $('settings-modal');
    overlay.style.display = 'block';
    modal.style.display = 'flex';
    syncSettingsUI();
  }

  function closeSettingsModal() {
    var overlay = $('settings-overlay');
    var modal = $('settings-modal');
    overlay.style.display = 'none';
    modal.style.display = 'none';
  }

  function syncSettingsUI() {
    var st = beautifyState;
    var tabs = document.querySelectorAll('.settings-tab');
    tabs.forEach(function (tab) {
      tab.classList.toggle('active', tab.getAttribute('data-mode') === st.mode);
    });
    $('settings-split').style.display = st.mode === 'split' ? 'block' : 'none';
    $('settings-unified').style.display = st.mode === 'unified' ? 'block' : 'none';

    $('bg-sidebar-color').value = st.sidebar.color;
    $('bg-sidebar-hex').textContent = st.sidebar.color;
    setImgPreview('bg-sidebar-preview', 'bg-sidebar-img-preview', st.sidebar.image);

    $('bg-topbar-color').value = st.topbar.color;
    $('bg-topbar-hex').textContent = st.topbar.color;
    setImgPreview('bg-topbar-preview', 'bg-topbar-img-preview', st.topbar.image);

    $('bg-main-color').value = st.main.color;
    $('bg-main-hex').textContent = st.main.color;
    setImgPreview('bg-main-preview', 'bg-main-img-preview', st.main.image);

    $('bg-detail-color').value = st.detail.color;
    $('bg-detail-hex').textContent = st.detail.color;
    setImgPreview('bg-detail-preview', 'bg-detail-img-preview', st.detail.image);

    $('bg-unified-color').value = st.unified.color;
    $('bg-unified-hex').textContent = st.unified.color;
    setImgPreview('bg-unified-preview', 'bg-unified-img-preview', st.unified.image);

    syncLineUI('border', false, st.lines.border);
    syncLineUI('divider', false, st.lines.divider);
    syncLineUI('accent', false, st.lines.accent);
    syncLineUI('border', true, st.linesUnified.border);
    syncLineUI('divider', true, st.linesUnified.divider);
    syncLineUI('accent', true, st.linesUnified.accent);
  }

  function syncLineUI(type, isUnified, value) {
    var idSuffix = isUnified ? '-u' : '';
    var colorEl = $('line-' + type + '-color' + idSuffix);
    var hexEl = $('line-' + type + '-hex' + idSuffix);
    if (colorEl) colorEl.value = value;
    if (hexEl) hexEl.textContent = value;
    var presetContainer = $('line-' + type + '-presets' + idSuffix);
    if (presetContainer) {
      var swatches = presetContainer.querySelectorAll('.settings-preset-swatch');
      swatches.forEach(function (sw) {
        sw.classList.toggle('active', sw.getAttribute('data-color') === value);
      });
    }
  }

  function setImgPreview(containerId, imgId, src) {
    var container = $(containerId);
    var img = $(imgId);
    if (src) {
      img.src = src;
      container.style.display = 'block';
    } else {
      img.src = '';
      container.style.display = 'none';
    }
  }

  function pickImageForTarget(targetKey) {
    var images = state.files.filter(function (f) {
      return f.type === 'image' || f.type === 'gif';
    });
    if (images.length === 0) {
      toast('没有可用的图片文件', 'error');
      return;
    }

    var overlay = document.createElement('div');
    overlay.className = 'cp-overlay';
    overlay.style.zIndex = '450';

    var dialog = document.createElement('div');
    dialog.className = 'cp-dialog';
    dialog.style.zIndex = '451';

    function closePicker() {
      if (overlay.parentNode) document.body.removeChild(overlay);
      if (dialog.parentNode) document.body.removeChild(dialog);
    }

    overlay.addEventListener('click', closePicker);

    var header = document.createElement('div');
    header.className = 'cp-header';
    header.innerHTML = '<span>选择背景图片</span>';
    var closeBtn = document.createElement('button');
    closeBtn.className = 'icon-btn';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', closePicker);
    header.appendChild(closeBtn);
    dialog.appendChild(header);

    var grid = document.createElement('div');
    grid.className = 'cp-grid';

    for (var i = 0; i < images.length; i++) {
      var item = document.createElement('div');
      item.className = 'cp-item';
      item.style.backgroundImage = 'url(' + encodeURI(images[i].path) + ')';
      item.setAttribute('title', images[i].name);

      var label = document.createElement('div');
      label.className = 'cp-item-label';
      label.textContent = images[i].name;
      item.appendChild(label);

      (function (imagePath) {
        item.addEventListener('click', function () {
          beautifyState[targetKey].image = imagePath;
          syncSettingsUI();
          closePicker();
          applyBeautify();
          saveBeautifySettings();
        });
      })(images[i].path);

      grid.appendChild(item);
    }

    dialog.appendChild(grid);
    document.body.appendChild(overlay);
    document.body.appendChild(dialog);
  }

  function setupBeautifyEvents() {
    $('nav-settings').addEventListener('click', function (e) {
      e.preventDefault();
      openSettingsModal();
      closeSidebar();
    });

    $('settings-close').addEventListener('click', closeSettingsModal);
    $('settings-overlay').addEventListener('click', closeSettingsModal);

    var tabs = document.querySelectorAll('.settings-tab');
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        beautifyState.mode = this.getAttribute('data-mode');
        syncSettingsUI();
        applyBeautify();
      });
    });

    setupColorInput('bg-sidebar-color', 'bg-sidebar-hex', 'sidebar');
    setupColorInput('bg-topbar-color', 'bg-topbar-hex', 'topbar');
    setupColorInput('bg-main-color', 'bg-main-hex', 'main');
    setupColorInput('bg-detail-color', 'bg-detail-hex', 'detail');
    setupColorInput('bg-unified-color', 'bg-unified-hex', 'unified');

    $('bg-sidebar-img-btn').addEventListener('click', function () { pickImageForTarget('sidebar'); });
    $('bg-topbar-img-btn').addEventListener('click', function () { pickImageForTarget('topbar'); });
    $('bg-main-img-btn').addEventListener('click', function () { pickImageForTarget('main'); });
    $('bg-detail-img-btn').addEventListener('click', function () { pickImageForTarget('detail'); });
    $('bg-unified-img-btn').addEventListener('click', function () { pickImageForTarget('unified'); });

    $('bg-sidebar-clear').addEventListener('click', function () {
      beautifyState.sidebar.image = '';
      syncSettingsUI();
      applyBeautify();
      saveBeautifySettings();
    });
    $('bg-topbar-clear').addEventListener('click', function () {
      beautifyState.topbar.image = '';
      syncSettingsUI();
      applyBeautify();
      saveBeautifySettings();
    });
    $('bg-main-clear').addEventListener('click', function () {
      beautifyState.main.image = '';
      syncSettingsUI();
      applyBeautify();
      saveBeautifySettings();
    });
    $('bg-detail-clear').addEventListener('click', function () {
      beautifyState.detail.image = '';
      syncSettingsUI();
      applyBeautify();
      saveBeautifySettings();
    });
    $('bg-unified-clear').addEventListener('click', function () {
      beautifyState.unified.image = '';
      syncSettingsUI();
      applyBeautify();
      saveBeautifySettings();
    });

    $('settings-apply').addEventListener('click', function () {
      saveBeautifySettings();
      applyBeautify();
      toast('美化设置已应用', 'success');
      closeSettingsModal();
    });

    $('settings-reset').addEventListener('click', function () {
      beautifyState = JSON.parse(JSON.stringify(beautifyDefaults));
      saveBeautifySettings();
      applyBeautify();
      syncSettingsUI();
      toast('已恢复默认设置', 'success');
    });

    $('clear-thumb-cache').addEventListener('click', function () {
      clearThumbCache(function () {
        state.videoCovers = {};
        saveVideoCovers();
        toast('缩略图缓存已清除', 'success');
      });
    });

    setupLineColorControls('border', false, 'lines');
    setupLineColorControls('divider', false, 'lines');
    setupLineColorControls('accent', false, 'lines');
    setupLineColorControls('border', true, 'linesUnified');
    setupLineColorControls('divider', true, 'linesUnified');
    setupLineColorControls('accent', true, 'linesUnified');
  }

  function setupLineColorControls(type, isUnified, stateKey) {
    var idSuffix = isUnified ? '-u' : '';
    var colorId = 'line-' + type + '-color' + idSuffix;
    var hexId = 'line-' + type + '-hex' + idSuffix;
    var resetId = 'line-' + type + '-reset' + idSuffix;
    var presetsId = 'line-' + type + '-presets' + idSuffix;
    var propKey = type;

    var colorInput = $(colorId);
    var hexLabel = $(hexId);
    colorInput.addEventListener('input', function () {
      hexLabel.textContent = this.value;
      beautifyState[stateKey][propKey] = this.value;
      applyBeautify();
    });
    colorInput.addEventListener('change', function () {
      saveBeautifySettings();
    });

    $(resetId).addEventListener('click', function () {
      var def = LINE_DEFAULTS[propKey];
      beautifyState[stateKey][propKey] = def;
      colorInput.value = def;
      hexLabel.textContent = def;
      applyBeautify();
      saveBeautifySettings();
      syncLineUI(type, isUnified, def);
    });

    var presetContainer = $(presetsId);
    presetContainer.innerHTML = '';
    LINE_PRESETS.forEach(function (c) {
      var swatch = document.createElement('div');
      swatch.className = 'settings-preset-swatch';
      swatch.style.backgroundColor = c;
      swatch.setAttribute('data-color', c);
      swatch.title = c;
      if (beautifyState[stateKey][propKey] === c) swatch.classList.add('active');
      swatch.addEventListener('click', function () {
        beautifyState[stateKey][propKey] = c;
        colorInput.value = c;
        hexLabel.textContent = c;
        applyBeautify();
        saveBeautifySettings();
        syncLineUI(type, isUnified, c);
      });
      presetContainer.appendChild(swatch);
    });
  }

  function setupColorInput(colorId, hexId, targetKey) {
    var colorInput = $(colorId);
    var hexLabel = $(hexId);
    colorInput.addEventListener('input', function () {
      hexLabel.textContent = this.value;
      beautifyState[targetKey].color = this.value;
      applyBeautify();
    });
    colorInput.addEventListener('change', function () {
      saveBeautifySettings();
    });
  }

  /* ============ ADD FILE MODAL ============ */
  var addState = {
    targetFolder: '',
    pendingFiles: [],
    uploading: false
  };

  function openAddModal() {
    var overlay = $('add-overlay');
    var modal = $('add-modal');
    overlay.style.display = 'block';
    modal.style.display = 'flex';
    addState.targetFolder = '';
    addState.pendingFiles = [];
    addState.uploading = false;
    $('add-folder-input').value = '';
    $('add-file-items').innerHTML = '';
    $('add-file-list').style.display = 'none';
    $('add-folder-picker').style.display = 'none';
    $('add-progress').style.display = 'none';
    $('add-submit').disabled = true;
    loadFolderTree();
  }

  function closeAddModal() {
    var overlay = $('add-overlay');
    var modal = $('add-modal');
    overlay.style.display = 'none';
    modal.style.display = 'none';
    addState.pendingFiles = [];
    addState.uploading = false;
  }

  function loadFolderTree() {
    fetch('/api/folder-tree')
      .then(function (res) { return res.json(); })
      .then(function (tree) {
        var container = $('add-folder-tree');
        container.innerHTML = '';
        renderFolderTreeNode(container, tree, 0);
      })
      .catch(function () {
        toast('加载文件夹列表失败', 'error');
      });
  }

  function renderFolderTreeNode(container, node, depth) {
    if (depth > 0 || node.path !== '') {
      var item = document.createElement('div');
      item.className = 'add-folder-item';
      item.style.paddingLeft = (8 + depth * 16) + 'px';
      var icon = document.createElement('span');
      icon.className = 'add-folder-item-icon';
      icon.textContent = '📁';
      var name = document.createElement('span');
      name.className = 'add-folder-item-name';
      name.textContent = node.name;
      var count = document.createElement('span');
      count.className = 'add-folder-item-count';
      var dirCount = node.children ? node.children.length : 0;
      count.textContent = dirCount > 0 ? dirCount + ' 个子文件夹' : '';
      item.appendChild(icon);
      item.appendChild(name);
      if (dirCount > 0) item.appendChild(count);
      item.setAttribute('data-path', node.path);
      item.addEventListener('click', function () {
        $$('.add-folder-item.active').forEach(function (el) { el.classList.remove('active'); });
        item.classList.add('active');
        addState.targetFolder = node.path;
        $('add-folder-input').value = node.path || '根目录';
        $('add-folder-picker').style.display = 'none';
        updateAddSubmitState();
      });
      container.appendChild(item);
    }
    if (node.children) {
      for (var i = 0; i < node.children.length; i++) {
        renderFolderTreeNode(container, node.children[i], depth + (node.path !== '' ? 1 : 0));
      }
    }
  }

  function updateAddSubmitState() {
    $('add-submit').disabled = !(addState.targetFolder !== '' && addState.pendingFiles.length > 0 && !addState.uploading);
  }

  function addFileToList(file) {
    addState.pendingFiles.push(file);
    var container = $('add-file-items');
    var ext = file.name.split('.').pop().toLowerCase();
    var iconMap = { mp4:'🎬', avi:'🎬', mkv:'🎬', jpg:'🖼️', jpeg:'🖼️', png:'🖼️', gif:'✨', mp3:'🎵', wav:'🎵', zip:'📦', rar:'📦', exe:'📱', txt:'📄', md:'📄' };
    var item = document.createElement('div');
    item.className = 'add-file-item';
    var iconEl = document.createElement('span');
    iconEl.className = 'add-file-item-icon';
    iconEl.textContent = iconMap[ext] || '📄';
    var nameEl = document.createElement('span');
    nameEl.className = 'add-file-item-name';
    nameEl.textContent = file.name;
    var sizeEl = document.createElement('span');
    sizeEl.className = 'add-file-item-size';
    sizeEl.textContent = formatSize(file.size);
    var removeBtn = document.createElement('button');
    removeBtn.className = 'add-file-item-remove';
    removeBtn.textContent = '✕';
    removeBtn.addEventListener('click', function () {
      var idx = addState.pendingFiles.indexOf(file);
      if (idx !== -1) addState.pendingFiles.splice(idx, 1);
      item.remove();
      if (addState.pendingFiles.length === 0) {
        $('add-file-list').style.display = 'none';
      }
      updateAddSubmitState();
    });
    item.appendChild(iconEl);
    item.appendChild(nameEl);
    item.appendChild(sizeEl);
    item.appendChild(removeBtn);
    container.appendChild(item);
    $('add-file-list').style.display = 'block';
    updateAddSubmitState();
  }

  function uploadFiles() {
    if (addState.pendingFiles.length === 0 || !addState.targetFolder) return;
    addState.uploading = true;
    updateAddSubmitState();
    var progress = $('add-progress');
    var fill = $('add-progress-fill');
    var text = $('add-progress-text');
    progress.style.display = 'block';
    var total = addState.pendingFiles.length;
    var done = 0;
    var errors = [];
    var uploadedRawFiles = [];
    var files = addState.pendingFiles.slice();
    addState.pendingFiles = [];

    function uploadNext() {
      if (done >= total) {
        addState.uploading = false;
        fill.style.width = '100%';
        text.textContent = '完成';
        if (errors.length > 0) {
          toast('部分文件上传失败: ' + errors.join(', '), 'error');
        } else {
          toast('成功添加 ' + total + ' 个文件', 'success');
        }
        setTimeout(function () {
          closeAddModal();
          for (var i = 0; i < uploadedRawFiles.length; i++) {
            window.__FILELIST__.files.push(uploadedRawFiles[i]);
          }
          processData(window.__FILELIST__.files);
          renderBadges();
          renderFolderTree();
          renderContent();
        }, 600);
        return;
      }
      var file = files[done];
      var formData = new FormData();
      formData.append('dir', addState.targetFolder);
      formData.append('file', file, file.name);
      var pct = Math.round(((done) / total) * 100);
      fill.style.width = pct + '%';
      text.textContent = (done + 1) + '/' + total + ' - ' + file.name;
      fetch('/upload', { method: 'POST', body: formData })
        .then(function (res) { return res.json(); })
        .then(function (data) {
          if (!data.ok) {
            errors.push(file.name);
          } else {
            var now = new Date();
            var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
            var dateStr = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
            var ext = file.name.lastIndexOf('.') !== -1 ? file.name.substring(file.name.lastIndexOf('.')) : '';
            uploadedRawFiles.push({
              path: addState.targetFolder + '/' + file.name,
              name: file.name,
              ext: ext,
              size: file.size,
              modified: dateStr
            });
          }
          done++;
          uploadNext();
        })
        .catch(function () {
          errors.push(file.name);
          done++;
          uploadNext();
        });
    }
    uploadNext();
  }

  function setupAddModal() {
    $('btn-add').addEventListener('click', openAddModal);
    $('add-close').addEventListener('click', closeAddModal);
    $('add-overlay').addEventListener('click', closeAddModal);
    $('add-cancel').addEventListener('click', closeAddModal);

    $('add-folder-btn').addEventListener('click', function () {
      var picker = $('add-folder-picker');
      picker.style.display = picker.style.display === 'none' ? 'block' : 'none';
    });

    $('add-folder-input').addEventListener('click', function () {
      var picker = $('add-folder-picker');
      picker.style.display = picker.style.display === 'none' ? 'block' : 'none';
    });

    $('add-folder-clear').addEventListener('click', function () {
      addState.targetFolder = '';
      $('add-folder-input').value = '';
      $$('.add-folder-item.active').forEach(function (el) { el.classList.remove('active'); });
      updateAddSubmitState();
    });

    var dropzone = $('add-dropzone');
    var fileInput = $('add-file-input');

    dropzone.addEventListener('click', function () {
      fileInput.click();
    });

    fileInput.addEventListener('change', function () {
      if (fileInput.files) {
        for (var i = 0; i < fileInput.files.length; i++) {
          addFileToList(fileInput.files[i]);
        }
        fileInput.value = '';
      }
    });

    dropzone.addEventListener('dragover', function (e) {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.add('dragover');
    });

    dropzone.addEventListener('dragleave', function (e) {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('dragover');
    });

    dropzone.addEventListener('drop', function (e) {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('dragover');
      var files = e.dataTransfer.files;
      for (var i = 0; i < files.length; i++) {
        addFileToList(files[i]);
      }
    });

    $('add-submit').addEventListener('click', uploadFiles);
  }

  /* ============ DELETE FILE MODAL ============ */
  var deleteState = {
    paths: [],
    names: []
  };

  function openDeleteModal() {
    var selectedIds = Object.keys(state.selectedFiles);
    if (selectedIds.length === 0) {
      toast('请先选择要删除的文件', 'error');
      return;
    }
    deleteState.paths = [];
    deleteState.names = [];
    var allFiles = state.files;
    for (var i = 0; i < allFiles.length; i++) {
      if (state.selectedFiles[allFiles[i].id]) {
        deleteState.paths.push(allFiles[i].path);
        deleteState.names.push(allFiles[i].name);
      }
    }
    var overlay = $('delete-overlay');
    var modal = $('delete-modal');
    overlay.style.display = 'block';
    modal.style.display = 'flex';
    $('delete-confirm').style.display = '';
    if (deleteState.names.length === 1) {
      $('delete-message').textContent = '确定要删除文件 "' + deleteState.names[0] + '" 吗？';
    } else {
      $('delete-message').textContent = '确定要删除选中的 ' + deleteState.names.length + ' 个文件吗？';
    }
  }

  function closeDeleteModal() {
    $('delete-overlay').style.display = 'none';
    $('delete-modal').style.display = 'none';
    deleteState.paths = [];
    deleteState.names = [];
  }

  function confirmDelete() {
    if (deleteState.paths.length === 0) return;
    var btn = $('delete-confirm');
    btn.disabled = true;
    btn.textContent = '删除中...';
    var total = deleteState.paths.length;
    var done = 0;
    var errors = [];
    var pathsToDelete = deleteState.paths.slice();
    var namesToDelete = deleteState.names.slice();

    function deleteNext() {
      if (done >= total) {
        btn.disabled = false;
        btn.textContent = '🗑️ 确认删除';
        if (errors.length > 0) {
          toast('部分文件删除失败', 'error');
        } else {
          toast('成功删除 ' + total + ' 个文件', 'success');
        }
        closeDeleteModal();
        for (var j = 0; j < pathsToDelete.length; j++) {
          var dPath = pathsToDelete[j];
          window.__FILELIST__.files = window.__FILELIST__.files.filter(function (f) {
            return f.path !== dPath && f.path.indexOf(dPath + '/') !== 0;
          });
        }
        state.selectedFiles = {};
        processData(window.__FILELIST__.files);
        renderBadges();
        renderFolderTree();
        renderContent();
        return;
      }
      fetch('/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: pathsToDelete[done] })
      })
        .then(function (res) { return res.json(); })
        .then(function (data) {
          if (!data.ok) errors.push(namesToDelete[done]);
          done++;
          deleteNext();
        })
        .catch(function () {
          errors.push(namesToDelete[done]);
          done++;
          deleteNext();
        });
    }
    deleteNext();
  }

  function setupDeleteModal() {
    $('btn-delete').addEventListener('click', openDeleteModal);
    $('delete-close').addEventListener('click', closeDeleteModal);
    $('delete-overlay').addEventListener('click', closeDeleteModal);
    $('delete-cancel').addEventListener('click', closeDeleteModal);
    $('delete-confirm').addEventListener('click', confirmDelete);
  }

  // ============ BOOK READER ============
  var BR_SETTINGS_KEY = 'resbox_book_settings';
  var BR_PROGRESS_KEY = 'resbox_book_progress_';
  var BR_BOOKMARK_KEY = 'resbox_book_bookmarks_';

  var bookReaderState = {
    currentFile: null,
    mode: '',
    txtFontSize: 16,
    txtLineHeight: 1.8,
    pdfDoc: null,
    pdfCurrentPage: 1,
    pdfTotalPages: 0,
    pdfRendering: false,
    pdfBaseScale: 1.5,
    pdfScale: 1.5,
    pdfRenderTask: null,
    pdfViewMode: 'single',
    pdfContinuousCanvases: [],
    pdfContinuousObserver: null,
    pdfContinuousScrollHandler: null,
    toc: [],
    scrollSaveTimer: null
  };

  function initBookReaderDOM() {
    dom.brOverlay = $('book-reader-overlay');
    dom.brReader = $('book-reader');
    dom.brTitle = $('br-title');
    dom.brPageInfo = $('br-page-info');
    dom.brFontControls = $('br-font-controls');
    dom.brFontDecrease = $('br-font-decrease');
    dom.brFontIncrease = $('br-font-increase');
    dom.brFontSizeLabel = $('br-font-size');
    dom.brLineDecrease = $('br-line-decrease');
    dom.brLineIncrease = $('br-line-increase');
    dom.brLineSizeLabel = $('br-line-size');
    dom.brPdfZoomControls = $('br-pdf-zoom-controls');
    dom.brZoomOut = $('br-zoom-out');
    dom.brZoomIn = $('br-zoom-in');
    dom.brZoomLevel = $('br-zoom-level');
    dom.brPrev = $('br-prev');
    dom.brNext = $('br-next');
    dom.brClose = $('br-close');
    dom.brBody = $('br-body');
    dom.brTxtContent = $('br-txt-content');
    dom.brPdfContent = $('br-pdf-content');
    dom.brPdfCanvas = $('br-pdf-canvas');
    dom.brLoading = $('br-loading');
    dom.brLoadingText = $('br-loading-text');
    dom.brError = $('br-error');
    dom.brErrorText = $('br-error-text');
    dom.brTocBtn = $('br-toc-btn');
    dom.brTocSidebar = $('br-toc-sidebar');
    dom.brTocClose = $('br-toc-close');
    dom.brTocMask = $('br-toc-mask');
    dom.brTocList = $('br-toc-list');
    dom.brModeToggle = $('br-mode-toggle');
    dom.brPdfContinuous = $('br-pdf-continuous');
    dom.brTabToc = $('br-tab-toc');
    dom.brTabBookmark = $('br-tab-bookmark');
    dom.brTocPanel = $('br-toc-panel');
    dom.brBookmarkPanel = $('br-bookmark-panel');
    dom.brBookmarkAddBtn = $('br-bookmark-add-btn');
    dom.brBookmarkList = $('br-bookmark-list');
    dom.brBookmarkQuickBtn = $('br-bookmark-quick-btn');
    dom.brBookmarkEditOverlay = $('br-bookmark-edit-overlay');
    dom.brBookmarkEditInput = $('br-bookmark-edit-input');
    dom.brBookmarkEditPage = $('br-bookmark-edit-page');
    dom.brBookmarkEditCancel = $('br-bookmark-edit-cancel');
    dom.brBookmarkEditSave = $('br-bookmark-edit-save');
  }

  // ---- 设置持久化 ----
  function loadBookSettings() {
    try {
      var saved = JSON.parse(localStorage.getItem(BR_SETTINGS_KEY) || '{}');
      bookReaderState.txtFontSize = saved.fontSize || 16;
      bookReaderState.txtLineHeight = saved.lineHeight || 1.8;
      if (saved.pdfViewMode === 'continuous' || saved.pdfViewMode === 'single') {
        bookReaderState.pdfViewMode = saved.pdfViewMode;
      }
    } catch (e) {}
  }

  function saveBookSettings() {
    try {
      localStorage.setItem(BR_SETTINGS_KEY, JSON.stringify({
        fontSize: bookReaderState.txtFontSize,
        lineHeight: bookReaderState.txtLineHeight,
        pdfViewMode: bookReaderState.pdfViewMode
      }));
    } catch (e) {}
  }

  // ---- 进度记忆 ----
  function loadBookProgress(fileId) {
    try { return JSON.parse(localStorage.getItem(BR_PROGRESS_KEY + fileId) || 'null'); }
    catch (e) { return null; }
  }

  function saveBookProgress(fileId, data) {
    try { localStorage.setItem(BR_PROGRESS_KEY + fileId, JSON.stringify(data)); }
    catch (e) {}
  }

  // ---- 书签管理 ----
  function getBookmarks(fileId) {
    try { return JSON.parse(localStorage.getItem(BR_BOOKMARK_KEY + fileId) || '[]'); }
    catch (e) { return []; }
  }

  function saveBookmarks(fileId, bookmarks) {
    try { localStorage.setItem(BR_BOOKMARK_KEY + fileId, JSON.stringify(bookmarks)); }
    catch (e) {}
  }

  function addBookmark(fileId, page, label) {
    var bookmarks = getBookmarks(fileId);
    // 避免同页重复
    for (var i = 0; i < bookmarks.length; i++) {
      if (bookmarks[i].page === page) return null;
    }
    var bm = {
      id: Date.now().toString(36) + Math.random().toString(36).substr(2, 4),
      page: page,
      label: label || ('第 ' + page + ' 页'),
      createdAt: new Date().toISOString()
    };
    bookmarks.push(bm);
    bookmarks.sort(function (a, b) { return a.page - b.page; });
    saveBookmarks(fileId, bookmarks);
    return bm;
  }

  function updateBookmark(fileId, bmId, newLabel) {
    var bookmarks = getBookmarks(fileId);
    for (var i = 0; i < bookmarks.length; i++) {
      if (bookmarks[i].id === bmId) {
        bookmarks[i].label = newLabel;
        saveBookmarks(fileId, bookmarks);
        return true;
      }
    }
    return false;
  }

  function removeBookmark(fileId, bmId) {
    var bookmarks = getBookmarks(fileId);
    var filtered = [];
    for (var i = 0; i < bookmarks.length; i++) {
      if (bookmarks[i].id !== bmId) filtered.push(bookmarks[i]);
    }
    saveBookmarks(fileId, filtered);
  }

  // ---- TXT 编码检测 ----
  function detectTxtEncoding(ab) {
    var buf = new Uint8Array(ab);
    // 检查 BOM
    if (buf[0] === 0xFF && buf[1] === 0xFE) return 'utf-16le';
    if (buf[0] === 0xFE && buf[1] === 0xFF) return 'utf-16be';
    if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return 'utf-8';
    // 尝试 UTF-8 解码，检查是否有替换字符
    var utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    var hasReplacement = utf8Text.indexOf('\uFFFD') !== -1;
    if (!hasReplacement) {
      // 进一步检测：如果包含常见中文字符，确认是合法 UTF-8
      var sample = utf8Text.substring(0, 2000);
      if (/[\u4e00-\u9fff]/.test(sample) || sample.length > 0) return 'utf-8';
    }
    // 回退到 GBK
    try {
      var gbkDecoder = new TextDecoder('gbk');
      var gbkText = gbkDecoder.decode(buf);
      if (gbkText.indexOf('\uFFFD') < utf8Text.indexOf('\uFFFD')) return 'gbk';
    } catch (e) {}
    return 'utf-8';
  }

  // ---- TXT 目录解析 ----
  function parseTxtToc(text) {
    var lines = text.split('\n');
    var toc = [];
    var patterns = [
      /^第[零一二三四五六七八九十百千万\d]+[章节回卷篇部]/,
      /^Chapter\s+\d+/i,
      /^CHAPTER\s+\d+/,
      /^卷[零一二三四五六七八九十百千万\d]+/,
      /^第[\d]+章/,
      /^\d+[、.．]\s*\S/,
      /^[一二三四五六七八九十]+[、.．]\s*\S/,
      /^【.+】/
    ];
    var charCount = 0;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.length > 0 && line.length < 40) {
        for (var p = 0; p < patterns.length; p++) {
          if (patterns[p].test(line)) {
            toc.push({ title: line, offset: charCount });
            break;
          }
        }
      }
      charCount += lines[i].length + 1;
    }
    return toc;
  }

  // ---- TOC 渲染 ----
  function renderBookToc() {
    if (!dom.brTocList) return;
    dom.brTocList.innerHTML = '';
    // 更新目录标签文字（显示页数）
    if (dom.brTabToc) {
      if (bookReaderState.mode === 'pdf' && bookReaderState.pdfTotalPages > 0 && (!bookReaderState.toc || bookReaderState.toc.length === 0)) {
        dom.brTabToc.textContent = '📖 目录 共' + bookReaderState.pdfTotalPages + '页';
      } else {
        dom.brTabToc.textContent = '📖 目录';
      }
    }
    if (!bookReaderState.toc || bookReaderState.toc.length === 0) {
      // PDF 无目录时生成页码列表
      if (bookReaderState.mode === 'pdf' && bookReaderState.pdfTotalPages > 0) {
        var totalPages = bookReaderState.pdfTotalPages;
        for (var p = 1; p <= totalPages; p++) {
          var row = document.createElement('div');
          row.className = 'br-toc-item';
          row.textContent = '第' + p + '页';
          row.setAttribute('data-page', p);
          (function (pageNum) {
            row.addEventListener('click', function () {
              pdfGoToPage(pageNum);
              closeTocSidebar();
            });
          })(p);
          dom.brTocList.appendChild(row);
        }
      } else {
        dom.brTocList.innerHTML = '<div class="br-toc-empty">未检测到目录</div>';
      }
      return;
    }
    for (var i = 0; i < bookReaderState.toc.length; i++) {
      var item = bookReaderState.toc[i];
      var row = document.createElement('div');
      row.className = 'br-toc-item';
      row.textContent = item.title;
      row.setAttribute('data-idx', i);
      (function (idx) {
        row.addEventListener('click', function () {
          if (bookReaderState.mode === 'txt') {
            jumpToTxtToc(idx);
          } else if (bookReaderState.mode === 'pdf' && item.dest) {
            jumpToPdfDest(item.dest);
          }
          closeTocSidebar();
        });
      })(i);
      dom.brTocList.appendChild(row);
    }
  }

  function jumpToTxtToc(idx) {
    var item = bookReaderState.toc[idx];
    if (!item || !dom.brTxtContent) return;
    var text = dom.brTxtContent.textContent || '';
    var targetScroll = (item.offset / text.length) * dom.brTxtContent.scrollHeight;
    dom.brTxtContent.scrollTop = Math.max(0, targetScroll - 40);
  }

  function jumpToPdfDest(dest) {
    if (!bookReaderState.pdfDoc) return;
    bookReaderState.pdfDoc.getDestination(dest).then(function (destArr) {
      if (!destArr) return;
      return bookReaderState.pdfDoc.getPageIndex(destArr[0]);
    }).then(function (pageIndex) {
      if (pageIndex !== undefined && pageIndex !== null) {
        pdfGoToPage(pageIndex + 1);
      }
    }).catch(function () {});
  }

  function openTocSidebar() {
    if (dom.brTocSidebar) dom.brTocSidebar.classList.add('open');
    if (dom.brTocMask) dom.brTocMask.style.display = 'block';
    switchTocTab('toc');
  }

  function closeTocSidebar() {
    if (dom.brTocSidebar) dom.brTocSidebar.classList.remove('open');
    if (dom.brTocMask) dom.brTocMask.style.display = 'none';
  }

  // ---- 标签页切换 ----
  function switchTocTab(tab) {
    if (tab === 'toc') {
      if (dom.brTabToc) dom.brTabToc.classList.add('active');
      if (dom.brTabBookmark) dom.brTabBookmark.classList.remove('active');
      if (dom.brTocPanel) dom.brTocPanel.style.display = 'flex';
      if (dom.brBookmarkPanel) dom.brBookmarkPanel.style.display = 'none';
    } else {
      if (dom.brTabToc) dom.brTabToc.classList.remove('active');
      if (dom.brTabBookmark) dom.brTabBookmark.classList.add('active');
      if (dom.brTocPanel) dom.brTocPanel.style.display = 'none';
      if (dom.brBookmarkPanel) dom.brBookmarkPanel.style.display = 'flex';
      renderBookmarkList();
    }
  }

  // ---- 书签渲染 ----
  function renderBookmarkList() {
    if (!dom.brBookmarkList) return;
    dom.brBookmarkList.innerHTML = '';
    if (!bookReaderState.currentFile) return;
    var bookmarks = getBookmarks(bookReaderState.currentFile.id);
    if (bookmarks.length === 0) {
      dom.brBookmarkList.innerHTML = '<div class="br-toc-empty">暂无书签\n点击上方按钮添加</div>';
      return;
    }
    for (var i = 0; i < bookmarks.length; i++) {
      var bm = bookmarks[i];
      var row = document.createElement('div');
      row.className = 'br-bookmark-item';
      row.innerHTML =
        '<span class="bm-icon">🔖</span>' +
        '<div class="bm-info">' +
          '<div class="bm-label">' + escapeHtml(bm.label) + '</div>' +
          '<div class="bm-page">第 ' + bm.page + ' 页 · ' + formatBookmarkTime(bm.createdAt) + '</div>' +
        '</div>' +
        '<div class="bm-actions">' +
          '<button class="bm-action-btn edit" title="编辑">✎</button>' +
          '<button class="bm-action-btn delete" title="删除">🗑</button>' +
        '</div>';
      // 点击行跳转
      (function (page) {
        row.addEventListener('click', function (e) {
          if (e.target.closest('.bm-action-btn')) return;
          pdfGoToPage(page);
          closeTocSidebar();
        });
      })(bm.page);
      // 编辑按钮
      (function (bookmark) {
        row.querySelector('.edit').addEventListener('click', function (e) {
          e.stopPropagation();
          openBookmarkEdit(bookmark);
        });
      })(bm);
      // 删除按钮
      (function (bookmark) {
        row.querySelector('.delete').addEventListener('click', function (e) {
          e.stopPropagation();
          if (bookReaderState.currentFile) {
            removeBookmark(bookReaderState.currentFile.id, bookmark.id);
            renderBookmarkList();
          }
        });
      })(bm);
      dom.brBookmarkList.appendChild(row);
    }
  }

  function formatBookmarkTime(isoStr) {
    try {
      var d = new Date(isoStr);
      var m = d.getMonth() + 1;
      var day = d.getDate();
      var h = d.getHours();
      var min = d.getMinutes();
      return m + '/' + day + ' ' + (h < 10 ? '0' : '') + h + ':' + (min < 10 ? '0' : '') + min;
    } catch (e) { return ''; }
  }

  function escapeHtml(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ---- 添加书签 ----
  function quickAddBookmark() {
    if (!bookReaderState.currentFile) return;
    if (bookReaderState.mode !== 'pdf') return;
    var page = bookReaderState.pdfCurrentPage;
    var bm = addBookmark(bookReaderState.currentFile.id, page);
    if (bm) {
      renderBookmarkList();
      // 短暂高亮提示
      if (dom.brBookmarkQuickBtn) {
        dom.brBookmarkQuickBtn.style.color = 'var(--accent)';
        setTimeout(function () { dom.brBookmarkQuickBtn.style.color = ''; }, 600);
      }
    }
  }

  // ---- 书签编辑弹窗 ----
  var _editingBookmark = null;

  function openBookmarkEdit(bookmark) {
    _editingBookmark = bookmark;
    if (dom.brBookmarkEditOverlay) dom.brBookmarkEditOverlay.style.display = 'flex';
    if (dom.brBookmarkEditInput) {
      dom.brBookmarkEditInput.value = bookmark.label;
      dom.brBookmarkEditInput.focus();
      dom.brBookmarkEditInput.select();
    }
    if (dom.brBookmarkEditPage) {
      dom.brBookmarkEditPage.textContent = '第 ' + bookmark.page + ' 页';
    }
  }

  function closeBookmarkEdit() {
    _editingBookmark = null;
    if (dom.brBookmarkEditOverlay) dom.brBookmarkEditOverlay.style.display = 'none';
  }

  function saveBookmarkEdit() {
    if (!_editingBookmark || !bookReaderState.currentFile) return;
    var newLabel = (dom.brBookmarkEditInput.value || '').trim();
    if (!newLabel) newLabel = '第 ' + _editingBookmark.page + ' 页';
    updateBookmark(bookReaderState.currentFile.id, _editingBookmark.id, newLabel);
    closeBookmarkEdit();
    renderBookmarkList();
  }

  // ---- 打开/关闭阅读器 ----
  function openBookReader(file) {
    if (!dom.brOverlay) initBookReaderDOM();
    loadBookSettings();

    bookReaderState.currentFile = file;
    bookReaderState.pdfDoc = null;
    bookReaderState.pdfCurrentPage = 1;
    bookReaderState.pdfTotalPages = 0;
    bookReaderState.pdfRendering = false;
    bookReaderState.pdfScale = bookReaderState.pdfBaseScale;
    bookReaderState.pdfRenderTask = null;
    bookReaderState.toc = [];

    dom.brTitle.textContent = file.name;
    dom.brPageInfo.textContent = '';
    dom.brTxtContent.style.display = 'none';
    dom.brPdfContent.style.display = 'none';
    dom.brLoading.style.display = 'flex';
    if (dom.brLoadingText) dom.brLoadingText.textContent = '正在加载文件...';
    dom.brError.style.display = 'none';
    dom.brPrev.style.display = 'none';
    dom.brNext.style.display = 'none';
    dom.brFontControls.style.display = 'none';
    if (dom.brPdfZoomControls) dom.brPdfZoomControls.style.display = 'none';
    if (dom.brBookmarkQuickBtn) dom.brBookmarkQuickBtn.style.display = 'none';
    dom.brTxtContent.innerHTML = '';
    dom.brPdfContent.innerHTML = '';
    dom.brPdfContent.appendChild(dom.brPdfCanvas);
    if (dom.brPdfContinuous) dom.brPdfContinuous.style.display = 'none';
    closeTocSidebar();

    dom.brOverlay.style.display = 'block';
    dom.brReader.style.display = 'flex';
    document.body.style.overflow = 'hidden';

    var ext = (file.ext || '').replace('.', '').toLowerCase();
    if (ext === 'txt') {
      bookReaderState.mode = 'txt';
      loadTxtBook(file);
    } else if (ext === 'pdf') {
      bookReaderState.mode = 'pdf';
      loadPdfBook(file);
    } else {
      bookReaderState.mode = '';
      showBookReaderError('不支持的文件格式: .' + ext + '\n当前仅支持 TXT 和 PDF 格式的书籍文件。');
    }
  }

  function closeBookReader() {
    // 保存 TXT 滚动进度
    if (bookReaderState.mode === 'txt' && bookReaderState.currentFile && dom.brTxtContent) {
      var pct = dom.brTxtContent.scrollHeight > 0
        ? dom.brTxtContent.scrollTop / dom.brTxtContent.scrollHeight : 0;
      saveBookProgress(bookReaderState.currentFile.id, {
        type: 'txt',
        scrollPct: pct,
        fontSize: bookReaderState.txtFontSize,
        lineHeight: bookReaderState.txtLineHeight
      });
    }
    if (dom.brOverlay) dom.brOverlay.style.display = 'none';
    if (dom.brReader) dom.brReader.style.display = 'none';
    document.body.style.overflow = '';
    if (bookReaderState.pdfRenderTask) {
      try { bookReaderState.pdfRenderTask.cancel(); } catch (e) {}
      bookReaderState.pdfRenderTask = null;
    }
    bookReaderState.currentFile = null;
    bookReaderState.pdfDoc = null;
    bookReaderState.mode = '';
    bookReaderState.toc = [];
    bookReaderState.pdfViewMode = 'single';
    teardownContinuousScroll();
    if (dom.brTxtContent) dom.brTxtContent.innerHTML = '';
    if (dom.brPdfContent) {
      dom.brPdfContent.innerHTML = '';
      if (dom.brPdfCanvas) dom.brPdfContent.appendChild(dom.brPdfCanvas);
    }
    if (dom.brPdfContinuous) dom.brPdfContinuous.style.display = 'none';
    closeTocSidebar();
  }

  function showBookReaderError(msg) {
    dom.brLoading.style.display = 'none';
    dom.brError.style.display = 'flex';
    dom.brErrorText.textContent = msg;
    dom.brFontControls.style.display = 'none';
    if (dom.brPdfZoomControls) dom.brPdfZoomControls.style.display = 'none';
    dom.brPrev.style.display = 'none';
    dom.brNext.style.display = 'none';
    if (dom.brPdfContinuous) dom.brPdfContinuous.style.display = 'none';
    if (dom.brBookmarkQuickBtn) dom.brBookmarkQuickBtn.style.display = 'none';
    teardownContinuousScroll();
  }

  // ---- TXT 加载 ----
  function loadTxtBook(file) {
    dom.brFontControls.style.display = 'flex';
    updateTxtFontLabel();
    updateTxtLineLabel();

    fetch(encodeURI(file.path))
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.arrayBuffer();
      })
      .then(function (ab) {
        if (bookReaderState.mode !== 'txt') return;
        var encoding = detectTxtEncoding(ab);
        var text = new TextDecoder(encoding).decode(ab);
        dom.brLoading.style.display = 'none';
        dom.brTxtContent.style.display = 'block';
        dom.brTxtContent.textContent = text;
        applyTxtStyle();

        var lines = text.split('\n');
        dom.brPageInfo.textContent = formatSize(ab.byteLength) + ' · ' + lines.length + ' 行 · ' + encoding.toUpperCase();
        addToRecent(file);

        // 解析目录
        bookReaderState.toc = parseTxtToc(text);
        renderBookToc();

        // 恢复进度
        var saved = loadBookProgress(file.id);
        if (saved && saved.type === 'txt') {
          if (saved.fontSize) { bookReaderState.txtFontSize = saved.fontSize; updateTxtFontLabel(); }
          if (saved.lineHeight) { bookReaderState.txtLineHeight = saved.lineHeight; updateTxtLineLabel(); }
          applyTxtStyle();
          if (saved.scrollPct && saved.scrollPct > 0) {
            requestAnimationFrame(function () {
              dom.brTxtContent.scrollTop = saved.scrollPct * dom.brTxtContent.scrollHeight;
            });
          }
        }

        // 绑定滚动进度保存
        dom.brTxtContent.onscroll = function () {
          clearTimeout(bookReaderState.scrollSaveTimer);
          bookReaderState.scrollSaveTimer = setTimeout(function () {
            if (!bookReaderState.currentFile) return;
            var pct = dom.brTxtContent.scrollHeight > 0
              ? dom.brTxtContent.scrollTop / dom.brTxtContent.scrollHeight : 0;
            var total = dom.brTxtContent.scrollHeight;
            var visible = dom.brTxtContent.clientHeight;
            var readPct = total > 0 ? Math.min(100, ((dom.brTxtContent.scrollTop + visible) / total) * 100) : 0;
            dom.brPageInfo.textContent = formatSize((dom.brTxtContent.textContent || '').length * 2) + ' · ' +
              readPct.toFixed(0) + '% 已读';
            saveBookProgress(bookReaderState.currentFile.id, {
              type: 'txt', scrollPct: pct,
              fontSize: bookReaderState.txtFontSize,
              lineHeight: bookReaderState.txtLineHeight
            });
          }, 500);
        };
      })
      .catch(function (err) {
        if (bookReaderState.mode !== 'txt') return;
        showBookReaderError('无法加载 TXT 文件。\n\n可能原因:\n• 文件路径无效或文件已移动\n• 网络连接中断\n• 文件编码不兼容\n\n错误详情: ' + (err.message || '未知错误'));
      });
  }

  function applyTxtStyle() {
    if (!dom.brTxtContent) return;
    dom.brTxtContent.style.fontSize = bookReaderState.txtFontSize + 'px';
    dom.brTxtContent.style.lineHeight = bookReaderState.txtLineHeight;
  }

  function updateTxtFontLabel() {
    if (dom.brFontSizeLabel) dom.brFontSizeLabel.textContent = bookReaderState.txtFontSize + 'px';
  }

  function updateTxtLineLabel() {
    if (dom.brLineSizeLabel) dom.brLineSizeLabel.textContent = bookReaderState.txtLineHeight;
  }

  // ---- PDF 加载 ----
  function loadPdfBook(file) {
    if (typeof pdfjsLib === 'undefined') {
      showBookReaderError('PDF.js 库加载失败。\n\n请检查网络连接后刷新页面重试。');
      return;
    }
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

    fetch(encodeURI(file.path))
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.arrayBuffer();
      })
      .then(function (data) {
        return pdfjsLib.getDocument({ data: data }).promise;
      })
      .then(function (pdfDoc) {
        if (bookReaderState.mode !== 'pdf') return;
        bookReaderState.pdfDoc = pdfDoc;
        bookReaderState.pdfTotalPages = pdfDoc.numPages;

        // 自适应缩放：根据容器宽度计算
        var containerWidth = dom.brBody.clientWidth - 40;
        pdfDoc.getPage(1).then(function (page) {
          if (bookReaderState.mode !== 'pdf') return;
          var unscaled = page.getViewport({ scale: 1 });
          bookReaderState.pdfBaseScale = Math.min(containerWidth / unscaled.width, 2.0);
          bookReaderState.pdfScale = bookReaderState.pdfBaseScale;

          dom.brLoading.style.display = 'none';
          if (dom.brPdfZoomControls) dom.brPdfZoomControls.style.display = 'flex';
          if (dom.brBookmarkQuickBtn) dom.brBookmarkQuickBtn.style.display = 'inline-flex';
          updatePdfZoomLabel();
          updateModeToggleUI();

          // 提取书签目录
          pdfDoc.getOutline().then(function (outline) {
            if (bookReaderState.mode !== 'pdf') return;
            if (outline && outline.length > 0) {
              bookReaderState.toc = outline.map(function (item) {
                return { title: item.title, dest: item.dest };
              });
            }
            renderBookToc();
          }).catch(function () {});

          // 恢复进度
          var targetPage = 1;
          var saved = loadBookProgress(file.id);
          if (saved && saved.type === 'pdf' && saved.page && saved.totalPages === pdfDoc.numPages) {
            targetPage = Math.min(saved.page, pdfDoc.numPages);
          }

          bookReaderState.pdfCurrentPage = targetPage;
          addToRecent(file);

          // 根据视图模式渲染
          if (bookReaderState.pdfViewMode === 'continuous') {
            dom.brPdfContent.style.display = 'none';
            dom.brPdfContinuous.style.display = 'flex';
            dom.brPrev.style.display = 'none';
            dom.brNext.style.display = 'none';
            renderContinuousPages(targetPage);
          } else {
            dom.brPdfContent.style.display = 'flex';
            dom.brPrev.style.display = 'inline-flex';
            dom.brNext.style.display = 'inline-flex';
            renderPdfPage(targetPage);
          }
        });
      })
      .catch(function (err) {
        if (bookReaderState.mode !== 'pdf') return;
        showBookReaderError('无法加载 PDF 文件。\n\n可能原因:\n• 文件已损坏或格式异常\n• 文件路径无效\n• 网络连接中断\n\n错误详情: ' + (err.message || '未知错误'));
      });
  }

  function updatePdfZoomLabel() {
    if (dom.brZoomLevel) {
      var pct = Math.round((bookReaderState.pdfScale / bookReaderState.pdfBaseScale) * 100);
      dom.brZoomLevel.textContent = pct + '%';
    }
  }

  // ---- PDF 视图模式切换 ----
  function togglePdfViewMode() {
    if (!bookReaderState.pdfDoc) return;
    var newMode = bookReaderState.pdfViewMode === 'single' ? 'continuous' : 'single';
    switchPdfViewMode(newMode);
  }

  function switchPdfViewMode(newMode) {
    if (newMode === bookReaderState.pdfViewMode) return;
    if (!bookReaderState.pdfDoc) return;

    var savedPage = bookReaderState.pdfCurrentPage;
    bookReaderState.pdfViewMode = newMode;

    if (newMode === 'continuous') {
      // 切换到连续滚动模式
      if (bookReaderState.pdfRenderTask) {
        try { bookReaderState.pdfRenderTask.cancel(); } catch (e) {}
        bookReaderState.pdfRenderTask = null;
      }
      dom.brPdfContent.style.display = 'none';
      dom.brPdfContinuous.style.display = 'flex';
      dom.brPrev.style.display = 'none';
      dom.brNext.style.display = 'none';
      updateModeToggleUI();
      renderContinuousPages(savedPage);
    } else {
      // 切换到单页模式
      teardownContinuousScroll();
      dom.brPdfContinuous.style.display = 'none';
      dom.brPdfContent.style.display = 'flex';
      dom.brPrev.style.display = 'inline-flex';
      dom.brNext.style.display = 'inline-flex';
      updateModeToggleUI();
      pdfGoToPage(savedPage);
    }
    saveBookSettings();
  }

  function updateModeToggleUI() {
    if (!dom.brModeToggle) return;
    if (bookReaderState.pdfViewMode === 'continuous') {
      dom.brModeToggle.textContent = '📜';
      dom.brModeToggle.title = '连续滚动模式 - 点击切换为单页';
      dom.brModeToggle.classList.add('active');
    } else {
      dom.brModeToggle.textContent = '📄';
      dom.brModeToggle.title = '单页模式 - 点击切换为连续滚动';
      dom.brModeToggle.classList.remove('active');
    }
  }

  // ---- 连续滚动渲染 ----
  function renderContinuousPages(startPage) {
    teardownContinuousScroll();
    dom.brPdfContinuous.innerHTML = '';
    bookReaderState.pdfContinuousCanvases = [];

    if (!bookReaderState.pdfDoc) return;

    var totalPages = bookReaderState.pdfTotalPages;
    var fragment = document.createDocumentFragment();

    for (var i = 1; i <= totalPages; i++) {
      var wrap = document.createElement('div');
      wrap.className = 'br-pdf-page-wrap';
      wrap.setAttribute('data-page', i);

      var canvas = document.createElement('canvas');
      canvas.className = 'br-pdf-canvas-continuous';

      var numLabel = document.createElement('div');
      numLabel.className = 'br-pdf-page-num';
      numLabel.textContent = i + ' / ' + totalPages;

      wrap.appendChild(canvas);
      wrap.appendChild(numLabel);
      fragment.appendChild(wrap);

      bookReaderState.pdfContinuousCanvases.push({
        page: i,
        canvas: canvas,
        rendered: false,
        wrap: wrap
      });
    }

    dom.brPdfContinuous.appendChild(fragment);

    // 使用 IntersectionObserver 按需渲染
    setupContinuousObserver();

    // 立即渲染起始页及其前后各1页
    var renderBatch = [startPage - 1, startPage, startPage + 1, startPage + 2];
    renderBatch.forEach(function (p) {
      if (p >= 1 && p <= totalPages) {
        renderContinuousPage(p);
      }
    });

    // 滚动到目标页
    requestAnimationFrame(function () {
      scrollToContinuousPage(startPage);
      updateContinuousPageInfo();
    });
  }

  function setupContinuousObserver() {
    if (bookReaderState.pdfContinuousObserver) {
      bookReaderState.pdfContinuousObserver.disconnect();
    }

    var options = {
      root: dom.brPdfContinuous,
      rootMargin: '300px 0px',
      threshold: 0
    };

    bookReaderState.pdfContinuousObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          var pageNum = parseInt(entry.target.getAttribute('data-page'));
          if (pageNum) renderContinuousPage(pageNum);
        }
      });
    }, options);

    bookReaderState.pdfContinuousCanvases.forEach(function (item) {
      bookReaderState.pdfContinuousObserver.observe(item.wrap);
    });

    // 滚动时更新页码
    var scrollHandler = function () {
      requestAnimationFrame(updateContinuousPageInfo);
    };
    dom.brPdfContinuous.addEventListener('scroll', scrollHandler);
    bookReaderState.pdfContinuousScrollHandler = scrollHandler;
  }

  function teardownContinuousScroll() {
    if (bookReaderState.pdfContinuousObserver) {
      bookReaderState.pdfContinuousObserver.disconnect();
      bookReaderState.pdfContinuousObserver = null;
    }
    if (bookReaderState.pdfContinuousScrollHandler && dom.brPdfContinuous) {
      dom.brPdfContinuous.removeEventListener('scroll', bookReaderState.pdfContinuousScrollHandler);
      bookReaderState.pdfContinuousScrollHandler = null;
    }
    bookReaderState.pdfContinuousCanvases = [];
    if (dom.brPdfContinuous) dom.brPdfContinuous.innerHTML = '';
  }

  function renderContinuousPage(pageNum) {
    if (!bookReaderState.pdfDoc) return;
    var items = bookReaderState.pdfContinuousCanvases;
    for (var i = 0; i < items.length; i++) {
      if (items[i].page === pageNum && !items[i].rendered) {
        items[i].rendered = true;
        doRenderContinuousCanvas(items[i]);
        break;
      }
    }
  }

  function doRenderContinuousCanvas(item) {
    bookReaderState.pdfDoc.getPage(item.page).then(function (page) {
      var viewport = page.getViewport({ scale: bookReaderState.pdfScale });
      var canvas = item.canvas;
      canvas.height = viewport.height;
      canvas.width = viewport.width;
      var ctx = canvas.getContext('2d');
      page.render({ canvasContext: ctx, viewport: viewport }).promise.catch(function () {});
    });
  }

  function scrollToContinuousPage(pageNum) {
    var items = bookReaderState.pdfContinuousCanvases;
    for (var i = 0; i < items.length; i++) {
      if (items[i].page === pageNum && dom.brPdfContinuous) {
        dom.brPdfContinuous.scrollTop = items[i].wrap.offsetTop - 10;
        break;
      }
    }
  }

  function updateContinuousPageInfo() {
    if (!dom.brPdfContinuous || !dom.brPdfContinuous.offsetParent) return;
    var container = dom.brPdfContinuous;
    var scrollTop = container.scrollTop;
    var containerHeight = container.clientHeight;
    var items = bookReaderState.pdfContinuousCanvases;
    var currentPage = 1;

    for (var i = 0; i < items.length; i++) {
      var wrapTop = items[i].wrap.offsetTop - 20;
      var wrapBottom = wrapTop + items[i].wrap.offsetHeight;
      if (scrollTop + containerHeight / 2 >= wrapTop && scrollTop + containerHeight / 2 < wrapBottom) {
        currentPage = items[i].page;
        break;
      }
    }

    bookReaderState.pdfCurrentPage = currentPage;
    var pct = bookReaderState.pdfTotalPages > 0
      ? (currentPage / bookReaderState.pdfTotalPages * 100).toFixed(0) : 0;
    dom.brPageInfo.textContent = currentPage + ' / ' + bookReaderState.pdfTotalPages + ' (' + pct + '%)';
  }

  // ---- PDF 渲染 ----
  function renderPdfPage(pageNum) {
    if (!bookReaderState.pdfDoc || pageNum < 1 || pageNum > bookReaderState.pdfTotalPages) return;

    // 取消上一次渲染（修复锁死问题）
    if (bookReaderState.pdfRenderTask) {
      try { bookReaderState.pdfRenderTask.cancel(); } catch (e) {}
      bookReaderState.pdfRenderTask = null;
    }

    bookReaderState.pdfCurrentPage = pageNum;

    bookReaderState.pdfDoc.getPage(pageNum).then(function (page) {
      if (bookReaderState.mode !== 'pdf') return;
      var viewport = page.getViewport({ scale: bookReaderState.pdfScale });
      var canvas = dom.brPdfCanvas;
      var context = canvas.getContext('2d');
      canvas.height = viewport.height;
      canvas.width = viewport.width;

      var renderContext = { canvasContext: context, viewport: viewport };
      var task = page.render(renderContext);
      bookReaderState.pdfRenderTask = task;

      task.promise.then(function () {
        bookReaderState.pdfRenderTask = null;
        updatePdfPageInfo();
      }).catch(function (err) {
        bookReaderState.pdfRenderTask = null;
        if (err && err.name !== 'RenderingCancelledException') {
          updatePdfPageInfo();
        }
      });
    }).catch(function () {
      bookReaderState.pdfRenderTask = null;
    });

    updatePdfPageInfo();
    // 保存进度
    if (bookReaderState.currentFile) {
      saveBookProgress(bookReaderState.currentFile.id, {
        type: 'pdf', page: pageNum, totalPages: bookReaderState.pdfTotalPages
      });
    }
  }

  function updatePdfPageInfo() {
    var pct = bookReaderState.pdfTotalPages > 0
      ? (bookReaderState.pdfCurrentPage / bookReaderState.pdfTotalPages * 100).toFixed(0) : 0;
    dom.brPageInfo.textContent = bookReaderState.pdfCurrentPage + ' / ' + bookReaderState.pdfTotalPages + ' (' + pct + '%)';
  }

  function pdfGoToPage(pageNum) {
    if (pageNum < 1 || pageNum > bookReaderState.pdfTotalPages) return;
    if (bookReaderState.pdfViewMode === 'continuous') {
      bookReaderState.pdfCurrentPage = pageNum;
      scrollToContinuousPage(pageNum);
      updateContinuousPageInfo();
      return;
    }
    renderPdfPage(pageNum);
  }

  function pdfZoomIn() {
    bookReaderState.pdfScale = Math.min(bookReaderState.pdfScale * 1.2, 5.0);
    updatePdfZoomLabel();
    if (bookReaderState.pdfViewMode === 'continuous') {
      rerenderContinuousPages();
    } else {
      renderPdfPage(bookReaderState.pdfCurrentPage);
    }
  }

  function pdfZoomOut() {
    bookReaderState.pdfScale = Math.max(bookReaderState.pdfScale / 1.2, 0.5);
    updatePdfZoomLabel();
    if (bookReaderState.pdfViewMode === 'continuous') {
      rerenderContinuousPages();
    } else {
      renderPdfPage(bookReaderState.pdfCurrentPage);
    }
  }

  function rerenderContinuousPages() {
    var items = bookReaderState.pdfContinuousCanvases;
    for (var i = 0; i < items.length; i++) {
      if (items[i].rendered) {
        items[i].rendered = false;
        doRenderContinuousCanvas(items[i]);
      }
    }
  }

  // ---- 事件绑定 ----
  var bookEventsSetup = false;
  function setupBookReaderEvents() {
    if (bookEventsSetup) return;
    bookEventsSetup = true;
    if (!dom.brOverlay) initBookReaderDOM();

    dom.brClose.addEventListener('click', closeBookReader);

    // 修复 overlay 误触：点击 overlay 关闭，但阻止事件冒泡到 reader
    dom.brOverlay.addEventListener('click', function (e) {
      if (e.target === dom.brOverlay) closeBookReader();
    });
    dom.brReader.addEventListener('click', function (e) { e.stopPropagation(); });

    dom.brPrev.addEventListener('click', function () { pdfGoToPage(bookReaderState.pdfCurrentPage - 1); });
    dom.brNext.addEventListener('click', function () { pdfGoToPage(bookReaderState.pdfCurrentPage + 1); });

    // 字号控制
    dom.brFontDecrease.addEventListener('click', function () {
      if (bookReaderState.txtFontSize > 10) {
        bookReaderState.txtFontSize -= 2;
        applyTxtStyle();
        updateTxtFontLabel();
        saveBookSettings();
      }
    });
    dom.brFontIncrease.addEventListener('click', function () {
      if (bookReaderState.txtFontSize < 36) {
        bookReaderState.txtFontSize += 2;
        applyTxtStyle();
        updateTxtFontLabel();
        saveBookSettings();
      }
    });

    // 行距控制
    if (dom.brLineDecrease) {
      dom.brLineDecrease.addEventListener('click', function () {
        if (bookReaderState.txtLineHeight > 1.2) {
          bookReaderState.txtLineHeight = Math.round((bookReaderState.txtLineHeight - 0.1) * 10) / 10;
          applyTxtStyle();
          updateTxtLineLabel();
          saveBookSettings();
        }
      });
    }
    if (dom.brLineIncrease) {
      dom.brLineIncrease.addEventListener('click', function () {
        if (bookReaderState.txtLineHeight < 3.0) {
          bookReaderState.txtLineHeight = Math.round((bookReaderState.txtLineHeight + 0.1) * 10) / 10;
          applyTxtStyle();
          updateTxtLineLabel();
          saveBookSettings();
        }
      });
    }

    // PDF 缩放
    if (dom.brZoomOut) dom.brZoomOut.addEventListener('click', pdfZoomOut);
    if (dom.brZoomIn) dom.brZoomIn.addEventListener('click', pdfZoomIn);

    // PDF 视图模式切换
    if (dom.brModeToggle) dom.brModeToggle.addEventListener('click', togglePdfViewMode);

    // 目录侧边栏
    if (dom.brTocBtn) dom.brTocBtn.addEventListener('click', openTocSidebar);
    if (dom.brTocClose) dom.brTocClose.addEventListener('click', closeTocSidebar);
    if (dom.brTocMask) dom.brTocMask.addEventListener('click', closeTocSidebar);

    // 书签功能
    if (dom.brTabToc) dom.brTabToc.addEventListener('click', function () { switchTocTab('toc'); });
    if (dom.brTabBookmark) dom.brTabBookmark.addEventListener('click', function () { switchTocTab('bookmark'); });
    if (dom.brBookmarkQuickBtn) dom.brBookmarkQuickBtn.addEventListener('click', quickAddBookmark);
    if (dom.brBookmarkAddBtn) dom.brBookmarkAddBtn.addEventListener('click', quickAddBookmark);
    if (dom.brBookmarkEditCancel) dom.brBookmarkEditCancel.addEventListener('click', closeBookmarkEdit);
    if (dom.brBookmarkEditSave) dom.brBookmarkEditSave.addEventListener('click', saveBookmarkEdit);
    if (dom.brBookmarkEditOverlay) {
      dom.brBookmarkEditOverlay.addEventListener('click', function (e) {
        if (e.target === dom.brBookmarkEditOverlay) closeBookmarkEdit();
      });
    }
    // 回车保存书签编辑
    if (dom.brBookmarkEditInput) {
      dom.brBookmarkEditInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') saveBookmarkEdit();
        else if (e.key === 'Escape') closeBookmarkEdit();
      });
    }

    // 键盘事件
    document.addEventListener('keydown', function (e) {
      if (!dom.brReader || dom.brReader.style.display === 'none') return;
      if (e.key === 'Escape') closeBookReader();
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        if (bookReaderState.mode === 'pdf') {
          if (bookReaderState.pdfViewMode === 'continuous') {
            // 连续模式下上键滚动
            if (dom.brPdfContinuous) dom.brPdfContinuous.scrollTop -= 100;
          } else {
            pdfGoToPage(bookReaderState.pdfCurrentPage - 1);
          }
        }
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        if (bookReaderState.mode === 'pdf') {
          if (bookReaderState.pdfViewMode === 'continuous') {
            if (dom.brPdfContinuous) dom.brPdfContinuous.scrollTop += 100;
          } else {
            pdfGoToPage(bookReaderState.pdfCurrentPage + 1);
          }
        }
      }
    });

    // 触摸滑动翻页
    var touchStartX = 0;
    var touchStartY = 0;
    dom.brBody.addEventListener('touchstart', function (e) {
      touchStartX = e.changedTouches[0].screenX;
      touchStartY = e.changedTouches[0].screenY;
    }, { passive: true });
    dom.brBody.addEventListener('touchend', function (e) {
      var dx = e.changedTouches[0].screenX - touchStartX;
      var dy = e.changedTouches[0].screenY - touchStartY;
      if (bookReaderState.mode !== 'pdf') return;
      // 水平滑动：翻页
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (bookReaderState.pdfViewMode === 'single') {
          if (dx > 0) pdfGoToPage(bookReaderState.pdfCurrentPage - 1);
          else pdfGoToPage(bookReaderState.pdfCurrentPage + 1);
        } else {
          // 连续模式下左右滑 = 翻页
          if (dx > 0) pdfGoToPage(bookReaderState.pdfCurrentPage - 1);
          else pdfGoToPage(bookReaderState.pdfCurrentPage + 1);
        }
      }
    }, { passive: true });

    // 窗口 resize 时重新计算 PDF 缩放
    var resizeTimer = null;
    window.addEventListener('resize', function () {
      if (!dom.brReader || dom.brReader.style.display === 'none') return;
      if (bookReaderState.mode !== 'pdf' || !bookReaderState.pdfDoc) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (!bookReaderState.pdfDoc) return;
        var containerWidth = dom.brBody.clientWidth - 40;
        bookReaderState.pdfDoc.getPage(1).then(function (page) {
          if (bookReaderState.mode !== 'pdf') return;
          var unscaled = page.getViewport({ scale: 1 });
          bookReaderState.pdfBaseScale = Math.min(containerWidth / unscaled.width, 2.0);
          bookReaderState.pdfScale = bookReaderState.pdfBaseScale;
          updatePdfZoomLabel();
          if (bookReaderState.pdfViewMode === 'continuous') {
            rerenderContinuousPages();
          } else {
            renderPdfPage(bookReaderState.pdfCurrentPage);
          }
        });
      }, 200);
    });
  }

  /* ========== REFRESH FUNCTIONALITY ========== */
  var _refreshOverlay = null;
  var _refreshPollTimer = null;
  var _refreshStartTime = 0;
  var _refreshEstimatedSec = 15;
  var _refreshTimeoutTimer = null;

  function createRefreshOverlay() {
    var overlay = document.createElement('div');
    overlay.className = 'refresh-overlay';
    overlay.id = 'refresh-overlay';
    overlay.innerHTML =
      '<div class="refresh-box">' +
        '<div class="refresh-spinner"></div>' +
        '<div class="refresh-title">🔄 系统正在刷新，请稍候...</div>' +
        '<div class="refresh-subtitle">正在重新扫描资源文件，完成后将自动返回首页</div>' +
        '<div class="refresh-progress">' +
          '<div class="refresh-progress-bar"><div class="refresh-progress-fill" id="refresh-progress-fill"></div></div>' +
          '<div class="refresh-progress-text" id="refresh-progress-text">准备中...</div>' +
        '</div>' +
        '<div class="refresh-estimate" id="refresh-estimate">预计剩余时间：计算中...</div>' +
      '</div>';
    document.body.appendChild(overlay);
    return overlay;
  }

  function updateRefreshProgress(elapsed) {
    var fill = document.getElementById('refresh-progress-fill');
    var text = document.getElementById('refresh-progress-text');
    var estimate = document.getElementById('refresh-estimate');
    if (!fill || !text || !estimate) return;

    var pct = Math.min(95, (elapsed / _refreshEstimatedSec) * 100);
    fill.style.width = pct + '%';

    var remaining = Math.max(0, _refreshEstimatedSec - elapsed);
    var mins = Math.floor(remaining / 60);
    var secs = Math.ceil(remaining % 60);
    var remainStr = mins > 0 ? mins + '分' + secs + '秒' : secs + '秒';

    if (elapsed < 1) {
      text.textContent = '准备中...';
      estimate.textContent = '预计剩余时间：计算中...';
    } else if (pct < 30) {
      text.textContent = '正在扫描文件目录...';
      estimate.textContent = '预计剩余时间：约 ' + remainStr;
    } else if (pct < 60) {
      text.textContent = '正在收集文件信息...';
      estimate.textContent = '预计剩余时间：约 ' + remainStr;
    } else if (pct < 90) {
      text.textContent = '正在生成文件列表...';
      estimate.textContent = '预计剩余时间：约 ' + remainStr;
    } else {
      text.textContent = '即将完成...';
      estimate.textContent = '预计剩余时间：几秒钟';
    }
  }

  function startRefreshPolling() {
    _refreshStartTime = Date.now();
    _refreshEstimatedSec = 15;

    _refreshPollTimer = setInterval(function () {
      var elapsed = (Date.now() - _refreshStartTime) / 1000;
      updateRefreshProgress(elapsed);

      fetch('/scan-status').then(function (r) { return r.json(); }).then(function (data) {
        if (data.status === 'done' || data.status === 'idle') {
          stopRefreshTimers();
          if (data.result && data.result.ok) {
            toast('刷新成功！正在重新加载...', 'success');
            setTimeout(function () { location.reload(); }, 500);
          } else {
            var errMsg = (data.result && data.result.error) || '刷新失败';
            closeRefreshOverlay();
            toast('刷新失败：' + errMsg + '，请重试', 'error');
          }
        } else if (data.status === 'running') {
          if (data.elapsed) _refreshEstimatedSec = Math.max(_refreshEstimatedSec, data.elapsed + 5);
        }
      }).catch(function () {
        var elapsed = (Date.now() - _refreshStartTime) / 1000;
        if (elapsed > 30) {
          stopRefreshTimers();
          closeRefreshOverlay();
          toast('无法连接到服务器，请检查服务是否运行', 'error');
        }
      });
    }, 1500);

    _refreshTimeoutTimer = setTimeout(function () {
      stopRefreshTimers();
      closeRefreshOverlay();
      toast('刷新超时（超过120秒），请重试', 'error');
    }, 120000);
  }

  function stopRefreshTimers() {
    if (_refreshPollTimer) { clearInterval(_refreshPollTimer); _refreshPollTimer = null; }
    if (_refreshTimeoutTimer) { clearTimeout(_refreshTimeoutTimer); _refreshTimeoutTimer = null; }
  }

  function closeRefreshOverlay() {
    var overlay = document.getElementById('refresh-overlay');
    if (overlay) {
      overlay.style.animation = 'fadeOut .3s ease forwards';
      setTimeout(function () { overlay.remove(); }, 300);
    }
    _refreshOverlay = null;
  }

  function triggerRefresh() {
    if (!confirm('确定要刷新资源列表吗？\n此操作将重新扫描所有文件，可能需要一些时间。')) return;

    _refreshOverlay = createRefreshOverlay();

    fetch('/scan-async', { method: 'POST' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.ok) {
          startRefreshPolling();
        } else {
          closeRefreshOverlay();
          toast(data.error || '启动刷新失败', 'error');
        }
      })
      .catch(function () {
        closeRefreshOverlay();
        toast('无法连接到服务器，请检查服务是否运行', 'error');
      });
  }

  function triggerNoFilelistRefresh() {
    if (!confirm('确定要扫描资源文件吗？\n此操作将生成文件列表，可能需要一些时间。')) return;

    var btn = document.getElementById('no-filelist-refresh');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ 正在扫描...';
    }

    _refreshOverlay = createRefreshOverlay();

    fetch('/scan-async', { method: 'POST' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.ok) {
          startRefreshPolling();
        } else {
          closeRefreshOverlay();
          if (btn) { btn.disabled = false; btn.textContent = '🔄 立即扫描'; }
          toast(data.error || '启动扫描失败', 'error');
        }
      })
      .catch(function () {
        closeRefreshOverlay();
        if (btn) { btn.disabled = false; btn.textContent = '🔄 立即扫描'; }
        toast('无法连接到服务器，请检查服务是否运行', 'error');
      });
  }

  function init() {
    if (!window.__FILELIST__) {
      var noFilelistRefreshBtn = document.getElementById('no-filelist-refresh');
      if (noFilelistRefreshBtn) {
        noFilelistRefreshBtn.addEventListener('click', triggerNoFilelistRefresh);
      }
      return;
    }

    dom.sidebar = $('sidebar');
    dom.sidebarClose = $('sidebar-close');
    dom.sidebarMask = $('sidebar-mask');
    dom.sidebarMeta = $('sidebar-meta');
    dom.folderTree = $('folder-tree');
    dom.menuToggle = $('menu-toggle');
    dom.searchInput = $('search-input');
    dom.searchClear = $('search-clear');
    dom.btnGrid = $('btn-grid');
    dom.btnList = $('btn-list');
    dom.sortSelect = $('sort-select');
    dom.sortOrder = $('sort-order');
    dom.batchToggle = $('btn-batch');
    dom.batchBar = $('batch-bar');
    dom.batchCount = $('batch-count');
    dom.selectAll = $('select-all');
    dom.batchFav = $('batch-fav');
    dom.batchUnfav = $('batch-unfav');
    dom.batchRename = $('batch-rename');
    dom.batchCopy = $('batch-copy');
    dom.batchExport = $('batch-export');
    dom.batchCancel = $('batch-cancel');
    dom.exportOverlay = $('export-overlay');
    dom.exportModal = $('export-modal');
    dom.exportClose = $('export-close');
    dom.exportProgressSection = $('export-progress-section');
    dom.exportProgressIcon = $('export-progress-icon');
    dom.exportProgressText = $('export-progress-text');
    dom.exportProgressFill = $('export-progress-fill');
    dom.exportProgressDetail = $('export-progress-detail');
    dom.exportResultSection = $('export-result-section');
    dom.exportResultIcon = $('export-result-icon');
    dom.exportResultText = $('export-result-text');
    dom.exportResultDetail = $('export-result-detail');
    dom.exportResultClose = $('export-result-close');
    dom.content = $('content');
    dom.mediaViewer = $('media-viewer');
    dom.mvContent = $('mv-content');
    dom.mvBody = $('mv-body');
    dom.mvTitle = $('mv-title');
    dom.mvCounter = $('mv-counter');
    dom.mvPrev = $('mv-prev');
    dom.mvNext = $('mv-next');
    dom.mvClose = $('mv-close');
    dom.mvZoomIn = $('mv-zoom-in');
    dom.mvZoomOut = $('mv-zoom-out');
    dom.mvZoomReset = $('mv-zoom-reset');
    dom.mvZoomLevel = $('mv-zoom-level');
    dom.mvZoomControls = document.querySelector('.mv-zoom-controls');
    dom.fileDetail = $('file-detail');
    dom.detailName = $('detail-name');
    dom.detailPreview = $('detail-preview');
    dom.detailInfo = $('detail-info');
    dom.detailActions = $('detail-actions');
    dom.detailClose = $('detail-close');
    dom.toastContainer = $('toast-container');
    dom.topbar = $('topbar');
    dom.mainWrap = $('main');

    loadFavorites();
    loadRecent();
    loadbookCovers();
    loadAppCovers();
    loadGameCovers();
    loadVideoCovers();
    loadBeautifySettings();
    processData(window.__FILELIST__.files || []);

    renderSidebarMeta();
    renderBadges();
    renderFolderTree();
    renderContent();
    setupEvents();
    setupZoomEvents();
    setupBeautifyEvents();
    setupAddModal();
    setupDeleteModal();
    applyBeautify();
    initAudioPlayer();
    initImmersivePage();
    initGradientManager();
    patchAudioTimeUpdate();
    setupBookReaderEvents();

    var btnRefresh = $('btn-refresh');
    if (btnRefresh) {
      btnRefresh.addEventListener('click', triggerRefresh);
    }

    // 初始化新功能模块
    initNewFeatures();
  }

  if (window.__FILELIST__) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }

  // ====== 新功能模块 ======

  // --- 1. 搜索增强：高级筛选 ---
  var filterState = { type: 'all', sizeOp: 'any', sizeMin: 0, sizeMax: Infinity, dateFrom: '', dateTo: '' };

  function setupFilterPanel() {
    var toggle = $('filter-toggle');
    var panel = $('filter-panel');
    if (!toggle || !panel) return;

    toggle.addEventListener('click', function () {
      panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    });

    // 类型芯片
    var chips = document.querySelectorAll('#filter-type-chips .filter-chip');
    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        chips.forEach(function (c) { c.classList.remove('active'); });
        chip.classList.add('active');
        filterState.type = chip.getAttribute('data-type');
      });
    });

    // 大小操作符切换
    var sizeOp = $('filter-size-op');
    var sizeMin = $('filter-size-min');
    var sizeMax = $('filter-size-max');
    var sizeSep = $('filter-size-sep');
    if (sizeOp) {
      sizeOp.addEventListener('change', function () {
        var v = sizeOp.value;
        if (v === 'any') {
          sizeMin.style.display = 'none'; sizeMax.style.display = 'none'; sizeSep.style.display = 'none';
        } else if (v === 'lt') {
          sizeMin.style.display = 'none'; sizeMax.style.display = ''; sizeSep.style.display = 'none';
        } else if (v === 'gt') {
          sizeMin.style.display = ''; sizeMax.style.display = 'none'; sizeSep.style.display = 'none';
        } else {
          sizeMin.style.display = ''; sizeMax.style.display = ''; sizeSep.style.display = '';
        }
      });
    }

    // 应用筛选
    var applyBtn = $('filter-apply');
    if (applyBtn) {
      applyBtn.addEventListener('click', function () {
        filterState.sizeOp = (sizeOp && sizeOp.value) || 'any';
        filterState.sizeMin = (sizeMin && parseFloat(sizeMin.value)) || 0;
        filterState.sizeMax = (sizeMax && parseFloat(sizeMax.value)) || Infinity;
        filterState.dateFrom = $('filter-date-from') ? $('filter-date-from').value : '';
        filterState.dateTo = $('filter-date-to') ? $('filter-date-to').value : '';
        applyFilters();
        panel.style.display = 'none';
      });
    }

    // 重置
    var resetBtn = $('filter-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        filterState = { type: 'all', sizeOp: 'any', sizeMin: 0, sizeMax: Infinity, dateFrom: '', dateTo: '' };
        chips.forEach(function (c) { c.classList.remove('active'); });
        chips[0].classList.add('active');
        if (sizeOp) sizeOp.value = 'any';
        if (sizeMin) { sizeMin.value = ''; sizeMin.style.display = 'none'; }
        if (sizeMax) { sizeMax.value = ''; sizeMax.style.display = 'none'; }
        if (sizeSep) sizeSep.style.display = 'none';
        var df = $('filter-date-from'); if (df) df.value = '';
        var dt = $('filter-date-to'); if (dt) dt.value = '';
        applyFilters();
      });
    }
  }

  function matchesFilter(file) {
    if (filterState.type !== 'all') {
      if (file.type !== filterState.type) return false;
    }
    if (filterState.sizeOp !== 'any') {
      var sizeMB = (file.size || 0) / (1024 * 1024);
      if (filterState.sizeOp === 'lt' && sizeMB >= filterState.sizeMax) return false;
      if (filterState.sizeOp === 'gt' && sizeMB <= filterState.sizeMin) return false;
      if (filterState.sizeOp === 'between' && (sizeMB < filterState.sizeMin || sizeMB > filterState.sizeMax)) return false;
    }
    if (filterState.dateFrom || filterState.dateTo) {
      var fdate = new Date(file.mtime);
      if (filterState.dateFrom && fdate < new Date(filterState.dateFrom)) return false;
      if (filterState.dateTo) {
        var to = new Date(filterState.dateTo);
        to.setDate(to.getDate() + 1);
        if (fdate >= to) return false;
      }
    }
    return true;
  }

  function applyFilters() {
    var activeFilter = false;
    if (filterState.type !== 'all') activeFilter = true;
    if (filterState.sizeOp !== 'any') activeFilter = true;
    if (filterState.dateFrom || filterState.dateTo) activeFilter = true;
    if (activeFilter) {
      state._filtered = state.files.filter(matchesFilter);
    } else {
      state._filtered = null;
    }
    renderContent();
  }

  // Patch getVisibleFiles to use filtered list when active
  var _origGetVisibleFiles = null;

  // --- 2. PDF文字搜索 ---
  var pdfSearchState = { query: '', matches: [], currentIdx: -1, textContents: [] };

  function setupPdfSearch() {
    var bar = $('br-search-bar');
    var input = $('br-search-input');
    var countEl = $('br-search-count');
    var prevBtn = $('br-search-prev');
    var nextBtn = $('br-search-next');
    var closeBtn = $('br-search-close');

    if (!bar || !input) return;

    function togglePdfSearch() {
      if (bookReaderState.mode !== 'pdf') return;
      if (bar.style.display === 'none' || !bar.style.display) {
        bar.style.display = 'block';
        input.focus();
      } else {
        bar.style.display = 'none';
        clearPdfHighlights();
      }
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        bar.style.display = 'none';
        clearPdfHighlights();
      });
    }

    if (input) {
      input.addEventListener('input', debounce(function () {
        pdfSearchState.query = input.value.trim();
        if (pdfSearchState.query.length < 2) {
          countEl.textContent = '';
          clearPdfHighlights();
          return;
        }
        highlightPdfMatches(pdfSearchState.query);
      }, 300));
    }

    if (prevBtn) prevBtn.addEventListener('click', function () { navigatePdfSearch(-1); });
    if (nextBtn) nextBtn.addEventListener('click', function () { navigatePdfSearch(1); });

    // Expose toggle function for keyboard shortcut
    window._togglePdfSearch = togglePdfSearch;
  }

  function highlightPdfMatches(query) {
    if (!bookReaderState.pdfDoc) return;
    clearPdfHighlights();
    pdfSearchState.matches = [];
    pdfSearchState.currentIdx = -1;

    var count = 0;
    var totalPages = bookReaderState.totalPages;
    var pagesProcessed = 0;

    for (var p = 1; p <= totalPages; p++) {
      (function (pageNum) {
        bookReaderState.pdfDoc.getPage(pageNum).then(function (pdfPage) {
          pdfPage.getTextContent().then(function (textContent) {
            if (bookReaderState.mode !== 'pdf') return;
            var text = textContent.items.map(function (item) { return item.str; }).join(' ');
            var lowerText = text.toLowerCase();
            var lowerQuery = query.toLowerCase();
            var idx = 0;
            while ((idx = lowerText.indexOf(lowerQuery, idx)) !== -1) {
              pdfSearchState.matches.push({ page: pageNum, charIdx: idx });
              count++;
              idx += lowerQuery.length;
            }
            pagesProcessed++;
            if (pagesProcessed === totalPages) {
              var countEl = $('br-search-count');
              if (countEl) countEl.textContent = count > 0 ? '1 / ' + count : '无结果';
              if (count > 0) {
                pdfSearchState.currentIdx = 0;
                scrollToPdfMatch(0);
              }
            }
          });
        });
      })(p);
    }
  }

  function navigatePdfSearch(dir) {
    var matches = pdfSearchState.matches;
    if (matches.length === 0) return;
    pdfSearchState.currentIdx = (pdfSearchState.currentIdx + dir + matches.length) % matches.length;
    scrollToPdfMatch(pdfSearchState.currentIdx);
    var countEl = $('br-search-count');
    if (countEl) countEl.textContent = (pdfSearchState.currentIdx + 1) + ' / ' + matches.length;
  }

  function scrollToPdfMatch(idx) {
    var match = pdfSearchState.matches[idx];
    if (!match) return;
    if (match.page !== bookReaderState.pdfCurrentPage) {
      renderPdfPage(match.page);
    }
    setTimeout(function () {
      var container = document.getElementById('br-pdf-container');
      if (container) container.scrollTop = 0;
    }, 100);
  }

  function clearPdfHighlights() {
    pdfSearchState.matches = [];
    pdfSearchState.currentIdx = -1;
  }

  // --- 3. 全局键盘快捷键 ---
  function setupGlobalShortcuts() {
    document.addEventListener('keydown', function (e) {
      var target = e.target;
      var tag = target.tagName.toLowerCase();
      var isInput = tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;

      // ESC - 关闭各种面板
      if (e.key === 'Escape') {
        closeShortcutsModal();
        closeTagModal();
        var fp = $('filter-panel'); if (fp) fp.style.display = 'none';
        var pb = $('br-search-bar'); if (pb) pb.style.display = 'none';
        var pp = $('playlist-panel'); if (pp) pp.style.display = 'none';
        return;
      }

      // 以下快捷键不在输入框中触发
      if (isInput) {
        // 书籍阅读器中的 Ctrl+F
        if (e.ctrlKey && e.key === 'f' && dom.brOverlay && dom.brOverlay.style.display === 'block' && bookReaderState.mode === 'pdf') {
          e.preventDefault();
          if (window._togglePdfSearch) window._togglePdfSearch();
        }
        return;
      }

      // / 聚焦搜索框
      if (e.key === '/') {
        e.preventDefault();
        var si = $('search-input'); if (si) si.focus();
        return;
      }

      // ? 显示快捷键帮助
      if (e.key === '?') {
        showShortcutsModal();
        return;
      }

      // G - 网格视图
      if (e.key === 'g' || e.key === 'G') {
        if (dom.btnGrid) dom.btnGrid.click();
        return;
      }

      // L - 列表视图
      if (e.key === 'l' || e.key === 'L') {
        if (dom.btnList) dom.btnList.click();
        return;
      }

      // 媒体查看器中的左右箭头
      if (state.mediaViewerOpen && e.key === 'ArrowLeft') { e.preventDefault(); navigateMedia(-1); return; }
      if (state.mediaViewerOpen && e.key === 'ArrowRight') { e.preventDefault(); navigateMedia(1); return; }
      if (state.mediaViewerOpen && e.key === '+') { e.preventDefault(); zoomCenter(zoomState.scale * 1.25); return; }
      if (state.mediaViewerOpen && e.key === '-') { e.preventDefault(); zoomCenter(zoomState.scale / 1.25); return; }
      if (state.mediaViewerOpen && e.key === '0') { e.preventDefault(); resetZoom(); return; }

      // 书籍阅读器中的左右箭头
      var brOpen = dom.brOverlay && dom.brOverlay.style.display === 'block';
      if (brOpen && bookReaderState.mode === 'pdf' && e.key === 'ArrowLeft') { e.preventDefault(); pdfGoToPage(bookReaderState.pdfCurrentPage - 1); return; }
      if (brOpen && bookReaderState.mode === 'pdf' && e.key === 'ArrowRight') { e.preventDefault(); pdfGoToPage(bookReaderState.pdfCurrentPage + 1); return; }

      // 沉浸式音乐中的空格和左右
      if (immDom.page && immDom.page.classList.contains('open')) {
        if (e.key === ' ') {
          e.preventDefault();
          if (audioState.currentIndex < 0) return;
          if (audioState.playing) audioPause(); else audioResume();
          syncImmersivePlayBtn();
          return;
        }
        if (e.key === 'ArrowLeft') { e.preventDefault(); audioPlayPrev(); syncImmersiveAfterNav(); return; }
        if (e.key === 'ArrowRight') { e.preventDefault(); audioPlayNext(); syncImmersiveAfterNav(); return; }
      }
    });
  }

  function showShortcutsModal() {
    var o = $('shortcuts-overlay'); var m = $('shortcuts-modal');
    if (o) o.style.display = 'block';
    if (m) m.style.display = 'block';
  }
  function closeShortcutsModal() {
    var o = $('shortcuts-overlay'); var m = $('shortcuts-modal');
    if (o) o.style.display = 'none';
    if (m) m.style.display = 'none';
  }

  // --- 4. 音频播放列表UI ---
  function setupPlaylist() {
    var btn = $('ap-playlist-btn');
    var panel = $('playlist-panel');
    var closeBtn = $('playlist-close');
    var items = $('playlist-items');

    if (!btn || !panel) return;

    btn.addEventListener('click', function () {
      if (panel.style.display === 'none' || !panel.style.display) {
        renderPlaylist();
        panel.style.display = 'block';
      } else {
        panel.style.display = 'none';
      }
    });

    if (closeBtn) {
      closeBtn.addEventListener('click', function () { panel.style.display = 'none'; });
    }
  }

  function renderPlaylist() {
    var items = $('playlist-items');
    if (!items || !audioState.playlist) return;
    items.innerHTML = '';
    audioState.playlist.forEach(function (file, idx) {
      var div = document.createElement('div');
      div.className = 'playlist-item' + (idx === audioState.currentIndex ? ' active' : '');
      var name = document.createElement('span');
      name.className = 'playlist-item-name';
      name.textContent = file.name;
      div.appendChild(name);
      var dur = document.createElement('span');
      dur.className = 'playlist-item-dur';
      dur.textContent = formatSize(file.size);
      div.appendChild(dur);
      (function (i) {
        div.addEventListener('click', function () {
          audioPlayAt(i);
          syncImmersiveAfterNav();
          renderPlaylist();
        });
      })(idx);
      items.appendChild(div);
    });
  }

  // --- 5. 视频倍速播放 ---
  function setupVideoSpeed() {
    var container = document.getElementById('mv-container');
    if (!container) return;

    // 在视频查看器工具栏中添加倍速按钮
    var existingSpeed = $('mv-speed-btn');
    if (existingSpeed) return;

    var toolbar = container.querySelector('.mv-toolbar');
    if (!toolbar) return;

    var speedBtn = document.createElement('button');
    speedBtn.className = 'mv-btn';
    speedBtn.id = 'mv-speed-btn';
    speedBtn.textContent = '1x';
    speedBtn.title = '播放速度';

    var speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
    var speedIdx = 2;

    speedBtn.addEventListener('click', function () {
      speedIdx = (speedIdx + 1) % speeds.length;
      var speed = speeds[speedIdx];
      speedBtn.textContent = speed + 'x';
      var video = document.querySelector('#mv-content video');
      if (video) video.playbackRate = speed;
    });

    toolbar.appendChild(speedBtn);
  }

  // --- 6. 设置导入/导出 ---
  function setupSettingsImportExport() {
    var importBtn = $('settings-import');
    var exportBtn = $('settings-export');
    var importInput = $('settings-import-input');

    if (exportBtn) {
      exportBtn.addEventListener('click', exportSettings);
    }
    if (importBtn && importInput) {
      importBtn.addEventListener('click', function () { importInput.click(); });
      importInput.addEventListener('change', function (e) {
        var file = e.target.files[0];
        if (!file) return;
        var reader = new FileReader();
        reader.onload = function (ev) {
          try {
            var data = JSON.parse(ev.target.result);
            importSettings(data);
            toast('设置导入成功', 'success');
          } catch (err) {
            toast('导入失败：文件格式错误', 'error');
          }
        };
        reader.readAsText(file);
        importInput.value = '';
      });
    }
  }

  function exportSettings() {
    var keys = [
      'resbox_book_covers', 'resbox_app_covers', 'resbox_game_covers', 'resbox_video_covers',
      'resbox_favorites', 'resbox_recent',
      'resbox_bg_sidebar_color', 'resbox_bg_sidebar_type', 'resbox_bg_sidebar_data',
      'resbox_bg_topbar_color', 'resbox_bg_topbar_type', 'resbox_bg_topbar_data',
      'resbox_bg_main_color', 'resbox_bg_main_type', 'resbox_bg_main_data',
      'resbox_bg_detail_color',
      'resbox_thumb_covers',
      'resbox_file_tags'
    ];
    var data = {};
    keys.forEach(function (key) {
      var val = localStorage.getItem(key);
      if (val !== null) data[key] = val;
    });
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'resbox-settings-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    URL.revokeObjectURL(url);
    toast('设置已导出', 'success');
  }

  function importSettings(data) {
    Object.keys(data).forEach(function (key) {
      try { localStorage.setItem(key, data[key]); } catch (e) {}
    });
    toast('设置已导入，请刷新页面生效', 'success');
  }

  // --- 7. 文件标签/备注 ---
  var fileTagsState = { currentFileId: null };

  function loadFileTags() {
    try { state.fileTags = JSON.parse(localStorage.getItem('resbox_file_tags') || '{}'); }
    catch (e) { state.fileTags = {}; }
  }
  function saveFileTags() {
    try { localStorage.setItem('resbox_file_tags', JSON.stringify(state.fileTags)); } catch (e) {}
  }
  function getFileTags(fileId) { return state.fileTags[fileId] || []; }
  function setFileTags(fileId, tags) { state.fileTags[fileId] = tags; saveFileTags(); }

  function setupFileTags() {
    var closeBtn = $('tag-close');
    var overlay = $('tag-overlay');
    var modal = $('tag-modal');
    var input = $('tag-input');
    var addBtn = $('tag-add-btn');

    if (closeBtn) closeBtn.addEventListener('click', closeTagModal);
    if (overlay) overlay.addEventListener('click', closeTagModal);

    // 快捷标签
    document.querySelectorAll('.tag-preset').forEach(function (btn) {
      btn.addEventListener('click', function () {
        addTagToCurrent(btn.getAttribute('data-tag'));
      });
    });

    if (input) {
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          var val = input.value.trim();
          if (val) { addTagToCurrent(val); input.value = ''; }
        }
      });
    }
    if (addBtn) {
      addBtn.addEventListener('click', function () {
        var val = input ? input.value.trim() : '';
        if (val) { addTagToCurrent(val); input.value = ''; }
      });
    }
  }

  function showTagModal(fileId) {
    fileTagsState.currentFileId = fileId;
    var overlay = $('tag-overlay'); var modal = $('tag-modal');
    if (overlay) overlay.style.display = 'block';
    if (modal) modal.style.display = 'block';
    renderTagList();
  }

  function closeTagModal() {
    var overlay = $('tag-overlay'); var modal = $('tag-modal');
    if (overlay) overlay.style.display = 'none';
    if (modal) modal.style.display = 'none';
    fileTagsState.currentFileId = null;
  }

  function addTagToCurrent(tag) {
    if (!fileTagsState.currentFileId) return;
    var tags = getFileTags(fileTagsState.currentFileId);
    if (tags.indexOf(tag) === -1) {
      tags.push(tag);
      setFileTags(fileTagsState.currentFileId, tags);
      renderTagList();
      renderContent();
    }
  }

  function removeTagFromCurrent(tag) {
    if (!fileTagsState.currentFileId) return;
    var tags = getFileTags(fileTagsState.currentFileId);
    var idx = tags.indexOf(tag);
    if (idx !== -1) {
      tags.splice(idx, 1);
      setFileTags(fileTagsState.currentFileId, tags);
      renderTagList();
      renderContent();
    }
  }

  function renderTagList() {
    var container = $('tag-current');
    if (!container || !fileTagsState.currentFileId) return;
    container.innerHTML = '';
    var tags = getFileTags(fileTagsState.currentFileId);
    tags.forEach(function (tag) {
      var el = document.createElement('span');
      el.className = 'tag-badge';
      el.textContent = tag;
      var removeBtn = document.createElement('span');
      removeBtn.className = 'tag-remove';
      removeBtn.textContent = '✕';
      removeBtn.addEventListener('click', function () { removeTagFromCurrent(tag); });
      el.appendChild(removeBtn);
      container.appendChild(el);
    });
    if (tags.length === 0) {
      container.innerHTML = '<span class="tag-empty">暂无标签</span>';
    }
  }

  // --- 9. 列表视图缩略图（已在renderList中实现） ---

  // 初始化所有新功能
  function initNewFeatures() {
    loadFileTags();
    setupFilterPanel();
    setupPdfSearch();
    setupGlobalShortcuts();
    setupPlaylist();
    setupVideoSpeed();
    setupSettingsImportExport();
    setupFileTags();

    // 快捷键帮助关闭按钮
    var sc = $('shortcuts-close');
    if (sc) sc.addEventListener('click', closeShortcutsModal);
    var so = $('shortcuts-overlay');
    if (so) so.addEventListener('click', closeShortcutsModal);
  }

})();
