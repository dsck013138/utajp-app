/* 斷詞 worker：載入 kuromoji（IPADIC 字典），把歌詞一行一行切成詞。
   收 {id, lines: string[]}，回 {id, lines: Token[][]} 或 {id, error}。
   另外收 {id, readings: '詞'}，回 {id, readings: string[]}：辭典裡這個詞查得到的所有讀法（片假名）。
   Token = {s: 表層形, r: 讀音(片假名，可能沒有), b: 原形, p: 品詞, q: 品詞細分類1} */
importScripts('kuromoji.js');
self.postMessage({ hello: 1 }); // 程式載好了（還沒開始下載辭典）
/* 下載辭典時連續 30 秒什麼都沒收到，就當作斷線（有些網路斷了不會回報），不然會一直等下去。
   所有檔案一起算：網路慢的時候，後面的檔案要排隊很久，那不算斷線 */
const XHR = self.XMLHttpRequest, loading = new Set();
let quiet = 0;
function alive() {
  clearTimeout(quiet);
  if (loading.size) quiet = setTimeout(() => { for (const x of [...loading]) { x.abort(); if (x.onerror) x.onerror('timeout'); } }, 30000);
}
self.XMLHttpRequest = function () {
  const x = new XHR();
  x.addEventListener('loadstart', () => { loading.add(x); alive(); });
  x.addEventListener('progress', alive);
  x.addEventListener('loadend', () => { loading.delete(x); alive(); });
  return x;
};
let ready = null;
function init() {
  if (!ready) ready = new Promise((res, rej) => {
    self.kuromoji.builder({ dicPath: 'dict' }).build((err, t) => (err ? rej(err) : res(t)));
  });
  return ready;
}
/* 辭典裡寫法完全相同的條目有哪些讀法 */
function entryReadings(t, w) {
  const d = t.token_info_dictionary, out = [];
  for (const h of t.viterbi_builder.trie.commonPrefixSearch(w)) {
    if (h.k !== w) continue;
    for (const tid of d.target_map[h.v] || []) {
      const f = d.getFeatures(tid).split(','), r = f[8];   // 第一欄是寫法本身，讀音在第九欄
      if (r && r !== '*' && out.indexOf(r) < 0) out.push(r);
    }
  }
  return out;
}
/* 一個詞可能的讀法：整個詞查得到就用那些；查不到（例如動詞加了語尾）就切開，逐段換讀法再接起來。最多回 8 個 */
function candidates(t, text) {
  const whole = entryReadings(t, text);
  if (whole.length) return whole.slice(0, 8);
  const parts = t.tokenize(text).map((k) => {
    const cur = k.reading && k.reading !== '*' ? k.reading : k.surface_form;
    const all = entryReadings(t, k.surface_form);
    return all.indexOf(cur) < 0 ? [cur].concat(all) : [cur].concat(all.filter((x) => x !== cur));
  });
  let out = [''];
  for (const p of parts) { const next = []; for (const a of out) for (const b of p) if (next.length < 8) next.push(a + b); out = next; }
  return out;
}
self.onmessage = async (e) => {
  const { id, lines, readings } = e.data || {};
  try {
    const t = await init();
    if (typeof readings === 'string') { self.postMessage({ id, readings: candidates(t, readings.slice(0, 40)) }); return; }
    const out = (lines || []).map((x) => t.tokenize(String(x)).map((k) => ({
      s: k.surface_form, r: k.reading && k.reading !== '*' ? k.reading : '', b: k.basic_form && k.basic_form !== '*' ? k.basic_form : k.surface_form, p: k.pos, q: k.pos_detail_1,
    })));
    self.postMessage({ id, lines: out });
  } catch (err) {
    ready = null;
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
