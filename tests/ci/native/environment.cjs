"use strict";
module.exports = function testEnvironment(parent, root, barrier) {
  // Windows environment names are case-insensitive.
  const env = { ...parent };
  for (const key of Object.keys(env)) {
    if (/^RULEGRAPH_(CI_HOLD|CI_DATA_ROOT|DEV_CMD)$/i.test(key)) delete env[key];
  }
  env.RULEGRAPH_CI_DATA_ROOT = root;
  if (barrier) env.RULEGRAPH_CI_HOLD = barrier;
  return env;
};
