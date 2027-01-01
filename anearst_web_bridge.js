(function () {
  function baseUrl() {
    var base = document.querySelector('base');
    if (base && base.href) return base.href.endsWith('/') ? base.href : base.href + '/';
    return window.location.origin + '/';
  }

  var loadedScripts = {};
  function loadScript(relPath) {
    var url = baseUrl() + relPath;
    if (loadedScripts[url]) return loadedScripts[url];
    loadedScripts[url] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = url;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function (e) { reject(new Error('Failed to load ' + url)); };
      document.head.appendChild(s);
    });
    return loadedScripts[url];
  }

  var workers = {};
  async function getWorker(lang) {
    if (workers[lang]) return workers[lang];
    await loadScript('vendor/tesseract.min.js');
    var base = baseUrl();
    var p = window.Tesseract.createWorker(lang, 1, {
      workerPath: base + 'vendor/worker.min.js',
      corePath: base + 'vendor',
      langPath: base + 'vendor/tessdata',
    });
    workers[lang] = p;
    return p;
  }

  function loadImageDims(src) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = function () { resolve({ w: img.naturalWidth || 1, h: img.naturalHeight || 1, img: img }); };
      img.onerror = function () { resolve({ w: 1, h: 1, img: null }); };
      img.src = src;
    });
  }

  async function ocrImage(imageUrl, lang) {
    try {
      var dims = await loadImageDims(imageUrl);
      var worker = await getWorker(lang || 'eng');
      var res = await worker.recognize(imageUrl);
      var data = (res && res.data) || {};
      var fullText = (data.text || '').trim();
      var w = dims.w || 1;
      var h = dims.h || 1;
      var lines = [];
      var lineConfidence = [];
      var boxes = [];
      var elements = [];
      var rawLines = Array.isArray(data.lines) ? data.lines : [];
      for (var li = 0; li < rawLines.length; li++) {
        var ln = rawLines[li];
        var txt = (ln.text || '').trim();
        if (!txt) continue;
        lines.push(txt);
        lineConfidence.push(Math.round(ln.confidence || 0));
        var bb = ln.bbox || { x0: 0, y0: 0, x1: w, y1: h };
        boxes.push([bb.x0 / w, bb.y0 / h, bb.x1 / w, bb.y1 / h]);
        var words = Array.isArray(ln.words) ? ln.words : [];
        for (var wi = 0; wi < words.length; wi++) {
          var wd = words[wi];
          var wt = (wd.text || '').trim();
          if (!wt) continue;
          var wb = wd.bbox || bb;
          elements.push({
            text: wt,
            box: [wb.x0 / w, wb.y0 / h, wb.x1 / w, wb.y1 / h],
            conf: Math.round(wd.confidence || 0),
            lineIndex: lines.length - 1,
            blockIndex: 0,
            isThai: /[\u0E00-\u0E7F]/.test(wt),
          });
        }
      }
      return JSON.stringify({
        fullText: fullText,
        lines: lines,
        confidence: Math.round(data.confidence || 0),
        lineConfidence: lineConfidence,
        boxes: boxes,
        elements: elements,
        imageWidth: w,
        imageHeight: h,
        sharpness: 100,
      });
    } catch (e) {
      return JSON.stringify({ fullText: '', lines: [], confidence: 0, error: String(e) });
    }
  }

  async function scanBarcode(imageUrl) {
    try {
      // 1. Native BarcodeDetector where available
      if (typeof window.BarcodeDetector === 'function') {
        try {
          var dims = await loadImageDims(imageUrl);
          if (dims.img) {
            var detector = new window.BarcodeDetector();
            var found = await detector.detect(dims.img);
            if (Array.isArray(found) && found.length > 0) {
              return JSON.stringify(found.map(function (b) { return b.rawValue || ''; }).filter(Boolean));
            }
          }
        } catch (_) {}
      }
      // 2. Fallback to self-hosted @zxing/browser (works on iOS Safari)
      await loadScript('vendor/zxing-browser.min.js');
      if (window.ZXingBrowser && window.ZXingBrowser.BrowserMultiFormatReader) {
        var reader = new window.ZXingBrowser.BrowserMultiFormatReader();
        var result = await reader.decodeFromImageUrl(imageUrl);
        if (result && typeof result.getText === 'function') {
          return JSON.stringify([result.getText()]);
        }
      }
      return '[]';
    } catch (_) {
      return '[]';
    }
  }

  async function shareText(text, title) {
    try {
      if (navigator.share) {
        await navigator.share({ title: title || 'Anearst', text: text });
        return true;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  function openBase64Blob(base64, mimeType) {
    try {
      var bin = atob(base64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var blob = new Blob([bytes], { type: mimeType || 'application/pdf' });
      var url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      return true;
    } catch (_) {
      return false;
    }
  }

  window.AnearstWebBridge = {
    ocrImage: ocrImage,
    scanBarcode: scanBarcode,
    shareText: shareText,
    openBase64Blob: openBase64Blob,
  };
})();
