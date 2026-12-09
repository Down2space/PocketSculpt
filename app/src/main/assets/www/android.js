// PocketSculpt app shell: files go to Downloads/PocketSculpt through the Android bridge
(function () {
  if (!window.PSAndroid) return;
  const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const mimeOf = n => /\.glb$/i.test(n) ? 'model/gltf-binary' : /\.mp4$/i.test(n) ? 'video/mp4' : /\.webm$/i.test(n) ? 'video/webm' : /\.png$/i.test(n) ? 'image/png' : /\.jpe?g$/i.test(n) ? 'image/jpeg' : /\.json$/i.test(n) ? 'application/json' : /\.zip$/i.test(n) ? 'application/zip' : 'application/octet-stream';
  async function saveFile({ filename, data }) {
    let u8 = data instanceof Uint8Array ? data : new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data), name = filename;
    if (/\.zip$/i.test(name) && window.fflate) { try { const z = fflate.unzipSync(u8), k = Object.keys(z); if (k.length === 1) { name = k[0]; u8 = z[k[0]]; } } catch (e) {} } // the web version zips single files; the app saves them as they are
    const id = PSAndroid.begin(name); if (!id) throw Object.assign(new Error('could not save'), { code: 'failed' });
    const CH = 3 * 256 * 1024; for (let i = 0; i < u8.length; i += CH) if (!PSAndroid.append(id, b64(u8.subarray(i, i + CH)))) throw Object.assign(new Error('could not save'), { code: 'failed' });
    const where = PSAndroid.finish(id, name, mimeOf(name)); if (!where) throw Object.assign(new Error('could not save'), { code: 'failed' }); return where;
  }
  const downloads = { save: saveFile };
  window.claude = { use: n => Promise.resolve(n === 'downloads' ? downloads : null) };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.download && /^(blob|data):/.test(this.href)) { const name = this.download; fetch(this.href).then(r => r.blob()).then(bl => saveFile({ filename: name, data: bl })).catch(e => console.error(e)); return; } return click.call(this); };
  window.PSApp = {
    back() { const sh = document.querySelector('#sheet'); if (sh && window.PS && PS.closeSheet) { PS.closeSheet(); return true; } return false; },
    onPause() { try { if (window.PS && PS.M && PS.save) PS.save(true); } catch (e) {} }
  };
  document.documentElement.classList.add('android-app');
})();
