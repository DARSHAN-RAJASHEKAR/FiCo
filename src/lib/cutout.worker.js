// Finds the subject of a picture with a neural network. It runs in a worker,
// because the page would freeze for seconds otherwise.
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import gpuWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { cutOut } from './matte.js';

const MODELS = {
  // U²-Net (small), Apache-2.0, github.com/xuebinqin/U-2-Net
  quick: {
    url: '/models/u2netp.onnx',
    bytes: 4574861,
    size: 320,
    mean: [0.485, 0.456, 0.406],
    deviation: [0.229, 0.224, 0.225],
    edge: { radius: 6, from: 0.3, to: 0.85 }, // a rough mask: trim its glow
  },
  // IS-Net, MIT, huggingface.co/imgly/isnet-general-onnx. Fixed to one version.
  fine: {
    url: 'https://huggingface.co/imgly/isnet-general-onnx/resolve/440dea96dd4a3b06bbbf5abec3e26569dd7ec49f/onnx/model_fp16.onnx',
    bytes: 88152708,
    size: 1024,
    mean: [0.5, 0.5, 0.5],
    deviation: [1, 1, 1],
    edge: { radius: 2, from: 0.08, to: 0.92 },
  },
};

const tell = (type, details) => self.postMessage({ type, ...details });

/** Download a file once; later visits get it from the browser's own storage. */
async function getModel({ url, bytes }) {
  const store = await caches.open('fico-models').catch(() => null); // blocked in some private windows
  const kept = await store?.match(url);
  if (kept) return new Uint8Array(await kept.arrayBuffer());

  const response = await fetch(url);
  if (!response.ok) throw new Error(`status ${response.status}`);
  const data = new Uint8Array(bytes);
  let received = 0;
  for (const reader = response.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    data.set(value, received); // throws if the file is longer than expected
    received += value.length;
    tell('download', { received, bytes });
  }
  if (received !== bytes) throw new Error('the download was cut short');
  await store?.put(url, new Response(data)).catch(() => {}); // storage full: download again next time
  return data;
}

let engine; // { ort, session, model }

async function start({ kind, gpu }) {
  const model = MODELS[kind];
  let data;
  let ort;
  try {
    [data, ort] = await Promise.all([
      getModel(model),
      gpu ? import('onnxruntime-web/webgpu') : import('onnxruntime-web/wasm'),
    ]);
  } catch (err) {
    console.error(err);
    throw new Error('the cutting tool couldn\'t be downloaded. Check your connection and try again');
  }
  ort.env.wasm.numThreads = 1; // more needs headers that would block other parts of the site
  ort.env.wasm.wasmPaths = { wasm: gpu ? gpuWasmUrl : wasmUrl };
  ort.env.logLevel = 'error';
  const session = await ort.InferenceSession.create(data, { executionProviders: [gpu ? 'webgpu' : 'wasm'] });
  engine = { ort, session, model };
}

async function findSubject(input) {
  const { ort, session, model: { size, mean, deviation } } = engine;
  const area = size * size;
  const values = new Float32Array(area * 3);
  for (let i = 0; i < area; i++) {
    for (let channel = 0; channel < 3; channel++) {
      values[channel * area + i] = (input.data[i * 4 + channel] / 255 - mean[channel]) / deviation[channel];
    }
  }
  const output = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', values, [1, 3, size, size]) });
  return { data: await output[session.outputNames[0]].getData(), size };
}

self.onmessage = async ({ data: message }) => {
  try {
    if (message.kind) {
      await start(message);
      tell('started', { size: engine.model.size });
      return;
    }
    const { picture, small, input } = message;
    const mask = await findSubject(input);
    const surest = mask.data.reduce((most, value) => Math.max(most, value), 0);
    if (surest < 0.5) {
      tell('cut', { picture: null });
      return;
    }
    cutOut(picture, small, mask, engine.model.edge);
    self.postMessage({ type: 'cut', picture }, [picture.data.buffer]);
  } catch (err) {
    console.error(err);
    tell('error', { message: String(err?.message || err) });
  }
};
