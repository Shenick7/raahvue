// The camera renderer owns the GPU. Keep model loading and CPU inference
// on a disposable worker, including TensorFlow's synchronous readback.
import * as tf from "@tensorflow/tfjs";
import { load } from "@tensorflow-models/coco-ssd";

async function boot() {
  if (!(await tf.setBackend("cpu"))) throw new Error("No CPU backend");
  await tf.ready();
  const model = await load({ base: "lite_mobilenet_v2" });
  self.onmessage = async ({data}: MessageEvent<ImageData>) => {
    const input = tf.browser.fromPixels(data, 3);
    try {
      const boxes = await model.detect(input, 4, 0.65);
      self.postMessage({boxes});
    } catch {
      self.postMessage({failed:true});
    } finally {
      input.dispose();
    }
  };
  self.postMessage({ready:true});
}
void boot().catch(() => self.postMessage({failed:true}));
