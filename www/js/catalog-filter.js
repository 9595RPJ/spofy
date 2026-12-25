// Spofy Phase 7.1.7 — Centralized Normal-Catalog Filter (Frame-0 Synchronous)
// Excludes ONLY the exact 41 legacy `drive-bridge` rows (by SHA-256 of catalog row ID + verified provenance)
// WITHOUT embedding private Google Drive file IDs or links, and WITHOUT deleting/trashing anything on server.
// Preserves:
// - The 1 working Supabase Storage `LAS NOCHES` track (explicitly NOT in blocked hash set).
// - All 100 promoted normal-library tracks (`spofy_private`).
// - Any legitimate local-only (`idb://`) user tracks.
// Never filters by title, missing cover, HTTP error, or Google Drive provider in general.

(function () {
  'use strict';

  const BLOCKED_LEGACY_ID_HASHES = new Set([
    'af0e92278d0521f9d301e254260e9579774f2b7d6a6eae4d85b4f0aed81ea5e7',
    '1a60c9d1e33d0679a4cb10f450254502c586e981517c924d78da3c9fbfa72066',
    '0c0a68d6033d4fc7caf072274c3d280ec63a4d385efdaef99b71516c96cee917',
    'cc773dec83a061f99826ca22590b14060bc86fe28e3fe832b6980aa825006ff4',
    '13c504cedf4ecedf29fdab653ef32ebadb804c7a61bdc178ecbd7197a3579983',
    'a14787d39d4903c6011a73246289d7ae38e5069390b9ebfc2f954013bf0994f7',
    '9dade9227f6ba85f582637292440ec01391fde2eba1995638006879fcf3a0613',
    '0f96ace21d183f772c94cc41817d108f8e6fef7ac2d2c87e224b69d362a69129',
    '256f52e0b033f959dfbd05c98a879a077e8e003222dc8b186adeda9143e1f228',
    '9f9d8f4df79f4f5445d05a5931b1e58dd20360578d056c94881aacfdd37ee819',
    '1599d9fab8793e025e9bb2a0c1430b657c013b03a08258e05db7663d476243f0',
    'fb195a272cd967cbe22194a01a5445eaca3c86d641dea9f027e9d36b060980d3',
    '07a8c41405be4e640e28493b97e42105f6d908c88adaeb866eef29215144c497',
    '1b77db7281d2986c575de4670708e10e08e060e53b7d480fad560ab477a6e55f',
    'fc2b5fe9503595e1ae6139c3b75d676ad640a54585a4e76884920b1439b4931d',
    'b13d1a3a1c1c2c631e8a7bc3c9080f1b7082802e4a8ac59184566a62c9334876',
    'e1dcc4c449178c8cb038752e58430abcc89385904c8169e2ca9be58b3ce3e53f',
    '82ebb2b1a37a540d9eb8698c82a7650f4d89e9cec3d7de2c5aa6138007b954b8',
    'e117c7afa7e4a874e0034955c1125ea9855d907af76c0a1de5442c60450884c8',
    '294bead4ad29d46e2d18f40f838ed5863932f660ed304a83ea85b3c0542f4945',
    '77243bb7208fa87c7474ae717f8e5177ace4964c232a8f73e135ee3ec49e77f3',
    '4f4c3f6fbf58ebc814da58b95bb6d10e865feded1614f4c2ad0e92dfedfe1729',
    'c4b171a6be01d905ce6b57afd5fa339385461d29abd3de6ab8c976d649fe4186',
    '5b87f733f49b012c7da10e9d7b553293a60aca9064752964faf3c179f2282eaa',
    '9b958136cb20c52f4e3b5ee0376c6435e9b0d4678bbd84e6c278cf4a6702bc37',
    '83dafc7523ede06246cd08e11d780736c8f8b66a632aeb43b2cea06df9ad4e4f',
    '5ad2f50a0e76cc7492466c9180d546c84cb46b1c00d808efda0c3114ce9212bc',
    '9e396afce33a308d1b40afb7568dfa029135f354c0745185825f9cd5179cc748',
    '144aa52a5ffe601ecc731dbfb0b2b901021edef35dd8a8930ac3b1dd293d7637',
    'beccd3e2196dfea9a74564e4be1c311debfd9ba1a70ed2c7658587258b2d3866',
    '3193f523847fd4f49ffaf22b2d3ee504c0243c9cf86b2da7dbeaca99842ace30',
    '439f7dd4dfe51a3ce837386ecb929b9cfcbc2d9f5b10378de8ad1ad504f79833',
    'b3c31f7a2772a5345c2718374de768612dcac91f280d56ae27c87688fff4d589',
    'c134c20d0a7b1cd0ad0a1b144f50fc6edb193db99ca8bb149c10dccc257efc38',
    '3d74a615302e47767a2c93bf5f8f7029072138dd1c3b8468dc1c113e103f1608',
    '2cffd800f5cc4878c4b5e34b950e6b0404b9c3b5eda84ae560872434f43fb52f',
    '7053178f4e46f4cff51d934441d7698053600efe3755bcfa8e2647983e27ee97',
    'af6645bad82b5421400a3f1a1cc89fd6cf59d0666a89a64b323a24661412d3d5',
    '48100f342c33fa0e6e54145f4d3b1016eea6dd22d844ca5ef20362c75c513c49',
    'cfcef391f21f589d9bdb1f60a78438c02fcbecfaf595186668ffb5fe786aac90',
    '45c92ccda5fc2e1cb253ddf595e137bd6f64aea825cdf9b01ed4e476a989969f'
  ]);

  // Synchronous pure-JS SHA-256 (UTF-8) so filtering runs BEFORE first render without async delay
  function sha256HexSync(ascii) {
    function rrot(v, a) { return (v >>> a) | (v << (32 - a)); }
    const utf8 = unescape(encodeURIComponent(String(ascii || '')));
    const maxW = Math.pow(2, 32);
    const words = [];
    const bitLen = utf8.length * 8;
    const hash = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const k = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    let s = utf8 + '\x80';
    while (s.length % 64 !== 56) s += '\x00';
    for (let i = 0; i < s.length; i++) words[i >> 2] |= s.charCodeAt(i) << ((3 - (i % 4)) * 8);
    words[words.length] = (bitLen / maxW) | 0;
    words[words.length] = bitLen;
    for (let j = 0; j < words.length;) {
      const w = words.slice(j, j += 16);
      const old = hash.slice(0);
      for (let i = 0; i < 64; i++) {
        const w15 = w[i - 15], w2 = w[i - 2];
        const a = hash[0], e = hash[4];
        const t1 = hash[7] + (rrot(e, 6) ^ rrot(e, 11) ^ rrot(e, 25)) + ((e & hash[5]) ^ (~e & hash[6])) + k[i] +
          (w[i] = i < 16 ? w[i] : (w[i - 16] + (rrot(w15, 7) ^ rrot(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rrot(w2, 17) ^ rrot(w2, 19) ^ (w2 >>> 10))) | 0);
        const t2 = (rrot(a, 2) ^ rrot(a, 13) ^ rrot(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash.unshift((t1 + t2) | 0);
        hash[4] = (hash[4] + t1) | 0;
        hash.pop();
      }
      for (let i = 0; i < 8; i++) hash[i] = (hash[i] + old[i]) | 0;
    }
    let hex = '';
    for (let i = 0; i < 8; i++) hex += ((hash[i] >>> 0).toString(16)).padStart(8, '0');
    return hex;
  }

  const hashMemo = new Map();
  function idHashOf(id) {
    const key = String(id || '');
    if (!key) return '';
    if (hashMemo.has(key)) return hashMemo.get(key);
    const h = sha256HexSync(key);
    if (hashMemo.size > 5000) hashMemo.clear();
    hashMemo.set(key, h);
    return h;
  }

  function isLegacyDriveProvenance(track) {
    if (!track || typeof track !== 'object') return false;
    const prov = String(track.provider || track.source_provider || '').toLowerCase();
    const audio = String(track.audioUrl || track.audio_url || '');
    if (prov === 'gdrive_bridge') return true;
    if (audio.includes('/functions/v1/drive-bridge') || audio.includes('/drive-bridge?')) return true;
    return false;
  }

  // Exact match by SHA-256(id) AND legacy drive-bridge provenance (never by title/cover/error!)
  function isLegacyBlockedTrack(track) {
    if (!track || !track.id) return false;
    const audio = String(track.audioUrl || track.audio_url || '');
    if (audio.startsWith('idb://')) return false;
    if (!isLegacyDriveProvenance(track)) return false;
    return BLOCKED_LEGACY_ID_HASHES.has(idHashOf(track.id));
  }

  function isLegacyBlockedId(trackId) {
    if (!trackId) return false;
    return BLOCKED_LEGACY_ID_HASHES.has(idHashOf(trackId));
  }

  function filterVisibleTracks(tracks) {
    if (!Array.isArray(tracks)) return [];
    return tracks.filter((t) => t && t.id && !isLegacyBlockedTrack(t));
  }

  function stripTemporaryMediaParams(url) {
    if (!url || typeof url !== 'string') return '';
    if (url.startsWith('blob:')) return '';
    if (/[?&](?:lt|mt|t|token|signature|sig|expires)=/i.test(url)) {
      try {
        const u = new URL(url, 'https://local.invalid');
        ['lt', 'mt', 't', 'token', 'signature', 'sig', 'expires'].forEach((k) => u.searchParams.delete(k));
        return u.origin === 'https://local.invalid' ? u.pathname + u.search : u.toString();
      } catch (_) {
        return url.replace(/[?&](?:lt|mt|t|token|signature|sig|expires)=[^&]*/gi, '').replace(/[?&]$/, '');
      }
    }
    return url;
  }

  function sanitizeTrackForPersistence(track) {
    if (!track || typeof track !== 'object') return track;
    return {
      ...track,
      audioUrl: stripTemporaryMediaParams(track.audioUrl),
      coverUrl: stripTemporaryMediaParams(track.coverUrl)
    };
  }

  window.spofyCatalogFilter = {
    BLOCKED_LEGACY_COUNT: BLOCKED_LEGACY_ID_HASHES.size,
    sha256HexSync,
    isLegacyBlockedTrack,
    isLegacyBlockedId,
    filterVisibleTracks,
    stripTemporaryMediaParams,
    sanitizeTrackForPersistence
  };
})();
