// Loaded only by the mutation test. Transform the module in memory.
export default {
  plugins: [{
    name: "q28-drag-mutant",
    enforce: "pre",
    transform(source, id) {
      if (!id.replaceAll("\\", "/").endsWith("/src/board.js")) return;
      const threshold = "Math.hypot(dx, dy) < 5";
      if (source.split(threshold).length !== 2) throw new Error("Review Q28 drag mutation");
      return source.replace(threshold, "Math.hypot(dx, dy) <= 5");
    },
  }],
};
