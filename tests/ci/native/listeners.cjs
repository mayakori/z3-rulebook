"use strict";

module.exports = async function listenerCounts(cdp) {
  const counts = {};
  for (const expression of ["window", "document"]) {
    const { result } = await cdp.send("Runtime.evaluate", { expression });
    try {
      const { listeners } = await cdp.send("DOMDebugger.getEventListeners", {
        objectId: result.objectId,
        depth: expression === "document" ? -1 : 1,
        pierce: true,
      });
      for (const ev of listeners) {
        const key = [expression, ev.type, ev.scriptId, ev.lineNumber, ev.columnNumber, ev.useCapture].join(
          ":",
        );
        counts[key] = (counts[key] || 0) + 1;
      }
    } finally {
      await cdp.send("Runtime.releaseObject", { objectId: result.objectId });
    }
  }
  return counts;
};
