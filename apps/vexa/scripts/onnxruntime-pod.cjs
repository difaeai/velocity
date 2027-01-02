const { createHash } = require('node:crypto');
const { createWriteStream, createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const https = require('node:https');
const { pipeline } = require('node:stream/promises');

const ORT_VERSION = '1.30.0';
const PACKAGE_URL =
  `https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/${ORT_VERSION}/microsoft.ml.onnxruntime.${ORT_VERSION}.nupkg`;
const PACKAGE_SHA512 =
  'xTgo+P2WWI1BrKQb91+G8YR1s/SFH07xZuc42kdgS2I6GLGOAKnMVhFqCk7nmce6L6ajho8wAcqixYAiwfE79g==';
const LOCAL_POD_NAME = `onnxruntime-c-${ORT_VERSION}-local`;
// shortcut: same-version Microsoft NuGet XCFramework; not byte-identical to the CocoaPods archive.
const LOCAL_PODSPEC = {
  name: 'onnxruntime-c',
  version: ORT_VERSION,
  authors: { 'ONNX Runtime': 'onnxruntime@microsoft.com' },
  license: { type: 'MIT', file: 'LICENSE' },
  homepage: 'https://github.com/microsoft/onnxruntime',
  summary: 'ONNX Runtime C/C++ Pod',
  // CocoaPods validates this field even when the Podfile uses the local :path.
  source: { http: 'file:///dev/null' },
  platforms: { ios: '15.1', osx: '14.0' },
  vendored_frameworks: 'onnxruntime.xcframework',
  static_framework: true,
  weak_frameworks: ['CoreML'],
  ios: {
    frameworks: [
      'CoreFoundation',
      'Foundation',
      'Network',
      'Security',
      'SystemConfiguration',
      'UIKit',
    ],
  },
  osx: {
    frameworks: [
      'CoreFoundation',
      'IOKit',
      'Network',
      'Security',
      'SystemConfiguration',
    ],
  },
  source_files: 'Headers/*.h',
  preserve_paths: ['LICENSE'],
  description: 'A pod for the ONNX Runtime C/C++ library.',
  libraries: 'c++',
  pod_target_xcconfig: {
    OTHER_CPLUSPLUSFLAGS: '-fvisibility=hidden -fvisibility-inlines-hidden',
  },
};

function download(url, destination, redirects = 0) {
  if (redirects > 5) {
    return Promise.reject(new Error('NuGet download exceeded the redirect limit.'));
  }

  return new Promise((resolve, reject) => {
    const request = https.get(url, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        const redirected = new URL(response.headers.location, url);
        if (redirected.protocol !== 'https:') {
          reject(new Error('NuGet redirected the package download away from HTTPS.'));
          return;
        }
        download(redirected, destination, redirects + 1).then(resolve, reject);
        return;
      }

      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`NuGet package download returned HTTP ${response.statusCode}.`));
        return;
      }

      pipeline(response, createWriteStream(destination)).then(resolve, reject);
    });
    request.on('error', reject);
  });
}

async function sha512Base64(file) {
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk);
  }
  return hash.digest('base64');
}

function extractZip(archive, destination, files) {
  execFileSync('tar', ['-xf', archive, '-C', destination, ...(files || [])], {
    stdio: 'pipe',
  });
}

async function prepareLocalOnnxRuntimePod(projectRoot, iosProjectRoot) {
  if (process.platform !== 'darwin') {
    throw new Error('Preparing the iOS ONNX Runtime pod requires macOS; use an EAS iOS build.');
  }

  const cacheRoot = path.join(
    projectRoot,
    'node_modules',
    '.cache',
    `vexa-${LOCAL_POD_NAME}`,
  );
  const packagePath = path.join(cacheRoot, `microsoft.ml.onnxruntime.${ORT_VERSION}.nupkg`);
  const podPath = path.join(iosProjectRoot, LOCAL_POD_NAME);

  await fs.mkdir(cacheRoot, { recursive: true });
  await fs.mkdir(iosProjectRoot, { recursive: true });

  let packageHash;
  try {
    packageHash = await sha512Base64(packagePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  if (packageHash !== PACKAGE_SHA512) {
    await fs.rm(packagePath, { force: true });
    await download(PACKAGE_URL, packagePath);
    packageHash = await sha512Base64(packagePath);
    if (packageHash !== PACKAGE_SHA512) {
      await fs.rm(packagePath, { force: true });
      throw new Error(
        `NuGet ONNX Runtime ${ORT_VERSION} SHA-512 mismatch; refusing to use an unverified framework.`,
      );
    }
  }

  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'vexa-onnxruntime-'));
  try {
    const packageContents = path.join(temporaryRoot, 'package');
    const extractedPod = path.join(temporaryRoot, LOCAL_POD_NAME);
    await fs.mkdir(packageContents);
    await fs.mkdir(extractedPod);
    extractZip(packagePath, packageContents, [
      'runtimes/ios/native/onnxruntime.xcframework.zip',
      'LICENSE',
    ]);

    const frameworkArchive = path.join(
      packageContents,
      'runtimes',
      'ios',
      'native',
      'onnxruntime.xcframework.zip',
    );
    extractZip(frameworkArchive, extractedPod);

    const frameworkHeaders = path.join(
      extractedPod,
      'onnxruntime.xcframework',
      'ios-arm64',
      'onnxruntime.framework',
      'Headers',
    );
    const headers = (await fs.readdir(frameworkHeaders)).filter((name) => name.endsWith('.h'));
    if (headers.length === 0) {
      throw new Error('The verified ONNX Runtime XCFramework contains no iOS headers.');
    }

    const outputHeaders = path.join(extractedPod, 'Headers');
    await fs.mkdir(outputHeaders);
    for (const header of headers) {
      await fs.copyFile(path.join(frameworkHeaders, header), path.join(outputHeaders, header));
    }
    await fs.copyFile(path.join(packageContents, 'LICENSE'), path.join(extractedPod, 'LICENSE'));
    await fs.writeFile(
      path.join(extractedPod, 'onnxruntime-c.podspec.json'),
      `${JSON.stringify(LOCAL_PODSPEC, null, 2)}\n`,
    );

    await fs.rm(podPath, { recursive: true, force: true });
    await fs.cp(extractedPod, podPath, { recursive: true });
  } finally {
    await fs.rm(temporaryRoot, { recursive: true, force: true });
  }
}

function addLocalPodToPodfile(contents) {
  const declaration = `  pod 'onnxruntime-c', :path => '${LOCAL_POD_NAME}'`;
  if (contents.includes(declaration)) return contents;

  const target = /^([ \t]*target\s+['"][^'"]+['"]\s+do[ \t]*\r?\n)/m;
  if (!target.test(contents)) {
    throw new Error('Could not find the iOS app target in the generated Podfile.');
  }

  return contents.replace(target, `$1${declaration}\n`);
}

if (require.main === module) {
  const projectRoot = path.resolve(__dirname, '..');
  prepareLocalOnnxRuntimePod(projectRoot, path.join(projectRoot, 'ios'))
    .then(() => console.log(`Prepared hash-verified ONNX Runtime ${ORT_VERSION} iOS pod.`))
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}

module.exports = {
  LOCAL_POD_NAME,
  LOCAL_PODSPEC,
  ORT_VERSION,
  addLocalPodToPodfile,
  prepareLocalOnnxRuntimePod,
};
