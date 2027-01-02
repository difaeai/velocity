const assert = require('node:assert/strict');
const {
  LOCAL_POD_NAME,
  LOCAL_PODSPEC,
  ORT_VERSION,
  addLocalPodToPodfile,
  prepareLocalOnnxRuntimePod,
} = require('./onnxruntime-pod.cjs');

async function run() {
  const podfile = "target 'Vexa' do\n  use_expo_modules!\nend\n";
  const updated = addLocalPodToPodfile(podfile);
  const declaration = `pod 'onnxruntime-c', :path => '${LOCAL_POD_NAME}'`;

  assert.ok(updated.includes(declaration));
  assert.equal(addLocalPodToPodfile(updated), updated, 'Podfile modification is idempotent');
  assert.equal(LOCAL_PODSPEC.version, ORT_VERSION);
  assert.equal(LOCAL_PODSPEC.vendored_frameworks, 'onnxruntime.xcframework');
  assert.equal(LOCAL_PODSPEC.source.http, 'file:///dev/null');
  assert.throws(
    () => addLocalPodToPodfile('platform :ios, "15.1"\n'),
    /Could not find the iOS app target/,
  );
  if (process.platform !== 'darwin') {
    await assert.rejects(
      prepareLocalOnnxRuntimePod('', ''),
      /requires macOS/,
    );
  }

  console.log('ONNX local pod version, Podfile insertion and failure guard pass');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
