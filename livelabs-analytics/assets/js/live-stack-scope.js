(function (root) {
  "use strict";

  const fields = new Set([
    "livestack industry",
    "livestack content role",
    "livestack repository",
    "livestack repository path",
    "livestack github url",
  ]);
  const titlePattern = /\blive\s*stacks?\b/i;

  function isLiveStack(record) {
    if (!record || typeof record !== "object") return false;
    if (titlePattern.test(String(record.title || ""))) return true;
    for (const source of [record.details, record.values]) {
      const pairs = source instanceof Map ? [...source.entries()] : Array.isArray(source) ? source : [];
      for (const pair of pairs) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        if (fields.has(String(pair[0] || "").trim().toLocaleLowerCase())
          && String(pair[1] || "").trim()) return true;
      }
    }
    return false;
  }

  root.LiveLabsContentScope = Object.freeze({ isLiveStack });
})(globalThis);
