// 契约三态判定纯函数：latest | behind（兼容落后）| invalid（语义失效）
// 判据：比 n 的序号，不比相等。
export function rNum(v) {
  const m = /^contract-r(\d+)$/.exec(v ?? '');
  if (!m) throw new Error(`非法契约版本：${v}`);
  return Number(m[1]);
}

export function evaluateAnchor(anchor, meta) {
  const a = rNum(anchor);
  const cv = rNum(meta.contractVersion);
  const cs = rNum(meta.compatibleSince);
  if (a === cv) return { state: 'latest' };
  if (a > cv) return { state: 'latest' }; // 本地比平台新（不应发生，按最新处理，不误伤）
  if (a >= cs) return { state: 'behind' };
  return { state: 'invalid' };
}
