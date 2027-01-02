const { withDangerousMod, withPodfile } = require('@expo/config-plugins');
const {
  addLocalPodToPodfile,
  prepareLocalOnnxRuntimePod,
} = require('../scripts/onnxruntime-pod.cjs');

module.exports = function withLocalOnnxRuntimePod(config) {
  config = withPodfile(config, (config) => ({
    ...config,
    modResults: {
      ...config.modResults,
      contents: addLocalPodToPodfile(config.modResults.contents),
    },
  }));

  return withDangerousMod(config, [
    'ios',
    async (config) => {
      await prepareLocalOnnxRuntimePod(
        config.modRequest.projectRoot,
        config.modRequest.platformProjectRoot,
      );
      return config;
    },
  ]);
};
